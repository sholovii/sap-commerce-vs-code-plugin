// Queries in Groovy scripts over the protocol: the fixture's script, whose query is a
// triple-quoted string over several lines with an interpolation, a `\` that joins lines and a
// Model constant; and the project-wide checks of Groovy files.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CompletionRequest,
  DefinitionRequest,
  DidChangeConfigurationNotification,
  FileChangeType,
  HoverRequest,
  ReferencesRequest,
  TypeHierarchyPrepareRequest,
  type CompletionItem,
  type Diagnostic,
  type Location,
  type Range,
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from './serverHarness';

const script = 'bin/custom/shop/shopcore/resources/scripts/warrantyCleanup.groovy';
const where = (uri: string, range: Range) => `${path.relative(HYBRIS_DIR, URI.parse(uri).fsPath)}:${range.start.line + 1}:${range.start.character}`;
/** The text a range covers in `text`, with its line. */
const covered = (text: string, range: Range) => {
  const lines = text.split('\n');
  return `${range.start.line + 1}:${range.start.line === range.end.line ? lines[range.start.line]!.slice(range.start.character, range.end.character) : '(several lines)'}`;
};

let server: TestServer;

describe('a Groovy script', () => {
  let groovy: TestDocument;
  let saved: string;

  beforeAll(async () => {
    server = await startServer();
    await server.settled();
    groovy = await server.open(script);
    saved = groovy.text;
  });
  afterAll(() => server.stop());

  const definition = async (needle: string, inside?: number) =>
    (((await server.client.sendRequest(DefinitionRequest.type, { textDocument: groovy.textDocument, position: groovy.at(needle, 0, inside) })) as Location[] | null) ?? []).map((l) =>
      l.uri === groovy.uri ? covered(groovy.text, l.range) : where(l.uri, l.range),
    );

  it('goes from a type and an attribute to items.xml, and from an alias to where the string defines it', async () => {
    expect(await definition('Product AS p', 2)).toEqual(['bin/platform/ext/core/resources/core-items.xml:74:19']);
    expect(await definition('years} < ?years AND', 2)).toEqual([expect.stringMatching(/^bin\/custom\/shop\/shopcore\/resources\/shopcore-items\.xml:\d+:\d+$/)]);
    // Below the line the \ joins, after the interpolation of the Model constant.
    expect(await definition('w.years', 0)).toEqual(['12:w']);
    expect(await definition('p.code', 0)).toEqual(['13:p']);
    // Outside the query: nothing of ours.
    expect(await definition('flexibleSearchService.search(new')).toEqual([]);
  });

  it('finds the uses of an alias across the lines of the string', async () => {
    const found = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: groovy.textDocument, position: groovy.at('p.pk}}'), context: { includeDeclaration: true } })) as Location[];
    expect(found.map((l) => covered(groovy.text, l.range))).toEqual(['13:p', '13:p', '14:p']);
  });

  it('shows the hover of an attribute, over the attribute', async () => {
    const hover = await server.client.sendRequest(HoverRequest.type, { textDocument: groovy.textDocument, position: groovy.at('code} LIKE', 0, 2) });
    expect((hover?.contents as { value: string }).value).toMatch(/^\*\*Product\.code\*\*/);
    expect(covered(groovy.text, hover!.range!)).toBe('14:code');
  });

  it('answers the Type Hierarchy view on a type in the query', async () => {
    const items = await server.client.sendRequest(TypeHierarchyPrepareRequest.type, { textDocument: groovy.textDocument, position: groovy.at('Product AS p', 0, 2) });
    expect(items?.map((i) => i.name)).toEqual(['Product']);
    const registration = server.registrations.find((r) => r.method === TypeHierarchyPrepareRequest.method);
    expect((registration?.registerOptions as { documentSelector: { language: string }[] }).documentSelector.map((s) => s.language)).toContain('groovy');
  });

  it('reports problems on the characters that have them, also after a line joined with \\', async () => {
    const edited = saved.replace('{p.pk}}', '{p.pkk}}').replace('{w.years} <', '{w.yeers} <');
    await groovy.change(edited);
    const problems: Diagnostic[] = await server.diagnostics(groovy.uri, (d) => d.length === 3);
    // The script's `${prefix}` is a value joined into the query: a hint, there all along.
    expect(problems.map((p) => `${p.code} ${covered(edited, p.range)}`)).toEqual(['unknown-attribute 13:pkk', 'unknown-attribute 14:yeers', 'joined-value 14:${prefix}']);
    await groovy.change(saved);
    expect((await server.diagnostics(groovy.uri, (d) => d.length === 1)).map((p) => p.code)).toEqual(['joined-value']);
  });

  it('completes attributes in a query being written', async () => {
    const edited = saved.replace('SELECT {w.pk}, {w.code}', 'SELECT {w.pk}, {w.}');
    await groovy.change(edited);
    const position = { line: 10, character: edited.split('\n')[10]!.indexOf('{w.}') + 3 };
    const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: groovy.textDocument, position });
    const labels = ((Array.isArray(result) ? result : (result?.items ?? [])) as CompletionItem[]).map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['code', 'years', 'product']));
    await groovy.change(saved);
  });
});

describe('Groovy files with the project-wide checks on', () => {
  let root: string;
  let shopcore: string;

  beforeAll(async () => {
    // A copy of the fixture whose script names an attribute that doesn't exist.
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-groovy-'));
    cpSync(path.dirname(HYBRIS_DIR), root, { recursive: true });
    shopcore = path.join(root, 'hybris/bin/custom/shop/shopcore');
    const file = path.join(shopcore, 'resources/scripts/warrantyCleanup.groovy');
    writeFileSync(file, readFileSync(file, 'utf8').replace('{w.years} <', '{w.yeers} <'));
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], checks: { scope: 'customExtensions' } } });
  });
  afterAll(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it('checks the closed scripts, and a script added later', async () => {
    const uri = URI.file(path.join(shopcore, 'resources/scripts/warrantyCleanup.groovy')).toString();
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { scope: 'customExtensions' } } } });
    const problems = await server.diagnostics(uri, (d) => d.length > 0);
    expect(problems.map((p) => `${p.code} ${p.range.start.line + 1}:${p.range.start.character}`)).toEqual([
      `unknown-attribute 14:${'    WHERE {w.'.length}`,
      `joined-value 14:${"    WHERE {w.yeers} < ?years AND {p.code} LIKE '".length}`,
    ]);

    // A Spock test in testsrc, added on disk.
    const added = path.join(shopcore, 'testsrc/WarrantyQuerySpec.groovy');
    writeFileSync(added, 'class WarrantyQuerySpec {\n  def q = "SELECT {pk} FROM {Warranti}"\n}\n');
    await server.filesChanged([{ file: added, type: FileChangeType.Created }]);
    const addedProblems = await server.diagnostics(URI.file(added).toString(), (d) => d.length > 0);
    expect(addedProblems.map((p) => p.code)).toEqual(['unknown-type']);
  });
});
