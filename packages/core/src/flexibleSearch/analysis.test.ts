import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { aliasUsages, fxsCompletionAt, fxsTargetAt, validateFlexibleSearch, type FxsValidationContext } from './analysis';
import { parseFlexibleSearch } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const context: FxsValidationContext = { types, platformInstalled: true, languages: new Set(['en', 'de']) };

function problems(text: string, ctx = context): string[] {
  const doc = parseFlexibleSearch(text);
  return validateFlexibleSearch(doc, ctx).map((p) => `${p.severity} ${p.code} ${text.slice(p.span.start, p.span.end)}`);
}

describe('validateFlexibleSearch', () => {
  it('accepts a valid query with joins, inherited attributes, relations and subqueries', () => {
    expect(
      problems(
        'SELECT {w.code}, {w.name[de]}, {p.pk} FROM {Warranty AS w JOIN Product AS p ON {w.product} = {p.pk}} ' +
          'WHERE {p.pk} IN ({{ SELECT {source} FROM {Product2WarrantyRelation} WHERE {target} = {w.pk} }}) AND {creationtime} > ?since',
      ),
    ).toEqual([]);
  });

  it('reports unknown types, aliases and attributes', () => {
    expect(problems('SELECT {x.code}, {p.colour}, {p.code} FROM {Product AS p JOIN Warrantee AS w ON {w.code} = {p.code}}')).toEqual([
      'error unknown-type Warrantee',
      'error unknown-alias x',
      'error unknown-attribute colour',
    ]);
  });

  it('resolves an attribute without alias against any type of the query', () => {
    expect(problems('SELECT {years} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk}}')).toEqual([]);
    expect(problems('SELECT {colour} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk}}')).toEqual([
      'error unknown-attribute colour',
    ]);
  });

  it('checks languages and localized attributes', () => {
    expect(problems('SELECT {name[fr]}, {code[en]} FROM {Product}')).toEqual(['warning unknown-language fr', 'warning not-localized en']);
    expect(problems('SELECT {name[fr]} FROM {Product}', { ...context, languages: undefined })).toEqual([]);
  });

  it('gives hints for type case and mixed separators, not for attribute case', () => {
    expect(problems('SELECT {p.CODE}, {p:name}, {p.PK} FROM {product AS p}')).toEqual(['hint type-case product', 'hint mixed-separators :']);
  });

  it('accepts [ANY], and leaves the aliases of query pieces without FROM alone', () => {
    expect(problems('SELECT {name[ANY]} FROM {Product}')).toEqual([]);
    expect(problems('{item.pk} IN ({{ SELECT {w.product} FROM {Warranty AS w} WHERE {w.code} = {item.code} }})')).toEqual([]);
  });

  it('reports duplicate aliases, and aliases in Polyglot Query', () => {
    expect(problems('SELECT {p.pk} FROM {Product AS p JOIN Warranty AS p ON {p.product} = {p.pk}}')).toContain('warning duplicate-alias p');
    expect(problems('GET {Product} WHERE {p.code} = ?c AND {name[en]} = ?n')).toEqual(['error polyglot-alias p']);
  });

  it('checks what Polyglot Query supports', () => {
    expect(problems("GET {Product} WHERE {code} = 'P-1' AND {name[en]} LIKE ?n ORDER BY {code} DESC")).toEqual([
      'warning polyglot-unsupported \'P-1\'',
      'warning polyglot-unsupported LIKE',
    ]);
    expect(problems('GET {Product} WHERE ({code} = ?c OR {code} IS NOT NULL) ORDER BY {code} ASC, {name[en]}')).toEqual([]);
    expect(problems('SELECT {pk} FROM {Product}', { ...context, fileLanguage: 'polyglot' })).toEqual(['error wrong-language SELECT']);
  });

  it("doesn't report types without the platform, nor attributes of types it can't see whole", () => {
    expect(problems('SELECT {pk} FROM {Nothing}', { ...context, platformInstalled: false })).toEqual([]);
    expect(problems('SELECT {anything} FROM {Product2WarrantyRelation}')).toEqual([]);
  });
});

describe('fxsTargetAt and alias usages', () => {
  const text = 'SELECT {w.code} FROM {Warranty AS w} WHERE {w.pk} IN ({{ SELECT {w.pk} FROM {Product AS p} WHERE {p.code} = ?code }}) OR ?code IS NULL';
  const doc = parseFlexibleSearch(text);
  const at = (needle: string, nth = 0) => {
    let offset = -1;
    for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
    return fxsTargetAt(doc, types, offset + 1);
  };

  it('finds types, aliases, attributes and parameters', () => {
    expect(at('Warranty')).toMatchObject({ kind: 'type', ref: { code: 'Warranty' } });
    expect(at('w.code')).toMatchObject({ kind: 'alias', ref: { code: 'Warranty' } });
    expect(at('code}')).toMatchObject({ kind: 'attribute', resolved: { attribute: { declaredOn: 'Warranty' } } });
    expect(at('?code')).toMatchObject({ kind: 'param', name: 'code' });
  });

  it('lists where an alias is used, subqueries included', () => {
    const target = fxsTargetAt(doc, types, text.indexOf('AS w') + 3);
    expect(target?.kind).toBe('alias');
    const ref = target?.kind === 'alias' ? target.ref : undefined;
    expect(aliasUsages(ref!).map((s) => text.slice(s.start, s.end))).toEqual(['w', 'w', 'w']);
  });
});

describe('fxsCompletionAt', () => {
  const complete = (marked: string) => {
    const offset = marked.indexOf('|');
    const text = marked.replace('|', '');
    const c = fxsCompletionAt(parseFlexibleSearch(text), types, offset);
    if (!c) return '-';
    const span = `"${text.slice(c.span.start, c.span.end)}"`;
    if (c.kind === 'columnStart') return `columnStart aliases=${c.aliases.map((a) => a.alias!.name).join(',')} types=${c.types.map((t) => t.code).join(',')} ${span}`;
    if (c.kind === 'attribute') return `attribute of ${c.type?.code ?? '?'} ${span}`;
    return `${c.kind} ${span}`;
  };

  it('completes types in FROM', () => {
    expect(complete('SELECT {pk} FROM {Pro|')).toBe('type "Pro"');
    expect(complete('SELECT {pk} FROM {Product AS p JOIN |')).toBe('type ""');
    expect(complete('SELECT {pk} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk}, |}')).toBe('type ""');
  });

  it('completes aliases and attributes in columns', () => {
    expect(complete('SELECT {|} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk}}')).toBe('columnStart aliases=p,w types= ""');
    expect(complete('SELECT {co|} FROM {Product}')).toBe('columnStart aliases= types=Product "co"');
    expect(complete('SELECT {w.|} FROM {Product AS p JOIN Warranty AS w ON {w.product} = {p.pk}}')).toBe('attribute of Warranty ""');
    expect(complete('SELECT {w:ye|} FROM {Warranty AS w}')).toBe('attribute of Warranty "ye"');
    expect(complete('SELECT {pk} FROM {Product AS p} WHERE {p.pk} IN ({{ SELECT {e.pk} FROM {Warranty AS e} WHERE {e.product} = {p.|} }})')).toBe(
      'attribute of Product ""',
    );
    expect(complete('GET {Product} WHERE {|}')).toBe('columnStart aliases= types=Product ""');
  });

  it('completes languages and keywords, nothing in strings', () => {
    expect(complete('SELECT {p.name[|]} FROM {Product AS p}')).toBe('language ""');
    expect(complete('SELECT {pk} FROM {Product} WH|')).toBe('keyword "WH"');
    expect(complete("SELECT {pk} FROM {Product} WHERE {code} = 'a|b'")).toBe('-');
  });
});
