import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { allQueries, parseFlexibleSearch, type FxsColumn, type FxsQuery } from './parser';

const column = (c: FxsColumn) =>
  `{${c.alias ? `${c.alias.name}${c.separator!.char}` : ''}${c.attribute?.name ?? '?'}${c.language ? `[${c.language.name}]` : ''}${c.outer ? ':o' : ''}${c.closed ? '' : ' (open)'}}`;
const types = (q: FxsQuery) => q.types.map((t) => `${t.code}${t.exact ? '!' : ''}${t.alias ? ` AS ${t.alias.name}` : ''}`);

describe('parseFlexibleSearch', () => {
  it('reads the fixture query', () => {
    const text = readFileSync(path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop/shopcore/resources/queries/warranties-by-type.fxs'), 'utf8');
    const doc = parseFlexibleSearch(text);
    expect(doc.errors).toEqual([]);
    const [query] = doc.queries;
    expect(types(query!)).toEqual(['Warranty AS w', 'Product AS p']);
    expect(query!.columns.map(column)).toEqual(['{w:code}', '{w:name[en]}', '{p:code}', '{w:product}', '{p:pk}', '{w:type}', '{w:code}']);
    expect(query!.params.map((p) => p.name)).toEqual(['type']);
  });

  it('tells a column and a block closing together from a subquery end', () => {
    const doc = parseFlexibleSearch(
      'SELECT {p.pk} FROM {Product AS p JOIN CatalogVersion AS cv ON {p.catalogVersion} = {cv.pk}} WHERE {p.pk} IN ({{SELECT {e.product} FROM {Entry AS e} WHERE {e.order} = ?order}})',
    );
    expect(doc.errors).toEqual([]);
    const [outer, sub] = allQueries(doc);
    expect(types(outer!)).toEqual(['Product AS p', 'CatalogVersion AS cv']);
    expect(outer!.columns.map(column)).toEqual(['{p.pk}', '{p.catalogVersion}', '{cv.pk}', '{p.pk}']);
    expect(types(sub!)).toEqual(['Entry AS e']);
    expect(sub!.parent).toBe(outer);
    expect(sub!.params.map((p) => p.name)).toEqual(['order']);
  });

  it('reads languages, outer joins, exact types, comma-separated types and LEFT JOIN', () => {
    const doc = parseFlexibleSearch("SELECT {name[de]:o}, {p:name[zh_TW]} FROM {Product! AS p LEFT JOIN Media AS m ON {p.picture} = {m.pk}, Unit u} WHERE {code} LIKE '%a''b%'");
    expect(doc.errors).toEqual([]);
    expect(types(doc.queries[0]!)).toEqual(['Product! AS p', 'Media AS m', 'Unit AS u']);
    expect(doc.queries[0]!.columns.map(column)).toEqual(['{name[de]:o}', '{p:name[zh_TW]}', '{p.picture}', '{m.pk}', '{code}']);
    expect(parseFlexibleSearch('SELECT {p:description:l} FROM {Product AS p}').queries[0]!.columns[0]).toMatchObject({ suffix: 'l', outer: false });
  });

  it('takes any word after AS for the alias, keywords included', () => {
    const doc = parseFlexibleSearch('SELECT {or.pk} FROM {Order AS or LEFT JOIN OrderStatus AS os ON {or.status} = {os.pk}}');
    expect(types(doc.queries[0]!)).toEqual(['Order AS or', 'OrderStatus AS os']);
  });

  it("doesn't take FROM inside a function for the FROM clause", () => {
    const doc = parseFlexibleSearch('SELECT EXTRACT(YEAR FROM {o.date}) FROM {Order AS o} WHERE TRIM(BOTH FROM {o.code}) = ?c');
    expect(doc.errors).toEqual([]);
    expect(types(doc.queries[0]!)).toEqual(['Order AS o']);
    expect(doc.queries[0]!.columns.map(column)).toEqual(['{o.date}', '{o.code}']);
  });

  it('reads UNION of subqueries in a derived table, and several statements', () => {
    const doc = parseFlexibleSearch('SELECT x.pk FROM ({{ SELECT {pk} FROM {A} }} UNION ALL {{ SELECT {pk} FROM {B} }}) x;\n-- next\nSELECT {pk} FROM {C}');
    expect(doc.errors).toEqual([]);
    expect(doc.queries.length).toBe(2);
    expect(allQueries(doc).map((q) => types(q).join(','))).toEqual(['', 'A', 'B', 'C']);
  });

  it('reads Polyglot Query', () => {
    const doc = parseFlexibleSearch('GET {Product} WHERE {code} = ?code AND ({name[en]} IS NULL OR {catalogVersion} <> ?cv) ORDER BY {code} DESC');
    expect(doc.errors).toEqual([]);
    const query = doc.queries[0]!;
    expect(query.kind).toBe('polyglot');
    expect(types(query)).toEqual(['Product']);
    expect(query.columns.map(column)).toEqual(['{code}', '{name[en]}', '{catalogVersion}', '{code}']);
  });

  it('recovers from unfinished input', () => {
    const doc = parseFlexibleSearch('SELECT {p.} FROM {Product AS p} WHERE {p.code');
    expect(doc.queries[0]!.columns.map(column)).toEqual(['{p.?}', '{p.code (open)}']);
    expect(doc.errors.map((e) => e.message)).toEqual(['Missing attribute', 'Missing "}"']);
    const block = parseFlexibleSearch('SELECT {pk} FROM {');
    expect(block.errors.map((e) => e.message)).toEqual(['Missing "}"']);
    const sub = parseFlexibleSearch('SELECT {pk} FROM {A} WHERE {pk} IN ({{ SELECT {pk} FROM {B}');
    expect(sub.errors.map((e) => e.message)).toEqual(['Missing "}}"']);
  });

  it('reports strings, comments and braces that are never closed', () => {
    expect(parseFlexibleSearch("SELECT {pk} FROM {A} WHERE {code} = 'x").errors.map((e) => e.message)).toEqual(['String is never closed']);
    expect(parseFlexibleSearch('SELECT {pk} /* x').errors.map((e) => e.message)).toEqual(['Comment is never closed']);
    expect(parseFlexibleSearch('SELECT {pk} FROM {A}}').errors.map((e) => e.message)).toEqual(['Unexpected "}"']);
  });

  it('marks token roles for highlighting and formatting', () => {
    const doc = parseFlexibleSearch('select {p.code} from {Product as p} where lower({p.code}) = ?c');
    expect(doc.tokens.filter((t) => t.role).map((t) => `${t.text}:${t.role}`)).toEqual([
      'select:keyword', '{:column', 'p:alias', 'code:attribute', '}:column', 'from:keyword', '{:block', 'Product:type', 'as:keyword', 'p:alias', '}:block',
      'where:keyword', 'lower:function', '{:column', 'p:alias', 'code:attribute', '}:column',
    ]);
  });
});
