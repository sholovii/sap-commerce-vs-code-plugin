// Files changed on disk in batches, over the protocol, on a copy of the shop fixture (the files
// are changed in the copy).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefinitionRequest, FileChangeType, ReferencesRequest, WorkspaceSymbolRequest, type Location, type SymbolInformation } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { PROJECTS_CHANGED_NOTIFICATION, TYPES_METHOD, type TypeListEntry } from './protocol';
import { startServer, type TestDocument, type TestServer } from './serverHarness';
import { ProjectState, type LoadStats } from './workspace';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

/** ProjectState's own steps, to count them. */
const steps = ProjectState.prototype as unknown as Record<'rebuildSpring' | 'laySpringContexts' | 'rebuildTypes' | 'saveCaches' | 'load', () => unknown>;

describe('files changed on disk', () => {
  let root: string;
  let hybris: string;
  let server: TestServer;
  const shopcore = () => path.join(hybris, 'bin', 'custom', 'shop', 'shopcore', 'resources');
  const springFiles = () =>
    [
      'bin/custom/shop/shopcore/resources/shopcore-spring.xml',
      'bin/custom/shop/shopfacades/resources/shopfacades-spring.xml',
      'bin/custom/shop/shopocc/resources/shopocc-spring.xml',
      'bin/custom/autoloaded/shopextras/resources/occ/v2/shopextrasocc/web/spring/shopextras-web-spring.xml',
      'bin/platform/ext/core/resources/core-spring.xml',
      'bin/platform/ext/catalog/resources/catalog-spring.xml',
      'bin/modules/commerce-services/commerceservices/resources/commerceservices-spring.xml',
      'bin/modules/commerce-services/commercefacades/resources/commercefacades-spring.xml',
    ].map((f) => path.join(hybris, f));
  /** Adds a bean to a Spring file on disk. */
  const addBean = (file: string, id: string) => writeFileSync(file, readFileSync(file, 'utf8').replace('</beans>', `\t<bean id="${id}" class="java.lang.Object"/>\n</beans>`));
  const symbols = async (query: string) => ((await server.client.sendRequest(WorkspaceSymbolRequest.type, { query })) as SymbolInformation[]).map((s) => s.name);

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-changes-'));
    cpSync(fixture, root, { recursive: true });
    hybris = path.join(root, 'hybris');
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root] } });
    await server.settled();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it('rebuilds the Spring index once for a batch of Spring files, and answers with what changed', async () => {
    const files = springFiles();
    addBean(files[0]!, 'batchCoreBean');
    addBean(files[1]!, 'batchFacadesBean');
    const rebuilds = vi.spyOn(steps, 'rebuildSpring');
    const layouts = vi.spyOn(steps, 'laySpringContexts');
    await server.filesChanged(files.map((file) => ({ file, type: FileChangeType.Changed })));
    await server.settled();
    expect(rebuilds).toHaveBeenCalledTimes(1);
    // No file's imports changed: the contexts read the same files.
    expect(layouts).not.toHaveBeenCalled();
    expect(await symbols('batchCoreBean')).toEqual(['batchCoreBean']);
    expect(await symbols('batchFacadesBean')).toEqual(['batchFacadesBean']);
  });

  it('updates the types and the Spring index of a batch with both', async () => {
    const items = path.join(shopcore(), 'shopcore-items.xml');
    writeFileSync(items, readFileSync(items, 'utf8').replace('code="Warranty"', 'code="Guarantee"'));
    addBean(path.join(shopcore(), 'shopcore-spring.xml'), 'mixedBatchBean');
    const types = vi.spyOn(steps, 'rebuildTypes');
    const rebuilds = vi.spyOn(steps, 'rebuildSpring');
    await server.filesChanged([
      { file: items, type: FileChangeType.Changed },
      { file: path.join(shopcore(), 'shopcore-spring.xml'), type: FileChangeType.Changed },
    ]);
    await server.settled();
    expect([types.mock.calls.length, rebuilds.mock.calls.length]).toEqual([1, 1]);
    const codes = ((await server.client.sendRequest(TYPES_METHOD)) as TypeListEntry[]).map((t) => t.code);
    expect(codes).toContain('Guarantee');
    expect(await symbols('mixedBatchBean')).toEqual(['mixedBatchBean']);
  });

  it('loads the project once for a batch with localextensions.xml, and nothing else for it', async () => {
    addBean(path.join(shopcore(), 'shopcore-spring.xml'), 'reloadedBean');
    const loads = vi.spyOn(steps, 'load');
    const rebuilds = vi.spyOn(steps, 'rebuildSpring');
    const changed = server.notification(PROJECTS_CHANGED_NOTIFICATION);
    const files = [...springFiles(), path.join(shopcore(), 'shopcore-items.xml'), path.join(hybris, 'config', 'localextensions.xml'), path.join(hybris, 'bin', 'custom', 'shop', 'shopcore', 'extensioninfo.xml')];
    await server.filesChanged(files.map((file) => ({ file, type: FileChangeType.Changed })));
    await changed;
    await server.settled();
    expect(loads).toHaveBeenCalledTimes(1);
    // Only the load's own rebuilds (and the jar readers' after it): none for the files of the batch.
    expect(rebuilds.mock.invocationCallOrder.every((order) => order > loads.mock.invocationCallOrder[0]!)).toBe(true);
    expect(await symbols('reloadedBean')).toEqual(['reloadedBean']);
  });

  it('takes in an edit of an open Spring file that imports another file, after the pause', async () => {
    const extra = path.join(shopcore(), 'shopcore-extra-spring.xml');
    writeFileSync(extra, '<?xml version="1.0" encoding="UTF-8"?>\n<beans xmlns="http://www.springframework.org/schema/beans">\n\t<bean id="extraBean" class="java.lang.Object"/>\n</beans>\n');
    const spring = await server.open(path.join(shopcore(), 'shopcore-spring.xml'));
    const original = spring.text;
    const where = (locations: Location[] | null) => (locations ?? []).map((l) => `${path.basename(URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`);
    const definition = async (document: TestDocument, needle: string, inside: number) =>
      where((await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) })) as Location[] | null);

    // An alias of a bean no file of the context has yet.
    await spring.change(original.replace('</beans>', '\t<alias name="extraBean" alias="extraAlias"/>\n</beans>'));
    expect((await server.diagnostics(spring.uri, (d) => d.length > 0)).map((d) => d.message)).toEqual([expect.stringContaining('"extraBean"')]);

    // Imported: the contexts read the other file now.
    const layouts = vi.spyOn(steps, 'laySpringContexts');
    await spring.change(original.replace('</beans>', '\t<import resource="shopcore-extra-spring.xml"/>\n\t<alias name="extraBean" alias="extraAlias"/>\n</beans>'));
    expect(await server.diagnostics(spring.uri, (d) => d.length === 0)).toEqual([]);
    expect(layouts).toHaveBeenCalledTimes(1);
    expect(await definition(spring, 'name="extraBean"', 7)).toEqual(['shopcore-extra-spring.xml:3']);
    const references = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: spring.textDocument, position: spring.at('name="extraBean"', 0, 7), context: { includeDeclaration: false } })) as Location[] | null;
    expect(where(references)).toEqual([`shopcore-spring.xml:${original.split('\n').length}`]);

    // A bean added further down, with the same imports: the contexts are kept.
    const imported = spring.text;
    await spring.change(imported.replace('</beans>', '\t<bean id="laterBean" class="java.lang.Object"/>\n\t<alias name="laterBean" alias="laterAlias"/>\n</beans>'));
    await server.settled();
    expect(layouts).toHaveBeenCalledTimes(1);
    expect(await definition(spring, 'name="laterBean"', 7)).toEqual([`shopcore-spring.xml:${original.split('\n').length + 1}`]);
  });

  it('takes in a localization file added and removed on disk: its keys and its problems', async () => {
    const file = path.join(shopcore(), 'localization', 'shopcore-locales_fr.properties');
    const uri = URI.file(file).toString();
    const items = await server.open(path.join(shopcore(), 'shopcore-items.xml'));
    const keysOfYears = async () =>
      ((await server.client.sendRequest(ReferencesRequest.type, { textDocument: items.textDocument, position: items.at('qualifier="years"', 0, 12), context: { includeDeclaration: false } })) as Location[])
        .map((l) => path.basename(URI.parse(l.uri).fsPath))
        .filter((name) => name.includes('-locales_'));
    expect(await keysOfYears()).toEqual(['shopcore-locales_de.properties', 'shopcore-locales_en.properties']);
    writeFileSync(file, 'type.Warranty.years.name=Années\ntype.Garantie.name=Garantie\n');
    await server.filesChanged([{ file, type: FileChangeType.Created }]);
    const problems = await server.diagnostics(uri, (d) => d.length > 0);
    expect(problems.map((d) => `${d.code} ${d.range.start.line + 1}`)).toEqual(['unknown-type 2']);
    expect(await keysOfYears()).toEqual(['shopcore-locales_de.properties', 'shopcore-locales_en.properties', 'shopcore-locales_fr.properties']);
    rmSync(file);
    await server.filesChanged([{ file, type: FileChangeType.Deleted }]);
    expect(await server.diagnostics(uri, (d) => d.length === 0)).toEqual([]);
    expect(await keysOfYears()).toEqual(['shopcore-locales_de.properties', 'shopcore-locales_en.properties']);
    await items.close();
  });

  it('saves the caches after the batch, not while taking it in, and before stopping', async () => {
    await server.stop();
    const storage = path.join(root, 'storage');
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], storageDir: storage } });
    await server.settled();
    const spring = path.join(shopcore(), 'shopcore-spring.xml');
    addBean(spring, 'savedBean');
    const saves = vi.spyOn(steps, 'saveCaches');
    await server.filesChanged(springFiles().map((file) => ({ file, type: FileChangeType.Changed })));
    // Answered before the save.
    expect(await symbols('savedBean')).toEqual(['savedBean']);
    expect(saves).not.toHaveBeenCalled();
    await server.stop();
    expect(saves).toHaveBeenCalledTimes(1);
    expect(readFileSync(path.join(storage, 'spring-own-0.json'), 'utf8')).toContain('savedBean');
    server = undefined as unknown as TestServer;
  });

  it('starts again from the caches it saved, and answers the same', async () => {
    await server.stop();
    const storage = path.join(root, 'storage');
    const start = async () => {
      const loads = vi.spyOn(steps, 'load');
      server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], storageDir: storage } });
      await server.settled();
      const stats = loads.mock.results[0]!.value as LoadStats;
      loads.mockRestore();
      const spring = await server.open(path.join(shopcore(), 'shopcore-spring.xml'));
      const definition = await server.client.sendRequest(DefinitionRequest.type, { textDocument: spring.textDocument, position: spring.at('class="', 0, 8) });
      const answers = { types: await server.client.sendRequest(TYPES_METHOD), symbols: await symbols('Product'), definition };
      await server.stop();
      return { stats, answers };
    };
    const first = await start();
    expect(first.stats.cacheHits).toBe(0);
    const second = await start();
    // Every file parsed at the first start, and the jars without sources read after it.
    expect(second.stats.cacheMisses).toBe(0);
    expect(second.stats.cacheHits).toBeGreaterThan(first.stats.cacheMisses);
    expect(second.answers).toEqual(first.answers);
    expect([first.answers.symbols.length > 0, (first.answers.definition as Location[] | null)?.length]).toEqual([true, 1]);
    server = undefined as unknown as TestServer;
  });
});
