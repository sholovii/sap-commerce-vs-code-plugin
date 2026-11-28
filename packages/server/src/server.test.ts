import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CompletionRequest,
  DefinitionRequest,
  DidChangeConfigurationNotification,
  FileChangeType,
  HoverRequest,
  type CompletionItem,
  type Hover,
  type Location,
  type MarkupContent,
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { IMPEX_ROW_QUERY_METHOD, PROJECTS_CHANGED_NOTIFICATION, SERVER_INFO_METHOD, TYPES_METHOD, type ImpexRowQuery, type ServerInfo, type TypeListEntry } from './protocol';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from './serverHarness';

const shopcore = 'bin/custom/shop/shopcore';

let server: TestServer;

async function definition(document: TestDocument, needle: string, inside?: number): Promise<string[]> {
  const result = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) })) as Location[] | null;
  return (result ?? []).map((l) => `${path.relative(HYBRIS_DIR, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`);
}

async function hover(document: TestDocument, needle: string, inside?: number): Promise<string> {
  const result: Hover | null = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return (result?.contents as MarkupContent | undefined)?.value ?? '';
}

async function completions(document: TestDocument, needle: string, inside?: number): Promise<string[]> {
  const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return ((Array.isArray(result) ? result : (result?.items ?? [])) as CompletionItem[]).map((c) => c.label);
}

describe('the server over the protocol', () => {
  // One server for these tests, stopped before the next block counts timers.
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('answers initialize with its capabilities and the version it was given', async () => {
    expect(server.initializeResult.serverInfo).toEqual({ name: 'SAP Commerce Language Server', version: '0.0.0-test' });
    expect(server.initializeResult.capabilities).toMatchObject({ definitionProvider: true, hoverProvider: true, completionProvider: {} });
    const info: ServerInfo = await server.client.sendRequest(SERVER_INFO_METHOD);
    expect(info.version).toBe('0.0.0-test');
    expect(info.projects).toMatchObject([{ hybrisDir: HYBRIS_DIR, extensionCount: 10 }]);
    expect(server.logs.some((line) => line.includes('10 extensions loaded'))).toBe(true);
  });

  it('items.xml: goes to the type extended and shows a type', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await definition(items, 'GenericItem')).toEqual(['bin/platform/ext/core/resources/core-items.xml:44']);
    expect(await hover(items, 'code="Warranty"', 7)).toContain('**Warranty**: item type');
  });

  it('beans.xml: goes to an enum property type and shows a bean', async () => {
    const beans = await server.open('bin/custom/shop/shopfacades/resources/shopfacades-beans.xml');
    expect(await definition(beans, 'WarrantyType')).toEqual(['bin/platform/bootstrap/gensrc/com/example/shop/core/enums/WarrantyType.java:8']);
    expect(await hover(beans, 'WarrantyData')).toContain('DTO bean `com.example.shop.facades.data.WarrantyData`');
  });

  it('Spring XML: goes to the alias a ref names and completes bean names', async () => {
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    expect(await definition(spring, 'ref="warrantyService"', 6)).toEqual([`${shopcore}/resources/shopcore-spring.xml:7`]);
    expect(await completions(spring, 'ref="warrantyService"', 5)).toContain('flexibleSearchService');
    await spring.close();
  });

  it('Spring XML: publishes the problems of the project checks after an edit', async () => {
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    const original = spring.text;
    await spring.change(original.replace('ref="warrantyService"', 'ref="warrantyServise"'));
    const problems = await server.diagnostics(spring.uri, (d) => d.length > 0);
    expect(problems.map((d) => d.message)).toEqual([expect.stringContaining('warrantyServise')]);
    await spring.change(original);
    expect(await server.diagnostics(spring.uri, (d) => d.length === 0)).toEqual([]);
  });

  it('ImpEx: goes to and shows the header type, and turns a row into a query', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await definition(impex, 'INSERT_UPDATE Warranty', 15)).toEqual([`${shopcore}/resources/shopcore-items.xml:32`]);
    expect(await hover(impex, 'INSERT_UPDATE Warranty', 15)).toContain('**Warranty**: item type');
    const row: ImpexRowQuery | null = await server.client.sendRequest(IMPEX_ROW_QUERY_METHOD, { textDocument: impex.textDocument, position: impex.at(';basic') });
    expect(row).toEqual({ query: "SELECT {pk} FROM {Warranty}\nWHERE {code} = 'basic'", type: 'Warranty', line: 8 });
  });

  it('ImpEx: publishes problems when the file opens and again after an edit', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/sampledata-products.impex`);
    expect(await server.diagnostics(impex.uri)).toEqual([]);
    await impex.change(impex.text.replace('INSERT_UPDATE ShopProduct;', 'INSERT_UPDATE ShopProdukt;'));
    const [problem] = await server.diagnostics(impex.uri, (d) => d.length > 0);
    expect(problem).toMatchObject({ code: 'unknown-type', message: 'Unknown type "ShopProdukt"', source: 'SAP Commerce' });
    await impex.close();
  });

  it('FlexibleSearch: goes to the type of an alias', async () => {
    const fxs = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
    expect(await definition(fxs, 'Warranty AS')).toEqual([`${shopcore}/resources/shopcore-items.xml:32`]);
  });

  it('Java: goes to the bean a @Resource names and shows it, with no problems in its query', async () => {
    const java = await server.open(`${shopcore}/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java`);
    expect(await definition(java, '"flexibleSearchService"', 2)).toEqual(['bin/platform/ext/core/resources/core-spring.xml:11']);
    expect(await hover(java, '"flexibleSearchService"', 2)).toContain('**flexibleSearchService** → `defaultFlexibleSearchService`');
    expect(await server.diagnostics(java.uri)).toEqual([]);
  });

  it('business process: goes to the bean of an action and to a node', async () => {
    const process = await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`);
    expect(await definition(process, 'bean="checkWarrantyAction"', 7)).toEqual([`${shopcore}/src/com/example/shop/core/process/actions/CheckWarrantyAction.java:7`]);
    expect(await definition(process, 'to="waitForExpiry"', 5)).toEqual([`${shopcore}/resources/shopcore/processes/warranty-process.xml:12`]);
    expect(await server.diagnostics(process.uri)).toEqual([]);
  });

  it('Backoffice config: goes to a context type and shows an attribute', async () => {
    const backoffice = await server.open(`${shopcore}/resources/shopcore-backoffice-config.xml`);
    expect(await definition(backoffice, 'type="Warranty"', 7)).toEqual([`${shopcore}/resources/shopcore-items.xml:32`]);
    expect(await hover(backoffice, 'qualifier="code"', 12)).toContain('**Warranty.code**');
  });

  it('localextensions.xml: goes to an extension and shows it', async () => {
    const localextensions = await server.open('config/localextensions.xml');
    expect(await definition(localextensions, 'name="shopcore"', 7)).toEqual([`${shopcore}/extensioninfo.xml:3`]);
    expect(await hover(localextensions, 'name="shopcore"', 7)).toContain('**shopcore**: custom extension, loaded');
  });

  it('answers the custom requests the client sends', async () => {
    const types: TypeListEntry[] = await server.client.sendRequest(TYPES_METHOD);
    expect(types.map((t) => t.code)).toEqual(expect.arrayContaining(['Warranty', 'Product', 'WarrantyData']));
  });

  it('loads the project again when localextensions.xml changes on disk, and tells the client', async () => {
    const changed = server.notification(PROJECTS_CHANGED_NOTIFICATION);
    await server.filesChanged([{ file: 'config/localextensions.xml', type: FileChangeType.Changed }]);
    await changed;
    expect(server.logs.filter((line) => line.includes('10 extensions loaded'))).toHaveLength(2);
  });
});

describe('publishing problems', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  /** The files sent problems for since `from` (an index into server.sent), relative to the fixture, with their messages. */
  const sentSince = (from: number) => server.sent.slice(from).map(({ uri, diagnostics }) => [path.relative(HYBRIS_DIR, URI.parse(uri).fsPath), diagnostics.map((d) => d.message)]);

  it('sends the file an edit changes the problems of, and not the others', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const original = items.text;
    await server.settled();
    // The project has problems elsewhere, sent once.
    expect(server.sent.filter((s) => s.uri.endsWith('shopfacades-beans.xml'))).toHaveLength(1);
    let from = server.sent.length;
    await items.change(original.replace('type="java.lang.Integer"', 'type="java.lang.Integr"'));
    await server.diagnostics(items.uri, (d) => d.length > 0);
    await server.settled();
    expect(sentSince(from)).toEqual([[`${shopcore}/resources/shopcore-items.xml`, [expect.stringContaining('java.lang.Integr')]]]);
    from = server.sent.length;
    await items.change(original);
    await server.diagnostics(items.uri, (d) => d.length === 0);
    await server.settled();
    expect(sentSince(from)).toEqual([[`${shopcore}/resources/shopcore-items.xml`, []]]);
    await items.close();
  });

  it('sends nothing when the problems are worked out again and come out the same', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/sampledata-products.impex`);
    await impex.change(impex.text.replace('INSERT_UPDATE ShopProduct;', 'INSERT_UPDATE ShopProdukt;'));
    await server.diagnostics(impex.uri, (d) => d.length > 0);
    await server.settled();
    const from = server.sent.length;
    // The same settings again: every check of the project and of the open files runs again.
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: {} });
    // A file saved unchanged: the indexes and the project's checks again.
    await server.filesChanged([{ file: 'bin/custom/shop/shopfacades/resources/shopfacades-beans.xml', type: FileChangeType.Changed }]);
    await server.settled();
    expect(sentSince(from)).toEqual([]);
    await impex.close();
    expect(await server.diagnostics(impex.uri, (d) => d.length === 0)).toEqual([]);
  });
});

describe('starting and stopping', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs servers side by side and stops them with none of their timers left', async () => {
    // The timers set from here on that haven't fired or been cleared, with their delays.
    const live = new Map<ReturnType<typeof setTimeout>, number | undefined>();
    const { setTimeout: set, clearTimeout: clear } = globalThis;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const timer = set(() => {
        live.delete(timer);
        callback(...args);
      }, ms);
      live.set(timer, ms);
      return timer;
    }) as typeof setTimeout);
    vi.spyOn(globalThis, 'clearTimeout').mockImplementation((timer) => {
      live.delete(timer as ReturnType<typeof setTimeout>);
      clear(timer);
    });
    const started = Date.now();
    const servers = await Promise.all([startServer(), startServer()]);
    // An edit waiting for its 300 ms pause (unless the jars read since moved it up), and the 3 s ImpEx warm-ups.
    const impex = await servers[0]!.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    await impex.change(`${impex.text}\n`);
    // A request answered after the notifications: both servers have handled them.
    await Promise.all(servers.map((s) => s.client.sendRequest(SERVER_INFO_METHOD)));
    expect([...live.values()].filter((ms) => ms === 3000)).toHaveLength(2);
    await Promise.all(servers.map((s) => s.stop()));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(live.size).toBe(0);
  });

  it('stops while the server is still writing what a reload sends', async () => {
    for (let i = 0; i < 3; i++) {
      const reloading = await startServer();
      await reloading.filesChanged([{ file: 'config/localextensions.xml', type: FileChangeType.Changed }]);
      await reloading.stop();
    }
  });
});
