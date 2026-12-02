// The requests server.test.ts doesn't cover, over the protocol: what each kind of file answers.
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CodeActionRequest,
  CodeLensRefreshRequest,
  CodeLensRequest,
  CompletionRequest,
  DefinitionRequest,
  DidChangeConfigurationNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  DocumentFormattingRequest,
  DocumentHighlightRequest,
  DocumentLinkRequest,
  DocumentRangeFormattingRequest,
  DocumentSymbolRequest,
  FileChangeType,
  FoldingRangeRequest,
  HoverRequest,
  PrepareRenameRequest,
  ReferencesRequest,
  RenameRequest,
  type CodeAction,
  type CompletionItem,
  type DocumentSymbol,
  type Location,
  type Range,
  type TextEdit,
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { polyglotFile } from './features/flexibleSearch';
import { IMPEX_COLUMN_REQUEST, SERVER_INFO_METHOD } from './protocol';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from './serverHarness';

const shopcore = 'bin/custom/shop/shopcore';
const formatting = { tabSize: 4, insertSpaces: true };

let server: TestServer;

/** A place as `file:line:character`, the file relative to the fixture's hybris folder; lines from 1. */
const where = (uri: string, range: Range) => `${path.relative(HYBRIS_DIR, URI.parse(uri).fsPath)}:${range.start.line + 1}:${range.start.character}`;
const span = (range: Range) => `${range.start.line + 1}:${range.start.character}-${range.end.line + 1}:${range.end.character}`;

async function references(document: TestDocument, needle: string, inside?: number): Promise<string[] | null> {
  const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), context: { includeDeclaration: true } })) as Location[] | null;
  return result?.map((l) => where(l.uri, l.range)) ?? null;
}

async function definition(document: TestDocument, needle: string, inside?: number): Promise<string[]> {
  const result = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) })) as Location[] | null;
  return (result ?? []).map((l) => where(l.uri, l.range));
}

/** The labels offered, or null when the server answers nothing. */
async function completions(document: TestDocument, needle: string, inside?: number): Promise<string[] | null> {
  const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  if (result === null) return null;
  return ((Array.isArray(result) ? result : result.items) as CompletionItem[]).map((c) => c.label);
}

async function lenses(document: TestDocument): Promise<string[] | null> {
  const result = await server.client.sendRequest(CodeLensRequest.type, { textDocument: document.textDocument });
  return result?.map((l) => l.command?.title ?? '') ?? null;
}

async function highlights(document: { textDocument: { uri: string } }, position: { line: number; character: number }): Promise<string[] | null> {
  const result = await server.client.sendRequest(DocumentHighlightRequest.type, { textDocument: document.textDocument, position });
  return result?.map((h) => `${span(h.range)} ${h.kind}`) ?? null;
}

async function symbols(document: { textDocument: { uri: string } }): Promise<string[] | null> {
  const result = (await server.client.sendRequest(DocumentSymbolRequest.type, { textDocument: document.textDocument })) as DocumentSymbol[] | null;
  return result?.map((s) => s.name) ?? null;
}

async function links(document: TestDocument): Promise<string[] | null> {
  const result = await server.client.sendRequest(DocumentLinkRequest.type, { textDocument: document.textDocument });
  return result?.map((l) => `${span(l.range)} ${l.target ? path.relative(HYBRIS_DIR, URI.parse(l.target).fsPath) : ''}`) ?? null;
}

const edits = (result: TextEdit[] | null) => result?.map((e) => `${span(e.range)} ${e.newText}`) ?? null;

/** A document the harness can't open (not a file of the fixture): unsaved, or outside every installation. */
async function openUri(uri: string, languageId: string, text: string): Promise<{ textDocument: { uri: string }; close(): Promise<void> }> {
  await server.client.sendNotification(DidOpenTextDocumentNotification.type, { textDocument: { uri, languageId, version: 1, text } });
  return { textDocument: { uri }, close: () => server.client.sendNotification(DidCloseTextDocumentNotification.type, { textDocument: { uri } }) };
}

describe('requests by kind of file', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  describe('references', () => {
    it('items.xml: the declarations and uses of a type, with its uses in ImpEx, its interceptor mappings and its localization keys', async () => {
      const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
      expect(await references(items, 'code="Warranty"', 7)).toEqual([
        `${shopcore}/resources/shopcore-items.xml:32:19`,
        'bin/custom/autoloaded/shopextras/resources/shopextras-items.xml:5:18',
        `${shopcore}/resources/shopcore-items.xml:26:24`,
        `${shopcore}/resources/shopcore/import/essentialdata-jobs.impex:21:14`,
        `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:7:14`,
        `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:16:7`,
        `${shopcore}/resources/shopcore/import/sampledata-scripts.impex:3:14`,
        `${shopcore}/resources/shopcore-spring.xml:33:35`,
        `${shopcore}/resources/localization/shopcore-locales_de.properties:1:0`,
        `${shopcore}/resources/localization/shopcore-locales_en.properties:2:0`,
        `${shopcore}/resources/localization/shopcore-locales_en.properties:3:0`,
      ]);
      expect(await references(items, 'qualifier="years"', 12)).toEqual([
        `${shopcore}/resources/shopcore-items.xml:46:27`,
        `${shopcore}/resources/shopcore/import/essentialdata-jobs.impex:21:62`,
        `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:7:69`,
        `${shopcore}/resources/shopcore/import/sampledata-scripts.impex:3:55`,
        `${shopcore}/resources/localization/shopcore-locales_de.properties:2:0`,
        `${shopcore}/resources/localization/shopcore-locales_en.properties:5:0`,
      ]);
    });

    it('beans.xml: the declarations and uses of a bean class', async () => {
      const beans = await server.open('bin/custom/shop/shopfacades/resources/shopfacades-beans.xml');
      expect(await references(beans, 'WarrantyData')).toEqual(['bin/custom/shop/shopfacades/resources/shopfacades-beans.xml:4:14', 'bin/custom/shop/shopfacades/resources/shopfacades-beans.xml:14:54']);
    });

    it('Spring XML: the uses of a bean name', async () => {
      const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
      expect(await references(spring, 'ref="warrantyService"', 6)).toEqual([
        `${shopcore}/resources/shopcore-spring.xml:6:45`,
        `${shopcore}/resources/shopcore-spring.xml:12:40`,
        'bin/custom/shop/shopfacades/resources/shopfacades-spring.xml:8:40',
        'bin/custom/shop/shopfacades/resources/shopfacades-spring.xml:12:40',
      ]);
      await spring.close();
    });

    it('Spring XML: a bean a business process runs lists the process action too', async () => {
      // The fixture's action beans come from a component scan; a ref in the open file names one.
      const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
      const original = spring.text;
      await spring.change(original.replace('ref="warrantyService"', 'ref="checkWarrantyAction"'));
      // (Once the edit is indexed, the ref itself is listed too.)
      expect(await references(spring, 'ref="checkWarrantyAction"', 6)).toEqual(
        expect.arrayContaining([`${shopcore}/src/com/example/shop/core/process/actions/CheckWarrantyAction.java:7:13`, `${shopcore}/resources/shopcore/processes/warranty-process.xml:7:34`]),
      );
      await spring.change(original);
      await spring.close();
    });

    it('ImpEx, FlexibleSearch and Java queries: the declarations and uses of a type', async () => {
      const declarations = [
        `${shopcore}/resources/shopcore-items.xml:32:19`,
        'bin/custom/autoloaded/shopextras/resources/shopextras-items.xml:5:18',
        `${shopcore}/resources/shopcore-items.xml:26:24`,
        `${shopcore}/resources/shopcore/import/essentialdata-jobs.impex:21:14`,
        `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:7:14`,
        `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:16:7`,
        `${shopcore}/resources/shopcore/import/sampledata-scripts.impex:3:14`,
      ];
      const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
      expect(await references(impex, 'INSERT_UPDATE Warranty', 15)).toEqual(declarations);
      const fxs = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
      expect(await references(fxs, 'Warranty AS')).toEqual(declarations);
      const javaFile = `${shopcore}/src/com/example/shop/core/warranty/WarrantyService.java`;
      const java = await server.open(javaFile, { text: 'class Queries\n{\n\tString QUERY = "SELECT {pk} FROM {Warranty}";\n}\n' });
      expect(await references(java, '{Warranty}', 2)).toEqual(declarations);
      await java.close();
    });

    it('a business process: the uses of a node; Java outside a query: nothing', async () => {
      const process = await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`);
      expect(await references(process, 'id="waitForExpiry"', 5)).toEqual([`${shopcore}/resources/shopcore/processes/warranty-process.xml:12:11`, `${shopcore}/resources/shopcore/processes/warranty-process.xml:8:28`]);
      const java = await server.open(`${shopcore}/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java`);
      expect(await references(java, 'WarrantyModel._TYPECODE', 17)).toBeNull();
    });

    it('an unsaved ImpEx file belongs to the only project', async () => {
      const untitled = await openUri('untitled:Untitled-1', 'impex', 'INSERT Warranty;code\n;basic\n');
      const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: untitled.textDocument, position: { line: 0, character: 9 }, context: { includeDeclaration: true } })) as Location[];
      expect(result.map((l) => l.uri)).toContain(URI.file(path.join(HYBRIS_DIR, shopcore, 'resources/shopcore-items.xml')).toString());
      await untitled.close();
    });
  });

  it('Java: a type in a query string goes to items.xml; elsewhere the Java features answer', async () => {
    const javaFile = `${shopcore}/src/com/example/shop/core/warranty/WarrantyService.java`;
    const java = await server.open(javaFile, { text: 'class Queries\n{\n\tString QUERY = "SELECT {pk} FROM {Warranty}";\n\t@Resource(name = "flexibleSearchService")\n\tObject service;\n}\n' });
    expect(await definition(java, '{Warranty}', 2)).toEqual([`${shopcore}/resources/shopcore-items.xml:32:19`]);
    expect(await definition(java, '"flexibleSearchService"', 2)).toEqual(['bin/platform/ext/core/resources/core-spring.xml:11:11']);
    await java.close();
  });

  it('code lenses: items.xml, beans.xml and Java; none elsewhere', async () => {
    expect(await lenses(await server.open(`${shopcore}/resources/shopcore-items.xml`))).toEqual(['WarrantyType.java', 'WarrantyModel.java', 'ProductModel.java', 'ShopProductModel.java']);
    expect(await lenses(await server.open('bin/custom/shop/shopfacades/resources/shopfacades-beans.xml'))).toEqual(['WarrantyData.java', 'ProductData.java', 'WarrantyBadge.java']);
    // The class's beans; the bean of an injected field's name.
    expect(await lenses(await server.open(`${shopcore}/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java`))).toEqual([
      'Spring bean: defaultWarrantyService',
      'Spring bean: defaultFlexibleSearchService',
    ]);
    expect(await lenses(await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`))).toBeNull();
  });

  it('document highlights: an ImpEx macro, a process node, a Spring bean name', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await highlights(impex, impex.at('$productCatalog', 0, 2))).toEqual(['2:1-2:15 3', '3:50-3:65 2', '3:115-3:130 2']);
    const process = await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`);
    expect(await highlights(process, process.at('id="waitForExpiry"', 0, 5))).toEqual(['12:11-12:24 3', '8:28-8:41 2']);
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    expect(await highlights(spring, spring.at('ref="warrantyService"', 0, 6))).toEqual(['6:45-6:60 3', '12:40-12:55 2']);
    await spring.close();
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await highlights(items, items.at('code="Warranty"', 0, 7))).toBeNull();
  });

  it('document highlights and symbols of an unsaved ImpEx file', async () => {
    const untitled = await openUri('untitled:Untitled-2', 'impex', '$a=1\nINSERT Warranty;code\n;$a\n');
    expect(await highlights(untitled, { line: 0, character: 1 })).toEqual(['1:1-1:2 3', '3:1-3:3 2']);
    expect(await symbols(untitled)).toEqual(['$a', 'INSERT Warranty']);
    await untitled.close();
  });

  it('document symbols of each kind of file', async () => {
    expect(await symbols(await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`))).toEqual([
      '$productCatalog',
      '$catalogVersion',
      '$lang',
      '$defaultYears',
      'INSERT_UPDATE Warranty',
      'UPDATE Product',
      'REMOVE Warranty',
    ]);
    expect(await symbols(await server.open(`${shopcore}/resources/shopcore-items.xml`))).toHaveLength(5);
    expect(await symbols(await server.open('bin/custom/shop/shopfacades/resources/shopfacades-beans.xml'))).not.toBeNull();
    expect(await symbols(await server.open(`${shopcore}/resources/shopcore-backoffice-config.xml`))).toEqual(['explorer-tree', 'listview', 'editor-area', 'advanced-search', 'create-wizard']);
    expect(await symbols(await server.open('config/localextensions.xml'))).toEqual([
      '${HYBRIS_BIN_DIR}',
      '${HYBRIS_BIN_DIR}/custom/autoloaded',
      'commercefacades',
      'shopcore',
      'shopfacades',
      'shopbackoffice',
      '${HYBRIS_BIN_DIR}/custom/shop/shopocc',
    ]);
    expect(await symbols(await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`))).toEqual(['warranty-process']);
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    expect(await symbols(spring)).toHaveLength(34);
    await spring.close();
    expect(await symbols(await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`))).toBeNull();
    // Decided from the text alone: a Spring file outside every installation has an outline too.
    const outside = await openUri('file:///nowhere/some-spring.xml', 'xml', '<beans xmlns="http://www.springframework.org/schema/beans">\n\t<bean id="one" class="a.B"/>\n</beans>\n');
    expect(await symbols(outside)).toEqual(['one']);
    await outside.close();
  });

  it('folding of ImpEx only', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await server.client.sendRequest(FoldingRangeRequest.type, { textDocument: impex.textDocument })).toEqual([
      { startLine: 6, endLine: 10 },
      { startLine: 12, endLine: 13 },
      { startLine: 15, endLine: 16 },
    ]);
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await server.client.sendRequest(FoldingRangeRequest.type, { textDocument: items.textDocument })).toBeNull();
  });

  it('document links: the files Spring XML and properties name', async () => {
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    expect(await links(spring)).toEqual([
      `22:35-22:85 ${shopcore}/resources/shopcore/processes/warranty-process.xml`,
      `129:35-129:91 ${shopcore}/resources/shopcore/processes/warranty-claim-process.xml`,
    ]);
    await spring.close();
    expect(await links(await server.open(`${shopcore}/project.properties`))).toEqual([`1:29-1:48 ${shopcore}/resources/shopcore-spring.xml`]);
    expect(await links(await server.open(`${shopcore}/resources/shopcore-items.xml`))).toBeNull();
  });

  it('rename with prepare: an ImpEx macro and a process node', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    const at = impex.at('$productCatalog', 0, 2);
    expect(await server.client.sendRequest(PrepareRenameRequest.type, { textDocument: impex.textDocument, position: at })).toEqual({ range: { start: { line: 1, character: 1 }, end: { line: 1, character: 15 } }, placeholder: 'productCatalog' });
    const renamed = await server.client.sendRequest(RenameRequest.type, { textDocument: impex.textDocument, position: at, newName: '$catalog' });
    expect(edits(renamed?.changes?.[impex.uri] ?? null)).toEqual(['2:1-2:15 catalog', '3:51-3:65 catalog', '3:116-3:130 catalog']);

    const process = await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`);
    const node = process.at('to="waitForExpiry"', 0, 5);
    expect(await server.client.sendRequest(PrepareRenameRequest.type, { textDocument: process.textDocument, position: node })).toEqual({ range: { start: { line: 7, character: 28 }, end: { line: 7, character: 41 } }, placeholder: 'waitForExpiry' });
    const nodeRenamed = await server.client.sendRequest(RenameRequest.type, { textDocument: process.textDocument, position: node, newName: 'waitForEnd' });
    expect(edits(nodeRenamed?.changes?.[process.uri] ?? null)).toEqual(['12:11-12:24 waitForEnd', '8:28-8:41 waitForEnd']);

    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await server.client.sendRequest(PrepareRenameRequest.type, { textDocument: items.textDocument, position: items.at('code="Warranty"', 0, 7) })).toBeNull();
    // Decided from the document alone: an unsaved ImpEx file renames too.
    const untitled = await openUri('untitled:Untitled-3', 'impex', '$a=1\nINSERT Warranty;code\n;$a\n');
    const unsaved = await server.client.sendRequest(RenameRequest.type, { textDocument: untitled.textDocument, position: { line: 0, character: 1 }, newName: 'b' });
    expect(edits(unsaved?.changes?.['untitled:Untitled-3'] ?? null)).toEqual(['1:1-1:2 b', '3:2-3:3 b']);
    await untitled.close();
  });

  describe('ImpEx document ids, classes and jobs', () => {
    const jobs = `${shopcore}/resources/shopcore/import/essentialdata-jobs.impex`;

    it('a document id: definition, references, highlights, rename, the outline', async () => {
      const impex = await server.open(jobs);
      // From a use (a row of the Warranty block) to the row that defines it, also one further down.
      expect(await definition(impex, ';kettle;1;', 2)).toEqual([`${jobs}:18:1`]);
      expect(await definition(impex, ';toaster;1;', 2)).toEqual([`${jobs}:27:1`]);
      expect(await definition(impex, '(&productRef)', 2)).toEqual([`${jobs}:16:22`, `${jobs}:26:22`]);
      expect(await references(impex, ';kettle;P-2001', 2)).toEqual([`${jobs}:18:1`, `${jobs}:23:14`]);
      expect(await highlights(impex, impex.at(';kettle;1;', 0, 2))).toEqual(['18:1-18:7 3', '23:14-23:20 2']);
      const at = impex.at(';kettle;P-2001', 0, 2);
      expect(await server.client.sendRequest(PrepareRenameRequest.type, { textDocument: impex.textDocument, position: at })).toEqual({ range: { start: { line: 17, character: 1 }, end: { line: 17, character: 7 } }, placeholder: 'kettle' });
      const renamed = await server.client.sendRequest(RenameRequest.type, { textDocument: impex.textDocument, position: at, newName: 'waterKettle' });
      expect(edits(renamed?.changes?.[impex.uri] ?? null)).toEqual(['18:1-18:7 waterKettle', '23:14-23:20 waterKettle']);
      // The column's name, in every header.
      const column = await server.client.sendRequest(RenameRequest.type, { textDocument: impex.textDocument, position: impex.at('&productRef', 0, 2), newName: '&product' });
      expect(edits(column?.changes?.[impex.uri] ?? null)).toEqual(['16:23-16:33 product', '21:50-21:60 product', '26:23-26:33 product']);
      await expect(server.client.sendRequest(RenameRequest.type, { textDocument: impex.textDocument, position: at, newName: 'a;b' })).rejects.toThrow(/can't hold/);
      const outline = (await server.client.sendRequest(DocumentSymbolRequest.type, { textDocument: impex.textDocument })) as DocumentSymbol[];
      const products = outline.find((s) => s.name === 'INSERT_UPDATE Product')!;
      expect(products.children?.map((c) => `${c.name} ${c.detail ?? ''}`.trim())).toEqual(['&productRef', 'code [unique=true]', '$catalogVersion', 'coffeeMachine &productRef', 'kettle &productRef']);
      await impex.close();
    });

    it('a class, a job bean and a cron expression', async () => {
      const impex = await server.open(jobs);
      expect(await definition(impex, 'cellDecorator=de.hybris', 20)).toEqual([]);
      // A class with no source: the client asks the Java extension for it by name.
      const compiled = await server.client.sendRequest('hybris/compiledBeanClass', { textDocument: impex.textDocument, position: impex.at('cellDecorator=de.hybris', 0, 20) });
      expect(compiled).toBe('de.hybris.platform.commercefacades.sample.SampleWarrantyHelper');
      const hover = async (needle: string, inside: number) => {
        const result = await server.client.sendRequest(HoverRequest.type, { textDocument: impex.textDocument, position: impex.at(needle, 0, inside) });
        return result && typeof result.contents === 'object' && 'value' in result.contents ? result.contents.value : undefined;
      };
      expect(await hover('cellDecorator=de.hybris', 20)).toMatch(/^\*\*de\.hybris\.platform\.commercefacades\.sample\.SampleWarrantyHelper\*\*\n\nNo source in this project/);
      // springId: the bean of the core context, from a row and from the column's default.
      expect(await definition(impex, ';warrantyReminderJob', 3)).toEqual([`${shopcore}/resources/shopcore-spring.xml:125:11`]);
      expect(await definition(impex, 'default=warrantyReminderJob', 10)).toEqual([`${shopcore}/resources/shopcore-spring.xml:125:11`]);
      // On a value: its column, then what the value is.
      expect(await hover(';warrantyReminderJob', 3)).toMatch(
        /^\*\*Column 2 of 2\*\*: `springId\[default=warrantyReminderJob\]`\n\n`ServicelayerJob\.springId`: `java\.lang\.String` · default `warrantyReminderJob`\n\n---\n\n\*\*warrantyReminderJob\*\* \(`com\.example\.shop\.core\.warranty\.impl\.WarrantyReminderJob`\)/,
      );
      expect(await hover('0 0 2 ? * MON-FRI', 3)).toMatch(/\n\n---\n\n\*\*Cron expression\*\* \(Quartz, seconds first\)\n\nAt 02:00, on Monday through Friday\.\n\n\| Field \| Value \| Means \|/);
      // Elsewhere in a row, the column alone, for the value under the cursor.
      const plain = await server.client.sendRequest(HoverRequest.type, { textDocument: impex.textDocument, position: impex.at(';coffee-basic;', 0, 3) });
      expect(plain).toEqual({ contents: { kind: 'markdown', value: '**Column 1 of 4**: `code[unique=true]`\n\n`Warranty.code`: `java.lang.String` · unique' }, range: { start: { line: 21, character: 1 }, end: { line: 21, character: 13 } } });
      await impex.close();
    });

    it('column commands: the edits and where the cursor goes, or why not', async () => {
      const text = 'INSERT Warranty; code; years\n               ; a   ; 1\n';
      const untitled = await openUri('untitled:Untitled-4', 'impex', text);
      const column = (character: number, command: 'moveLeft' | 'moveRight' | 'insert' | 'remove') =>
        server.client.sendRequest(IMPEX_COLUMN_REQUEST, { textDocument: untitled.textDocument, position: { line: 0, character }, command });
      // A formatted block stays formatted.
      expect(await column(18, 'moveRight')).toEqual({
        edits: [
          { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 28 } }, newText: 'INSERT Warranty; years; code' },
          { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 24 } }, newText: '               ; 1    ; a' },
        ],
        cursor: { line: 0, character: 24 },
      });
      expect(await column(18, 'moveLeft')).toEqual({ refused: 'This is the first column already.' });
      await untitled.close();
    });

    it('the checks: an id no row defines, a class and a job bean that exist nowhere', async () => {
      const text = [
        'INSERT_UPDATE Product;&productRef;code[unique=true]',
        ';kettle;P-1',
        'INSERT_UPDATE Warranty;code[unique=true];product(&productRef);years[translator=com.example.shop.Missing]',
        ';w;kettel;1',
        'INSERT_UPDATE ServicelayerJob;code[unique=true];springId',
        ';j;noSuchJob',
        '',
      ].join('\n');
      const impex = await server.open(jobs, { text });
      const diagnostics = await server.diagnostics(impex.uri, (d) => d.some((p) => p.code === 'unknown-class'));
      expect(diagnostics.filter((d) => ['unknown-document-id', 'unknown-class', 'unknown-bean'].includes(String(d.code))).map((d) => `${span(d.range)} ${d.code} ${d.severity}`)).toEqual([
        '4:3-4:9 unknown-document-id 2',
        '3:79-3:103 unknown-class 1',
        '6:3-6:12 unknown-bean 1',
      ]);
      await impex.close();
    });
  });

  it('formatting: ImpEx by document and by range, a query file whole', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    const document = await server.client.sendRequest(DocumentFormattingRequest.type, { textDocument: impex.textDocument, options: formatting });
    expect(edits(document)).toEqual([
      '13:0-13:62 UPDATE Product; code[unique=true]; $catalogVersion; warrantyYears',
      '14:0-14:10               ; P-1000           ;                ; 2',
      '16:0-16:33 REMOVE Warranty; code[unique=true]',
      '17:0-17:9                ; obsolete',
    ]);
    const range = { start: { line: 12, character: 0 }, end: { line: 13, character: 0 } };
    const ranged = await server.client.sendRequest(DocumentRangeFormattingRequest.type, { textDocument: impex.textDocument, range, options: formatting });
    expect(edits(ranged)).toEqual(['13:0-13:62 UPDATE Product; code[unique=true]; $catalogVersion; warrantyYears', '14:0-14:10               ; P-1000           ;                ; 2']);

    const fxs = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
    const whole = [
      '1:0-5:0 SELECT {w:code}, {w:name[en]}, {p:code}\nFROM {Warranty AS w\n      JOIN Product AS p ON {w:product} = {p:pk}}\nWHERE {w:type} = ?type\nORDER BY {w:code}\n',
    ];
    expect(edits(await server.client.sendRequest(DocumentFormattingRequest.type, { textDocument: fxs.textDocument, options: formatting }))).toEqual(whole);
    expect(edits(await server.client.sendRequest(DocumentRangeFormattingRequest.type, { textDocument: fxs.textDocument, range: { start: { line: 0, character: 0 }, end: { line: 1, character: 0 } }, options: formatting }))).toEqual(whole);
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await server.client.sendRequest(DocumentFormattingRequest.type, { textDocument: items.textDocument, options: formatting })).toBeNull();
  });

  it('code actions: the closest type, and turning the check off or changing its severity', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/sampledata-products.impex`);
    await impex.change(impex.text.replace('INSERT_UPDATE ShopProduct;', 'INSERT_UPDATE ShopProdukt;'));
    const problems = await server.diagnostics(impex.uri, (d) => d.length > 0);
    const actions = (await server.client.sendRequest(CodeActionRequest.type, { textDocument: impex.textDocument, range: problems[0]!.range, context: { diagnostics: problems } })) as CodeAction[];
    expect(actions.map((a) => a.title)).toEqual(['Change to "ShopProduct"', 'Turn off this check (hybris.checks.impex.unknownType)', "Change this check's severity…"]);
    expect(actions[0]!.edit?.changes?.[impex.uri]).toEqual([{ range: problems[0]!.range, newText: 'ShopProduct' }]);
    expect(actions[1]!.command).toEqual({ title: 'Turn off', command: 'hybris.checks.set', arguments: ['hybris.checks.impex.unknownType', 'off'] });
    // Closed: its problems are cleared.
    await impex.close();
    expect(await server.diagnostics(impex.uri, (d) => d.length === 0)).toEqual([]);
  });

  it('completion in ImpEx, FlexibleSearch, Polyglot Query, Backoffice config, a process, localextensions.xml and a Java query', async () => {
    const attributes = ['product', 'code', 'name', 'type', 'years', 'aliases', 'terms', 'extendedCoverage'];
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await completions(impex, 'INSERT_UPDATE Warranty', 15)).toEqual(expect.arrayContaining(['Warranty', 'Product', 'GenericItem']));
    const fxs = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
    expect(await completions(fxs, '{w:code}', 3)).toEqual(expect.arrayContaining(attributes));
    const pgq = await server.open(`${shopcore}/resources/queries/warranty-by-code.pgq`);
    expect(await completions(pgq, '{code}', 1)).toEqual(expect.arrayContaining(attributes));
    const backoffice = await server.open(`${shopcore}/resources/shopcore-backoffice-config.xml`);
    expect(await completions(backoffice, 'qualifier="code"', 11)).toEqual(expect.arrayContaining(attributes));
    const process = await server.open(`${shopcore}/resources/shopcore/processes/warranty-process.xml`);
    expect(await completions(process, 'bean="checkWarrantyAction"', 6)).toEqual(expect.arrayContaining(['modelService', 'flexibleSearchService']));
    const localextensions = await server.open('config/localextensions.xml');
    expect(await completions(localextensions, 'name="shopcore"', 6)).toEqual(['backoffice', 'catalog', 'commercefacades', 'commerceservices', 'core', 'shopbackoffice', 'shopcore', 'shopextras', 'shopfacades', 'shopocc', expect.any(String)]);
    const java = await server.open(`${shopcore}/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java`);
    expect(await completions(java, '"SELECT {', 9)).toEqual(expect.arrayContaining(attributes));
    expect(await completions(java, 'private FlexibleSearchService', 3)).toBeNull();
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await completions(items, 'code="Warranty"', 7)).toBeNull();
  });
});

describe('the lenses on injected beans', () => {
  const job = `${shopcore}/src/com/example/shop/core/warranty/impl/WarrantyReminderJob.java`;
  const byName = [
    'Spring bean: warrantyReminderJob',
    'Spring bean: defaultWarrantyService',
    'Spring bean: warrantyNotifier',
    'Spring bean: warrantyReminderSettings',
    'Spring bean: defaultWarrantyChecks',
    'Spring bean: warrantyChannels',
  ];
  // The two fields no bean name answers (one of them named after a bean of another class) get theirs by type.
  const byType = [...byName.slice(0, 4), 'Spring bean: defaultWarrantyService', 'Spring bean: warrantyNotifier', ...byName.slice(4)];

  afterAll(async () => {
    await server?.stop();
  });

  it('are left out when the setting is off at start, come back when it is turned on, and by type once those are read', async () => {
    server = await startServer({ initializationOptions: { injectedBeanLens: false }, capabilities: { workspace: { codeLens: { refreshSupport: true } } } });
    let refreshes = 0;
    server.client.onRequest(CodeLensRefreshRequest.type, () => void refreshes++);
    await server.settled();
    const document = await server.open(job);
    expect(await lenses(document)).toEqual(['Spring bean: warrantyReminderJob']);
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { java: { injectedBeanLens: true } } } });
    await server.settled();
    expect(refreshes).toBe(1);
    // The beans by type aren't read yet: the lenses by name at once, and the beans by type read in the background.
    expect(await lenses(document)).toEqual(byName);
    await server.settled();
    // Read: the client is asked again, and gets the lenses by type.
    expect(refreshes).toBe(2);
    expect(await lenses(document)).toEqual(byType);
    await server.settled();
    expect(refreshes).toBe(2);
    // Other settings changing ask for nothing.
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: {}, java: { injectedBeanLens: true } } } });
    await server.settled();
    expect(refreshes).toBe(2);
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { java: { injectedBeanLens: false } } } });
    await server.settled();
    expect(await lenses(document)).toEqual(['Spring bean: warrantyReminderJob']);
    expect(refreshes).toBe(3);
  });

  it('are read by type again after the Spring index changes, and the client asked again', async () => {
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { java: { injectedBeanLens: true } } } });
    await server.settled();
    let refreshes = 0;
    server.client.onRequest(CodeLensRefreshRequest.type, () => void refreshes++);
    const document = await server.open(job);
    expect(await lenses(document)).toEqual(byType);
    // A Spring file saved: a new Spring index, so the beans by type are read again.
    await server.filesChanged([{ file: `${shopcore}/resources/shopcore-spring.xml`, type: FileChangeType.Changed }]);
    await server.settled();
    expect(await lenses(document)).toEqual(byName);
    await server.settled();
    expect(refreshes).toBe(1);
    expect(await lenses(document)).toEqual(byType);
  });
});

describe('closing a file with the project-wide checks on', () => {
  beforeAll(async () => {
    server = await startServer({ initializationOptions: { checks: { scope: 'customExtensions' } } });
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('publishes its problems as saved on disk once closed', async () => {
    const file = `${shopcore}/resources/queries/warranty-by-code.pgq`;
    const uri = URI.file(path.join(HYBRIS_DIR, file)).toString();
    // The checks run when the settings come (and 3 s after startup); the closed file gets its problems.
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { scope: 'customExtensions' } } } });
    expect(await server.diagnostics(uri)).toEqual([]);
    const pgq = await server.open(file);
    await pgq.change(pgq.text.replace('GET {Warranty}', 'GET {Warranti}'));
    expect((await server.diagnostics(uri, (d) => d.length > 0)).map((d) => d.code)).toEqual(['unknown-type']);
    await pgq.close();
    expect(await server.diagnostics(uri, (d) => d.length === 0)).toEqual([]);
    await server.client.sendRequest(SERVER_INFO_METHOD);
  });
});

describe('an open file over its problems as saved, with the project-wide checks on', () => {
  const file = `${shopcore}/resources/queries/warranty-by-code.pgq`;
  const uri = URI.file(path.join(HYBRIS_DIR, file)).toString();

  beforeAll(async () => {
    // As if the file on disk named a type that doesn't exist.
    const saved = polyglotFile.problems!.saved!;
    const check = saved.check;
    vi.spyOn(saved, 'check').mockImplementation((project, checked, text) => check(project, checked, checked.endsWith('warranty-by-code.pgq') ? text.replace('GET {Warranty}', 'GET {Warrantie}') : text));
    server = await startServer({ initializationOptions: { checks: { scope: 'customExtensions' } } });
  });
  afterAll(async () => {
    await server?.stop();
    vi.restoreAllMocks();
  });

  it("shows the open file's problems while it's open, and the saved ones again once it's closed", async () => {
    const messages = () => server.sent.filter((s) => s.uri === uri).map((s) => s.diagnostics.map((d) => d.message));
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { scope: 'customExtensions' } } } });
    await server.diagnostics(uri, (d) => d.length > 0);
    const pgq = await server.open(file);
    // Open with no problems in the editor: none shown, though the saved file has one.
    await server.diagnostics(uri, (d) => d.length === 0);
    await pgq.change(pgq.text.replace('GET {Warranty}', 'GET {Warranti}'));
    await server.diagnostics(uri, (d) => d.length > 0);
    // The project-wide checks run again meanwhile (a file saved): they don't touch the open file.
    await server.filesChanged([{ file: `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`, type: FileChangeType.Changed }]);
    await server.settled();
    await pgq.close();
    await server.diagnostics(uri, (d) => d.some((p) => String(p.message).includes('Warrantie')));
    await server.settled();
    expect(messages()).toEqual([['Unknown type "Warrantie"'], [], ['Unknown type "Warranti"'], ['Unknown type "Warrantie"']]);
  });
});

describe('a business process file named with .XML, with the project-wide checks on', () => {
  let root: string;
  let file: string;

  beforeAll(async () => {
    // A copy of the fixture whose process file has an upper-case extension and an unknown node.
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-process-'));
    cpSync(path.dirname(HYBRIS_DIR), root, { recursive: true });
    const resources = path.join(root, 'hybris', shopcore, 'resources');
    file = path.join(resources, 'shopcore/processes/warranty-process.XML');
    renameSync(path.join(resources, 'shopcore/processes/warranty-process.xml'), file);
    writeFileSync(file, readFileSync(file, 'utf8').replace('to="success"', 'to="sucess"'));
    const spring = path.join(resources, 'shopcore-spring.xml');
    writeFileSync(spring, readFileSync(spring, 'utf8').replace('processes/warranty-process.xml', 'processes/warranty-process.XML'));
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], checks: { scope: 'customExtensions' } } });
  });
  afterAll(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it('is a process file when open as well as when closed', async () => {
    const uri = URI.file(file).toString();
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { scope: 'customExtensions' } } } });
    expect((await server.diagnostics(uri, (d) => d.length > 0)).map((d) => d.code)).toEqual(['unknown-node']);
    const process = await server.open(file);
    const hover = await server.client.sendRequest(HoverRequest.type, { textDocument: process.textDocument, position: process.at('id="checkWarranty"', 0, 5) });
    expect((hover?.contents as { value: string } | undefined)?.value ?? '').toContain('**checkWarranty**: action');
    const problems = await server.diagnostics(uri, (d) => d.length > 0);
    const actions = (await server.client.sendRequest(CodeActionRequest.type, { textDocument: process.textDocument, range: problems[0]!.range, context: { diagnostics: problems } })) as CodeAction[];
    expect(actions.map((a) => a.title)).toContain('Change to "success"');
  });
});
