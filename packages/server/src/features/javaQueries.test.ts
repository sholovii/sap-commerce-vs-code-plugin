import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, LineIndex } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { Workspace } from '../workspace';
import { JavaQueryCache, javaQueryCompletions, javaQueryDefinition, javaQueryDiagnostics, javaQueryHover, javaQueryReferences } from './javaQueries';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const [project] = new Workspace(findLayoutsInFolder(shop), undefined, 'test', () => undefined).projects;
project!.load();
const cache = new JavaQueryCache();
const uri = 'file:///Dao.java';
const where = (l: { uri: string; range: { start: { line: number; character: number } } }) =>
  `${l.uri === uri ? 'Dao.java' : path.relative(hybris, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}:${l.range.start.character + 1}`;
/** The text a location in `text` covers, and its line. */
const textAt = (text: string) => (l: { range: { start: { line: number; character: number }; end: { line: number; character: number } } }) => {
  const lines = new LineIndex(text);
  return `${l.range.start.line + 1}:${text.slice(lines.offsetAt(l.range.start), lines.offsetAt(l.range.end))}`;
};

const dao = [
  'class Dao {',
  '  static final String Q = "SELECT {w.code} FROM {" + WarrantyModel._TYPECODE + " AS w} "',
  '      + "WHERE {w." + WarrantyModel.YEARS + "} > ?min AND {w.colour} IS NULL";',
  '}',
].join('\n');

/** The Java text with the cursor inside the `nth` occurrence of `needle`. */
function at(text: string, needle: string, partial = false, nth = 0) {
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  return { project: project!, uri, text, offset: offset + 1, queries: cache.queries(`${uri}#${partial}`, text, project!.types, partial) };
}

describe('Queries in Java strings', () => {
  it('reports problems at the Java text, and none in the fixture DAO', () => {
    const fixture = readFileSync(path.join(hybris, 'bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java'), 'utf8');
    expect(javaQueryDiagnostics(project!, cache.queries('file:///fixture.java', fixture, project!.types), fixture)).toEqual([]);
    const [diagnostic, ...rest] = javaQueryDiagnostics(project!, cache.queries(uri, dao, project!.types), dao);
    expect(rest).toEqual([]);
    expect(diagnostic).toMatchObject({ code: 'unknown-attribute' });
    expect(textAt(dao)(diagnostic!)).toBe('3:colour');
  });

  it('goes from attributes to items.xml and from aliases to their definition in the string', () => {
    expect(javaQueryDefinition(at(dao, 'code}'))?.map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:35:28']);
    expect(javaQueryDefinition(at(dao, 'w.code'))?.map(textAt(dao))).toEqual(['2:w']);
    expect(javaQueryDefinition(at(dao, 'class'))).toBeUndefined();
  });

  it('finds the uses of an alias across the joined strings', () => {
    expect(javaQueryReferences(at(dao, 'w.code'), true)?.map(textAt(dao))).toEqual(['2:w', '2:w', '3:w', '3:w']);
  });

  it('shows the hover of the attribute', () => {
    const contents = javaQueryHover(at(dao, 'code}'))?.contents;
    expect(typeof contents === 'object' && 'value' in contents ? contents.value : '').toMatch(/^\*\*Warranty\.code\*\*/);
  });

  it('completes attributes in a query being written', () => {
    const text = 'class Dao {\n  String q = "SELECT {w.} FROM {Warranty AS w}";\n}';
    const here = at(text, 'w.}', true);
    const cursor = { start: { line: 1, character: 24 }, end: { line: 1, character: 24 } };
    const items = javaQueryCompletions({ ...here, offset: here.offset + 1 }, cursor) ?? [];
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['code', 'years', 'product']));
    expect(items[0]!.textEdit).toMatchObject({ range: cursor });
  });
});
