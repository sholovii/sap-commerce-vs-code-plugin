import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { aliasRenameAt, aliasRenameEdits, applyEdits, javaAliasRenameEdits, queryShape } from './aliasRename';
import { findGroovyQueries } from './groovyQueries';
import { findJavaQueries, modelConstantResolver, queryOffsetOf } from './javaQueries';
import { parseFlexibleSearch } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const resolve = modelConstantResolver(buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!)));

/** The query after renaming at the `nth` occurrence of `needle` (one character in), or the refusal. */
function renamed(text: string, needle: string, newName: string, nth = 0): string {
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  const doc = parseFlexibleSearch(text);
  const at = aliasRenameAt(doc, offset + 1);
  if (!at) return 'outside';
  if ('refused' in at) return `refused: ${at.refused}`;
  const result = aliasRenameEdits(doc, at.target, newName);
  if ('refused' in result) return `refused: ${result.refused}`;
  return applyEdits(text, result.edits);
}

describe('aliasRenameAt and aliasRenameEdits', () => {
  it('renames the declaration and every use, from either', () => {
    const query = 'SELECT {w:code}, {w:name[en]}, {p:code} FROM {Warranty AS w JOIN Product AS p ON {w:product} = {p:pk}} ORDER BY {w.code}';
    const expected = 'SELECT {x:code}, {x:name[en]}, {p:code} FROM {Warranty AS x JOIN Product AS p ON {x:product} = {p:pk}} ORDER BY {x.code}';
    expect(renamed(query, 'w JOIN', 'x')).toBe(expected);
    expect(renamed(query, 'w:name', 'x')).toBe(expected);
    // Aliases are case-insensitive: every spelling is renamed.
    expect(renamed('SELECT {P.code} FROM {Product p}', 'p}', 'prod')).toBe('SELECT {prod.code} FROM {Product prod}');
  });

  it('gives the range and name of the alias at the cursor', () => {
    const doc = parseFlexibleSearch('SELECT {p.code} FROM {Product AS p}');
    const at = aliasRenameAt(doc, 8);
    expect(at && 'target' in at ? { at: at.target.at, name: at.target.name, spans: at.target.spans.length } : at).toEqual({ at: { start: 8, end: 9 }, name: 'p', spans: 2 });
  });

  it('keeps to the scopes: an inner alias of the same name is another alias, an outer one used inside is renamed', () => {
    const query =
      'SELECT {p.pk} FROM {Product AS p} WHERE {p.code} IN ({{ SELECT {p.code} FROM {Product AS p} WHERE {p.pk} <> ?x }}) ' +
      'AND EXISTS ({{ SELECT {w.pk} FROM {Warranty AS w} WHERE {w.product} = {p.pk} AND {w.code} IN ({{ SELECT {v.code} FROM {Warranty AS v} WHERE {v.product} = {p.pk} }}) }})';
    // The outer p: its uses at the top, in the EXISTS subquery and in the one inside that.
    expect(renamed(query, 'p.pk} FROM', 'prod')).toBe(
      'SELECT {prod.pk} FROM {Product AS prod} WHERE {prod.code} IN ({{ SELECT {p.code} FROM {Product AS p} WHERE {p.pk} <> ?x }}) ' +
        'AND EXISTS ({{ SELECT {w.pk} FROM {Warranty AS w} WHERE {w.product} = {prod.pk} AND {w.code} IN ({{ SELECT {v.code} FROM {Warranty AS v} WHERE {v.product} = {prod.pk} }}) }})',
    );
    // The inner p: only its own query.
    expect(renamed(query, 'p.code} FROM', 'pi')).toBe(
      'SELECT {p.pk} FROM {Product AS p} WHERE {p.code} IN ({{ SELECT {pi.code} FROM {Product AS pi} WHERE {pi.pk} <> ?x }}) ' +
        'AND EXISTS ({{ SELECT {w.pk} FROM {Warranty AS w} WHERE {w.product} = {p.pk} AND {w.code} IN ({{ SELECT {v.code} FROM {Warranty AS v} WHERE {v.product} = {p.pk} }}) }})',
    );
  });

  it('renames in one branch of a UNION, and in a join with a subquery in its ON', () => {
    const union = 'SELECT x.PK FROM ({{ SELECT {p.pk} AS PK FROM {Product AS p} }} UNION ALL {{ SELECT {p.pk} AS PK FROM {Warranty AS p} }}) x';
    expect(renamed(union, 'p.pk', 'w', 1)).toBe('SELECT x.PK FROM ({{ SELECT {p.pk} AS PK FROM {Product AS p} }} UNION ALL {{ SELECT {w.pk} AS PK FROM {Warranty AS w} }}) x');
    const join = 'SELECT {w.pk} FROM {Warranty AS w LEFT JOIN Product AS p ON {w.product} = {p.pk} AND {p.pk} IN ({{ SELECT {s.pk} FROM {ShopProduct AS s} WHERE {s.code} = {p.code} }})}';
    expect(renamed(join, ' p ON', 'prod').replace(/\s+/g, ' ')).toBe(
      'SELECT {w.pk} FROM {Warranty AS w LEFT JOIN Product AS prod ON {w.product} = {prod.pk} AND {prod.pk} IN ({{ SELECT {s.pk} FROM {ShopProduct AS s} WHERE {s.code} = {prod.code} }})}',
    );
  });

  it('keeps a rename inside its query of a file with several', () => {
    const file = 'SELECT {p.pk} FROM {Product AS p};\nSELECT {p.code} FROM {Product AS p}';
    expect(renamed(file, 'p.code', 'q')).toBe('SELECT {p.pk} FROM {Product AS p};\nSELECT {q.code} FROM {Product AS q}');
    // Between the queries: nothing to rename.
    expect(aliasRenameAt(parseFlexibleSearch(file), file.indexOf(';') + 1)).toBeUndefined();
  });

  it('refuses everything else in a query, with the reason', () => {
    const query = 'SELECT {p.code}, {Warranty.code}, {x.code} FROM {Product AS p JOIN Warranty ON {Warranty.product} = {p.pk}} WHERE {p.code} = ?code';
    expect(renamed(query, 'code}, {W', 'a')).toBe('refused: Only a table alias can be renamed here');
    expect(renamed(query, 'Product AS', 'a')).toBe('refused: Only a table alias can be renamed here');
    expect(renamed(query, '?code', 'a')).toBe('refused: Only a table alias can be renamed here');
    expect(renamed(query, 'Warranty.code', 'a')).toMatch(/^refused: "Warranty" is the type Warranty itself, not an alias/);
    expect(renamed(query, 'x.code', 'a')).toBe('refused: No type in FROM has the alias "x"');
    expect(renamed('{item.pk} IN ({{ SELECT {w.pk} FROM {Warranty AS w} }})', 'item', 'i')).toMatch(/piece of a query without FROM/);
    expect(renamed('SELECT {p.pk} FROM {Product AS p JOIN Warranty AS p ON {p.product} = {p.pk}}', 'p.pk', 'q')).toMatch(/declared 2 times/);
    expect(renamed('GET {Product AS p} WHERE {p.code} = ?c', 'p.code', 'q')).toBe('refused: Polyglot Query has no aliases');
  });

  it('checks the new name: a name, not a keyword, nothing that changes what a column means', () => {
    const query = 'SELECT {p.pk} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk} JOIN Unit ON {Unit.pk} = {p.unit}}';
    expect(renamed(query, 'p.pk', '1p')).toMatch(/letters, digits and _/);
    expect(renamed(query, 'p.pk', 'a-b')).toMatch(/letters, digits and _/);
    expect(renamed(query, 'p.pk', 'Order')).toBe('refused: "Order" is a keyword');
    expect(renamed(query, 'p.pk', 'W')).toBe('refused: "W" would clash with the alias "w" of Warranty in the same query');
    expect(renamed(query, 'p.pk', 'unit')).toBe('refused: "unit" would clash with the type Unit without an alias in the same query');
    // A case change of the same alias is no clash.
    expect(renamed(query, 'p.pk', 'P')).toContain('{Product AS P');
    // An inner alias of the new name where the outer one is used; the outer one where an inner is declared.
    const nested = 'SELECT {p.pk} FROM {Product AS p} WHERE EXISTS ({{ SELECT {w.pk} FROM {Warranty AS w} WHERE {w.product} = {p.pk} }})';
    expect(renamed(nested, 'p.pk', 'w')).toBe('refused: "w" would clash with the alias "w" of Warranty: a use of "p" inside its query would mean it instead');
    expect(renamed(nested, 'w.pk', 'p')).toBe('refused: "p" would clash with the alias "p" of Product: its uses inside the query of "w" would mean the renamed alias instead');
    // An inner query may take the name of an outer alias nothing in it uses (it shadows it), as real queries do.
    const shadowing = 'SELECT {p.pk} FROM {Product AS p} WHERE {p.pk} NOT IN ({{ SELECT {x.pk} FROM {Product AS x} }})';
    expect(renamed(shadowing, 'x.pk', 'p')).toBe('SELECT {p.pk} FROM {Product AS p} WHERE {p.pk} NOT IN ({{ SELECT {p.pk} FROM {Product AS p} }})');
    // A sibling query's alias of the new name is fine.
    const siblings = 'SELECT {p.pk} FROM {Product AS p} WHERE {p.pk} IN ({{ SELECT {w.product} FROM {Warranty AS w} }}) OR {p.pk} IN ({{ SELECT {q.pk} FROM {Product AS q} }})';
    expect(renamed(siblings, 'w.product', 'q')).toContain('SELECT {q.product} FROM {Warranty AS q}');
  });

  it('gives a parse of the same shape after a rename and back', () => {
    const query = 'SELECT {w:code}, {p:code} FROM {Warranty AS w JOIN Product AS p ON {w:product} = {p:pk}}';
    const there = renamed(query, 'w JOIN', 'warranty');
    expect(queryShape(parseFlexibleSearch(there))).toBe(queryShape(parseFlexibleSearch(query)));
    expect(renamed(there, 'warranty JOIN', 'w')).toBe(query);
  });
});

describe('javaAliasRenameEdits', () => {
  const java = (body: string) => `class Dao {\n${body}\n}\n`;
  function renamedIn(text: string, needle: string, newName: string, find = findJavaQueries): string {
    const offset = text.indexOf(needle) + 1;
    const query = find(text, resolve).find((q) => offset >= q.javaSpan.start && offset <= q.javaSpan.end);
    const queryOffset = query && queryOffsetOf(query, offset);
    if (!query || queryOffset === undefined) return 'no query';
    const result = javaAliasRenameEdits(query, text, queryOffset, newName);
    if (!result) return 'outside';
    return 'refused' in result ? `refused: ${result.refused}` : applyEdits(text, result.edits);
  }

  it('edits each literal of a query joined from several, around Model constants and escapes', () => {
    const text = java(
      [
        '  private static final String QUERY = "SELECT {p." + ProductModel.CODE + "}, \\"x\\" FROM {" + ProductModel._TYPECODE + " AS p} "',
        '      + "WHERE {p.code} = ?code";',
      ].join('\n'),
    );
    expect(renamedIn(text, 'p} "', 'product')).toBe(
      java(
        [
          '  private static final String QUERY = "SELECT {product." + ProductModel.CODE + "}, \\"x\\" FROM {" + ProductModel._TYPECODE + " AS product} "',
          '      + "WHERE {product.code} = ?code";',
        ].join('\n'),
      ),
    );
  });

  it('edits a text block', () => {
    const text = java(['  String q = """', '      SELECT {p.pk}', '      FROM {Product AS p}', '      """;'].join('\n'));
    expect(renamedIn(text, 'p.pk', 'q')).toBe(java(['  String q = """', '      SELECT {q.pk}', '      FROM {Product AS q}', '      """;'].join('\n')));
  });

  it('refuses a query with an unknown part, a piece of a query, an alias in a constant, split or escaped', () => {
    const unknown = java('  String q = "SELECT {p.pk} FROM {Product AS p} WHERE " + condition() + " AND {p.code} = ?c";');
    expect(renamedIn(unknown, 'p.pk', 'q')).toBe('refused: Part of this query isn\'t known (`condition()`): a use of "p" may be in it, so rename it by hand');
    const appended = java('  void f() { StringBuilder b = new StringBuilder("SELECT {p.pk} FROM {Product AS p}");\n  b.append(" WHERE {p.code} = ?c"); }');
    expect(renamedIn(appended, 'p.pk', 'q')).toMatch(/^refused: This string is a piece of a query built elsewhere/);
    const constant = java('  private static final String FROM = " FROM {Product AS p}";\n  String q = "SELECT {p.pk}" + FROM;');
    expect(renamedIn(constant, 'p.pk', 'q')).toBe('refused: "p" is written in the value of FROM, which other queries may use: rename it by hand');
    const split = java('  String q = "SELECT {pr" + "od.pk} FROM {Product AS prod}";');
    expect(renamedIn(split, ' prod}', 'p')).toBe('refused: "prod" is split between two strings: rename it by hand');
    const escaped = java('  String q = "SELECT {\\u0070.pk} FROM {Product AS p}";');
    expect(renamedIn(escaped, ' p}', 'q')).toBe('refused: "p" is written with an escape: rename it by hand');
  });

  it('renames in a Groovy string, and refuses one with an interpolation', () => {
    const groovy = "def q = '''\n  SELECT {p.pk}\n  FROM {Product AS p}\n'''\n";
    expect(renamedIn(groovy, 'p.pk', 'prod', findGroovyQueries)).toBe("def q = '''\n  SELECT {prod.pk}\n  FROM {Product AS prod}\n'''\n");
    const constant = 'def q = "SELECT {p.pk} FROM {${ProductModel._TYPECODE} AS p}"\n';
    expect(renamedIn(constant, 'p.pk', 'prod', findGroovyQueries)).toBe('def q = "SELECT {prod.pk} FROM {${ProductModel._TYPECODE} AS prod}"\n');
    const interpolated = 'def q = "SELECT {p.pk} FROM {Product AS p} WHERE {p.code} = \'${code}\'"\n';
    expect(renamedIn(interpolated, 'p.pk', 'prod', findGroovyQueries)).toBe('refused: Part of this query isn\'t known (`code`): a use of "p" may be in it, so rename it by hand');
  });
});
