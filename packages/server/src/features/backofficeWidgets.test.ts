// Backoffice widgets files over the protocol: Go to Definition from each kind of id (into SAP's
// files and the definitions in jars), Find References, completion, hover, the outline, the checks
// while a file is edited, and the silent case without the Backoffice's own widgets file.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CompletionRequest,
  DefinitionRequest,
  DocumentSymbolRequest,
  FileChangeType,
  HoverRequest,
  ReferencesRequest,
  type CompletionItem,
  type DocumentSymbol,
  type Location,
  type MarkupContent,
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from '../serverHarness';

const module = 'bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml';
const imported = 'bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml';
const main = 'bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets.xml';
const jar = 'bin/modules/backoffice-framework/backoffice/web/webroot/WEB-INF/lib/cockpitcore-fixture.jar';
const panelDefinition = 'bin/custom/shop/shopbackoffice/backoffice/resources/widgets/warrantypanel/definition.xml';

let server: TestServer;

const where = (l: Location) => `${URI.parse(l.uri).scheme === 'file' ? '' : `${URI.parse(l.uri).scheme}:`}${path.relative(HYBRIS_DIR, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;

async function definition(document: TestDocument, needle: string, inside = 1, nth = 0): Promise<string[]> {
  const result = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, nth, inside) })) as Location[] | null;
  return (result ?? []).map(where);
}

async function references(document: TestDocument, needle: string, inside = 1, includeDeclaration = false): Promise<string[]> {
  const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), context: { includeDeclaration } })) as Location[] | null;
  return (result ?? []).map(where);
}

async function hover(document: TestDocument, needle: string, inside = 1): Promise<string | undefined> {
  const result = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return (result?.contents as MarkupContent | undefined)?.value;
}

async function completions(document: TestDocument, needle: string, inside = 1): Promise<string[] | null> {
  const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  if (!result) return null;
  return ((Array.isArray(result) ? result : result.items) as CompletionItem[]).map((i) => i.label);
}

describe('Backoffice widgets files', () => {
  beforeAll(async () => {
    server = await startServer();
    // The definitions in jars are read in the background, after the jars.
    await server.log('Backoffice widgets files and definitions read');
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('go from an id to its widget in any widgets file, SAP\'s too, and from a STUB_ id to its action in the jar', async () => {
    const file = await server.open(module);
    expect(await definition(file, 'widgetId="mainSlot"', 11)).toEqual([`${main}:7`]);
    expect(await definition(file, 'remove widgetId="editorToolbar"', 18)).toEqual([`${main}:10`]);
    expect(await definition(file, 'sourceWidgetId="explorerTree"', 17)).toEqual([`${main}:8`]);
    expect(await definition(file, 'targetWidgetId="warrantyPanel"', 17)).toEqual([`${module}:8`]);
    expect(await definition(file, 'sourceWidgetId="STUB_cockpit', 17)).toEqual([`hybris-jar:${jar}!/cockpitng/widgets/actions/sync/definition.xml:3`]);
    // And from an imported file, to a widget its importer adds.
    const other = await server.open(imported);
    expect(await definition(other, 'widgetId="warrantyPanel"', 11)).toEqual([`${module}:8`]);
    await other.close();
    await file.close();
  });

  it('go from widgetDefinitionId to the definition, on disk or in a jar, from a socket to where it is declared, and from an import to its file', async () => {
    const file = await server.open(module);
    expect(await definition(file, 'widgetDefinitionId="shop', 21)).toEqual([`${panelDefinition}:2`]);
    expect(await definition(file, 'outputId="nodeSelected"', 11)).toEqual([`hybris-jar:${jar}!/cockpitng/widgets/explorertree/definition.xml:6`]);
    expect(await definition(file, 'inputId="selectedNode"', 10)).toEqual([`${panelDefinition}:7`]);
    // A virtual socket: where the widget declares it.
    expect(await definition(file, 'inputId="warrantyChanged"', 10)).toEqual([`${module}:10`]);
    expect(await definition(file, 'resource="shopbackoffice', 11)).toEqual([`${imported}:1`]);
    const other = await server.open(imported);
    expect(await definition(other, 'widgetDefinitionId="cockpit.widgets.explorertree"', 21)).toEqual([`hybris-jar:${jar}!/cockpitng/widgets/explorertree/definition.xml:3`]);
    await other.close();
    await file.close();
  });

  it('find the uses of a widget in every file, and of a definition', async () => {
    const file = await server.open(module);
    expect(await references(file, 'id="warrantyPanel"', 5)).toEqual([`${module}:19`, `${module}:20`, `${module}:21`, `${module}:22`, `${imported}:3`, `${imported}:6`]);
    expect(await references(file, 'targetWidgetId="editorArea"', 17, true)).toEqual([
      `${main}:9`,
      `${main}:17`,
      `${main}:18`,
      `${module}:15`,
      `${module}:20`,
      `${module}:22`,
      'bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets/backoffice-notification-widgets.xml:8',
    ]);
    const other = await server.open(imported);
    expect(await references(other, 'widgetDefinitionId="cockpit.widgets.explorertree"', 21)).toEqual([`${main}:8`, `${imported}:4`]);
    await other.close();
    await file.close();
  });

  it('complete widget ids (with the stubs where a connection names one), definitions and the sockets of the connection\'s widget', async () => {
    const file = await server.open(module);
    const ids = await completions(file, 'sourceWidgetId="explorerTree"', 17);
    expect(ids).toEqual(expect.arrayContaining(['mainSlot', 'explorerTree', 'editorArea', 'notificationArea', 'warrantyPanel', 'warrantyList', 'STUB_cockpit.actions.sync']));
    expect(await completions(file, 'widgetId="mainSlot"', 11)).not.toContain('STUB_cockpit.actions.sync');
    expect(await completions(file, 'widgetDefinitionId="shop', 21)).toEqual(expect.arrayContaining(['cockpit.widgets.explorertree', 'cockpit.actions.sync', 'shop.backoffice.widgets.warrantypanel']));
    expect(await completions(file, 'inputId="selectedNode"', 10)).toEqual(['warrantyChanged', 'selectedNode', 'refresh', 'activate']);
    expect(await completions(file, 'outputId="warrantySelected"', 11)).toEqual(['warrantySelected']);
    // Not on a widget's own id.
    expect(await completions(file, 'id="warrantyPanel"', 5)).toBeNull();
    await file.close();
  });

  it('show where a widget is declared and its sockets, what a stub stands for, and a definition', async () => {
    const file = await server.open(module);
    expect(await hover(file, 'targetWidgetId="editorArea"', 17)).toMatch(/^\*\*editorArea\*\*: Editor Area\n\n- `cockpit.widgets.editorarea`, slot `center`, in `mainSlot`: \[.*backoffice-widgets\.xml\]\(.*#L9\)\n\nInputs: `inputObject`\n\nOutputs: `cockpit\.action\.delete\.success`, `currentObject`$/);
    expect(await hover(file, 'sourceWidgetId="STUB_cockpit', 17)).toMatch(/^\*\*STUB_cockpit\.actions\.sync\*\*: the stub widget of the action `cockpit\.actions\.sync` \(Synchronize\)\n\n\[cockpitcore-fixture\.jar!\/cockpitng\/widgets\/actions\/sync\/definition\.xml\]/);
    expect(await hover(file, 'widgetDefinitionId="shop', 21)).toMatch(/^\*\*shop\.backoffice\.widgets\.warrantypanel\*\*: widget definition, Warranty Panel\n\n.*\n\nExtends `cockpit\.widgets\.borderlayout`\n\nInputs: `selectedNode`, `refresh`\n\nOutputs: `warrantySelected`$/);
    expect(await hover(file, 'inputId="warrantyChanged"', 10)).toBe('**warrantyChanged**: input of `warrantyPanel`, `java.lang.Object` (a virtual socket)');
    await file.close();
  });

  it('outline the widgets as nested, the extensions with what they change, the connections and the imports', async () => {
    const file = await server.open(main);
    const symbols = (await server.client.sendRequest(DocumentSymbolRequest.type, { textDocument: file.textDocument })) as DocumentSymbol[];
    const names = (list: DocumentSymbol[] | undefined): unknown[] => (list ?? []).map((s) => (s.children?.length ? { [s.name]: names(s.children) } : s.name));
    expect(names(symbols)).toEqual([
      'backoffice-widgets/backoffice-notification-widgets.xml',
      { mainSlot: ['explorerTree', { editorArea: ['editorToolbar'] }] },
      'explorerTree.nodeSelected → editorArea.inputObject',
      'STUB_cockpit.actions.sync.syncContext → editorArea.inputObject',
    ]);
    await file.close();
    const own = await server.open(module);
    const ownSymbols = (await server.client.sendRequest(DocumentSymbolRequest.type, { textDocument: own.textDocument })) as DocumentSymbol[];
    expect(names(ownSymbols).slice(0, 3)).toEqual(['shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml', { mainSlot: ['warrantyPanel'] }, { editorArea: ['remove editorToolbar'] }]);
    await own.close();
  });

  it('report an unknown id and an id twice in the file while it\'s edited, and nothing once fixed', async () => {
    const file = await server.open(module);
    const original = file.text;
    expect(await server.diagnostics(file.uri)).toEqual([]);
    await file.change(
      original
        .replace('targetWidgetId="warrantyPanel" inputId="selectedNode"', 'targetWidgetId="warantyPanel" inputId="selectedNode"')
        .replace('<remove widgetId="editorToolbar"/>', '<widget id="warrantyPanel" widgetDefinitionId="cockpit.widgets.borderlayout"/>'),
    );
    const problems = await server.diagnostics(file.uri, (d) => d.length === 2);
    expect(problems.map((d) => `${d.code} ${d.range.start.line + 1} ${d.message}`)).toEqual([
      'unknown-widget 19 No Backoffice widgets file declares a widget "warantyPanel": the Backoffice drops this connection without a message',
      'duplicate-widget 16 Widget "warrantyPanel" is declared twice in this file (first on line 8): connections and extensions reach only the first, as the Backoffice looks widgets up by id',
    ]);
    await file.change(original);
    expect(await server.diagnostics(file.uri, (d) => d.length === 0)).toEqual([]);
    await file.close();
  });
});

describe('Backoffice widgets files without the Backoffice\'s own', () => {
  let root: string;
  let copy: TestServer;

  beforeAll(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-widgets-'));
    cpSync(path.dirname(HYBRIS_DIR), root, { recursive: true });
    copy = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root] } });
    await copy.log('Backoffice widgets files and definitions read');
  });
  afterAll(async () => {
    await copy?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it('report nothing about ids once that file is gone: what it declares can\'t be told', async () => {
    const file = await copy.open(path.join(root, 'hybris', module));
    await file.change(file.text.replace('targetWidgetId="warrantyPanel" inputId="selectedNode"', 'targetWidgetId="warantyPanel" inputId="selectedNode"'));
    expect((await copy.diagnostics(file.uri, (d) => d.length === 1)).map((d) => d.code)).toEqual(['unknown-widget']);
    const mainCopy = path.join(root, 'hybris', main);
    rmSync(mainCopy);
    await copy.filesChanged([{ file: mainCopy, type: FileChangeType.Deleted }]);
    expect(await copy.diagnostics(file.uri, (d) => d.length === 0)).toEqual([]);
    // Navigation still works within what is read.
    const found = (await copy.client.sendRequest(DefinitionRequest.type, { textDocument: file.textDocument, position: file.at('sourceWidgetId="warrantyPanel"', 0, 17) })) as Location[];
    expect(found.map((l) => path.basename(URI.parse(l.uri).fsPath))).toEqual(['shopbackoffice-backoffice-widgets.xml']);
    await file.close();
  });
});
