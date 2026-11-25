import { describe, expect, it } from 'vitest';
import { formatFlexibleSearch } from './format';
import { parseFlexibleSearch, type FxsToken } from './parser';

const format = (text: string) => formatFlexibleSearch(parseFlexibleSearch(text));
/** Tokens without positions, keywords in one case: what formatting must keep. */
const meaning = (text: string) => parseFlexibleSearch(text).tokens.map((t: FxsToken) => (t.role === 'keyword' ? t.text.toLowerCase() : t.text));

describe('formatFlexibleSearch', () => {
  it('puts clauses on lines, AND and OR indented, joins under the first type', () => {
    const text =
      "select {w:code}, {w:name[en]} from {Warranty as w join Product as p on {w:product} = {p:pk} left join Unit as u on {p.unit}={u.pk}} where {w:type} = ?type and ({w.years} between 1 and 3 or {w.code} like 'a%') order by {w:code} desc";
    expect(format(text)).toBe(
      [
        'SELECT {w:code}, {w:name[en]}',
        'FROM {Warranty AS w',
        '      JOIN Product AS p ON {w:product} = {p:pk}',
        '      LEFT JOIN Unit AS u ON {p.unit} = {u.pk}}',
        'WHERE {w:type} = ?type',
        "  AND ({w.years} BETWEEN 1 AND 3 OR {w.code} LIKE 'a%')",
        'ORDER BY {w:code} DESC',
      ].join('\n'),
    );
  });

  it('keeps short subqueries inline and gives long ones their own lines', () => {
    expect(format('SELECT {pk} FROM {Product} WHERE {pk} IN ({{SELECT {product} FROM {Entry}}})')).toBe(
      ['SELECT {pk}', 'FROM {Product}', 'WHERE {pk} IN ({{ SELECT {product} FROM {Entry} }})'].join('\n'),
    );
    const long = 'SELECT {pk} FROM {Product AS p} WHERE EXISTS ({{ SELECT {e.pk} FROM {OrderEntry AS e} WHERE {e.product} = {p.pk} AND {e.quantity} > -1 }}) AND {p.code} = ?c';
    expect(format(long)).toBe(
      [
        'SELECT {pk}',
        'FROM {Product AS p}',
        'WHERE EXISTS ({{',
        '    SELECT {e.pk}',
        '    FROM {OrderEntry AS e}',
        '    WHERE {e.product} = {p.pk}',
        '      AND {e.quantity} > -1',
        '  }})',
        '  AND {p.code} = ?c',
      ].join('\n'),
    );
  });

  it('keeps comments, strings, functions and Polyglot Query', () => {
    expect(format("-- find them\nselect count(*), lower( {p.code} ) from {Product! as p} where {p.code} = 'It''s  there' /* x */ ;\nget {Product} where {code} = ?c order by {code}\n")).toBe(
      [
        '-- find them',
        'SELECT count(*), lower({p.code})',
        'FROM {Product! AS p}',
        "WHERE {p.code} = 'It''s  there' /* x */;",
        '',
        'GET {Product}',
        'WHERE {code} = ?c',
        'ORDER BY {code}',
        '',
      ].join('\n'),
    );
  });

  it('leaves text with syntax errors alone', () => {
    const broken = "select {pk} from {A} where {code} = 'x";
    expect(format(broken)).toBe(broken);
  });

  it('changes only whitespace and keyword case, and is stable', () => {
    const samples = [
      'SELECT x.pk FROM ({{ SELECT {pk} FROM {A} }} UNION ALL {{ SELECT {pk} FROM {B} WHERE {code} IN (?codes) }}) x',
      'SELECT {p.pk} FROM {Product AS p JOIN CatalogVersion AS cv ON {p.catalogVersion} = {cv.pk}} WHERE {cv.version} = ?v -- trailing\nORDER BY {p.code}',
      "SELECT {pk} FROM {A} WHERE {a} = -1 AND {b} - 1 > 0 AND {c} IS NOT NULL GROUP BY {pk} HAVING COUNT(*) > 1",
    ];
    for (const text of samples) {
      const once = format(text);
      expect(meaning(once)).toEqual(meaning(text));
      expect(format(once)).toBe(once);
    }
  });
});
