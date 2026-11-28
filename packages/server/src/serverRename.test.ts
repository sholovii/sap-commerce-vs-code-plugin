// Rename of FlexibleSearch table aliases over the protocol: in the fixture's query file, an
// unsaved one, Java strings (one literal, several joined around Model constants) and Groovy
// strings, and each refusal.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrepareRenameRequest, RenameRequest, type Range, type TextEdit } from 'vscode-languageserver';
import { startServer, type TestDocument, type TestServer } from './serverHarness';

const shopcore = 'bin/custom/shop/shopcore';
const daoFile = `${shopcore}/src/com/example/shop/core/warranty/impl/WarrantyQueries.java`;

let server: TestServer;

/** Each edit as `line:start-end text` (lines from 1), or what was covered when on one line. */
const span = (range: Range) => `${range.start.line + 1}:${range.start.character}-${range.end.character}`;
const listed = (edits: TextEdit[]) => edits.map((e) => `${span(e.range)} ${e.newText}`);

async function prepare(document: TestDocument, needle: string, inside = 1) {
  return server.client.sendRequest(PrepareRenameRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
}

async function rename(document: TestDocument, needle: string, newName: string, inside = 1): Promise<string[] | null> {
  const result = await server.client.sendRequest(RenameRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), newName });
  return result ? listed(result.changes?.[document.uri] ?? []) : null;
}

/** The text after the rename. */
async function renamedText(document: TestDocument, needle: string, newName: string, inside = 1): Promise<string> {
  const result = await server.client.sendRequest(RenameRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), newName });
  const lines = document.text.split('\n');
  const edits = [...(result?.changes?.[document.uri] ?? [])].sort((a, b) => b.range.start.line - a.range.start.line || b.range.start.character - a.range.start.character);
  for (const e of edits) {
    const line = lines[e.range.start.line]!;
    lines[e.range.start.line] = line.slice(0, e.range.start.character) + e.newText + line.slice(e.range.end.character);
  }
  return lines.join('\n');
}

beforeAll(async () => {
  server = await startServer();
  await server.settled();
});
afterAll(() => server.stop());

describe('rename of a FlexibleSearch alias', () => {
  it('is registered for query files, Java and Groovy', () => {
    const registration = server.registrations.find((r) => r.method === RenameRequest.method);
    expect((registration?.registerOptions as { documentSelector: { language: string }[] }).documentSelector.map((s) => s.language)).toEqual(
      expect.arrayContaining(['impex', 'flexiblesearch', 'polyglotquery', 'java', 'groovy']),
    );
  });

  it('renames in the fixture query file, from the declaration or a use', async () => {
    const fxs = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
    expect(await prepare(fxs, 'w:name')).toEqual({ range: { start: { line: 0, character: 18 }, end: { line: 0, character: 19 } }, placeholder: 'w' });
    expect(await renamedText(fxs, 'w JOIN', 'warranty', 0)).toBe(fxs.text.replace(/\bw\b/g, 'warranty'));
    expect(await rename(fxs, 'w JOIN', 'warranty', 0)).toHaveLength(6);
    // Elsewhere in the query: refused, so nothing else seems renameable.
    await expect(prepare(fxs, 'Warranty AS')).rejects.toThrow('Only a table alias can be renamed here');
    await expect(prepare(fxs, '?type')).rejects.toThrow('Only a table alias can be renamed here');
    // The new name is checked.
    await expect(rename(fxs, 'w JOIN', 'p', 0)).rejects.toThrow('"p" would clash with the alias "p" of Product in the same query');
    await expect(rename(fxs, 'w JOIN', 'where', 0)).rejects.toThrow('"where" is a keyword');
    await expect(rename(fxs, 'w JOIN', 'w-1', 0)).rejects.toThrow(/letters, digits and _/);
    await fxs.close();
  });

  it('keeps to a query of a file with several, and to its scope, unsaved', async () => {
    const text = [
      'SELECT {p.pk} FROM {Product AS p};',
      'SELECT {p.pk} FROM {Product AS p} WHERE EXISTS ({{ SELECT {p.pk} FROM {ShopProduct AS p} }}) AND {p.code} = ?c',
    ].join('\n');
    const fxs = await server.open('/tmp/untitled-queries.fxs', { text });
    expect(await renamedText(fxs, 'p.code', 'prod')).toBe(
      ['SELECT {p.pk} FROM {Product AS p};', 'SELECT {prod.pk} FROM {Product AS prod} WHERE EXISTS ({{ SELECT {p.pk} FROM {ShopProduct AS p} }}) AND {prod.code} = ?c'].join('\n'),
    );
    // Between the queries: not ours, not refused.
    expect(await prepare(fxs, ';', 1)).toBeNull();
    await fxs.close();
  });

  it('refuses in a Polyglot query, and on a type used as its own alias', async () => {
    const pgq = await server.open(`${shopcore}/resources/queries/warranty-by-code.pgq`);
    await expect(prepare(pgq, 'code} =')).rejects.toThrow('Only a table alias can be renamed here');
    await pgq.close();
    const fxs = await server.open('/tmp/untitled-type.fxs', { text: 'SELECT {Product.code} FROM {Product}' });
    await expect(prepare(fxs, 'Product.code')).rejects.toThrow(/is the type Product itself, not an alias/);
    await fxs.close();
  });
});

describe('rename of an alias in a Java string', () => {
  const java = [
    'package com.example.shop.core.warranty.impl;',
    '',
    'class WarrantyQueries',
    '{',
    '	static final String BY_PRODUCT = "SELECT {w." + WarrantyModel.PK + "} FROM {" + WarrantyModel._TYPECODE + " AS w JOIN Product AS p ON {w.product} = {p.pk}} "',
    '			+ "WHERE {p.code} = ?code AND {w.years} > 1";',
    '	static final String WHOLE = "SELECT {p.pk} FROM {Product AS p}";',
    '	static final String FROM = " FROM {Product AS p}";',
    '	String byConstant = "SELECT {p.pk}" + FROM;',
    '	static final String BASE = "SELECT {b.pk} FROM {Product AS b} ";',
    '	String more = BASE + "WHERE {b.code} = ?c";',
    '	String unknown(String code) { return "SELECT {p.pk} FROM {Product AS p} WHERE " + condition(code) + " AND {p.code} IS NOT NULL"; }',
    '	String notQuery = "plain";',
    '}',
    '',
  ].join('\n');
  let document: TestDocument;
  beforeAll(async () => {
    document = await server.open(daoFile, { text: java });
  });
  afterAll(() => document.close());

  it('renames a query in one literal', async () => {
    const line = document.text.split('\n')[6]!;
    expect(await prepare(document, 'p.pk} FROM {Product AS p}";')).toEqual({ range: { start: { line: 6, character: line.indexOf('{p.') + 1 }, end: { line: 6, character: line.indexOf('{p.') + 2 } }, placeholder: 'p' });
    const after = (await renamedText(document, 'p.pk} FROM {Product AS p}";', 'prod')).split('\n');
    expect(after[6]).toBe('	static final String WHOLE = "SELECT {prod.pk} FROM {Product AS prod}";');
    expect(after.filter((l, i) => l !== document.text.split('\n')[i])).toHaveLength(1);
  });

  it('renames a query over several literals joined around Model constants, in each literal', async () => {
    const [first, second] = (await renamedText(document, 'w JOIN', 'warranty', 0)).split('\n').slice(4, 6);
    expect(first).toBe('	static final String BY_PRODUCT = "SELECT {warranty." + WarrantyModel.PK + "} FROM {" + WarrantyModel._TYPECODE + " AS warranty JOIN Product AS p ON {warranty.product} = {p.pk}} "');
    expect(second).toBe('			+ "WHERE {p.code} = ?code AND {warranty.years} > 1";');
    expect(await rename(document, 'p.code}', 'prod', 0)).toHaveLength(3);
  });

  it('refuses a query with an unknown part, an alias in a constant, or a piece of a query, with the reason', async () => {
    await expect(prepare(document, 'p.pk} FROM {Product AS p} WHERE')).rejects.toThrow("Part of this query isn't known (`condition(code)`): a use of \"p\" may be in it, so rename it by hand");
    await expect(rename(document, 'p.pk}" + FROM', 'q')).rejects.toThrow('"p" is written in the value of FROM, which other queries may use: rename it by hand');
    await expect(rename(document, 'b.code', 'q')).rejects.toThrow('"b" is written in the value of BASE, which other queries may use: rename it by hand');
    // The constant on its own is a piece of a query: joined into another string.
    await expect(prepare(document, 'b.pk')).rejects.toThrow(/piece of a query built elsewhere/);
  });

  it('leaves everything outside query strings to the Java extension', async () => {
    expect(await prepare(document, 'WarrantyQueries')).toBeNull();
    expect(await prepare(document, 'plain')).toBeNull();
    expect(await rename(document, 'notQuery', 'other')).toBeNull();
  });
});

describe('rename of an alias in a Groovy string', () => {
  it('renames a triple-quoted query over several lines', async () => {
    const text = ["def query = '''", '    SELECT {w.pk} FROM {Warranty AS w}', '    WHERE {w.years} < ?years', "'''", ''].join('\n');
    const groovy = await server.open(`${shopcore}/resources/scripts/rename.groovy`, { text });
    expect(await renamedText(groovy, 'w.years', 'warranty')).toBe(["def query = '''", '    SELECT {warranty.pk} FROM {Warranty AS warranty}', '    WHERE {warranty.years} < ?years', "'''", ''].join('\n'));
    await groovy.close();
  });

  it('refuses the fixture script, whose query has a ${…} part', async () => {
    const groovy = await server.open(`${shopcore}/resources/scripts/warrantyCleanup.groovy`);
    await expect(prepare(groovy, 'w.years')).rejects.toThrow("Part of this query isn't known (`prefix`): a use of \"w\" may be in it, so rename it by hand");
    expect(await prepare(groovy, 'def limit')).toBeNull();
    await groovy.close();
  });
});
