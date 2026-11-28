import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { validateJavaQuery } from './analysis';
import { findGroovyQueries, groovyFilesIn, tokenizeGroovy } from './groovyQueries';
import { javaSpanOf, modelConstantResolver, queryOffsetOf } from './javaQueries';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const resolve = (expression: string) => (expression === 'ProductModel._TYPECODE' ? 'Product' : expression === 'ProductModel.CODE' ? 'code' : undefined);
const context = { types, platformInstalled: true };
const texts = (groovy: string) => findGroovyQueries(groovy, resolve).map((q) => q.text);
/** The Groovy text a query span was written as. */
const written = (groovy: string, query: ReturnType<typeof findGroovyQueries>[number], span: { start: number; end: number }) => {
  const at = javaSpanOf(query, span);
  return groovy.slice(at.start, at.end);
};

describe('Groovy strings', () => {
  it('reads the four quoted kinds, each with its escapes', () => {
    const groovy = [
      "def a = 'SELECT {pk} FROM {Product} WHERE {code} = \\'x\\''",
      'def b = "SELECT {pk} FROM {Product} WHERE {code} = \\"y\\" AND {name} <> \'\\$z\'"',
      "def c = '''SELECT {pk}",
      "  FROM {Product} WHERE {code} = 'it''s'''",
      'def d = """SELECT {pk} \\',
      '  FROM {Product}\\tWHERE {code} = \\u0027u\\u0027"""',
    ].join('\n');
    expect(texts(groovy)).toEqual([
      "SELECT {pk} FROM {Product} WHERE {code} = 'x'",
      'SELECT {pk} FROM {Product} WHERE {code} = "y" AND {name} <> \'$z\'',
      "SELECT {pk}\n  FROM {Product} WHERE {code} = 'it''s",
      // \ at the line's end joins the lines.
      "SELECT {pk}   FROM {Product}\tWHERE {code} = 'u'",
    ]);
  });

  it('makes interpolations unknown parts, and resolves an interpolated constant', () => {
    const groovy = [
      'def q1 = "SELECT {pk} FROM {Product} WHERE {code} = \'$code\' AND {name} = \'${product.name.trim()}\'"',
      'def q2 = "SELECT {pk} FROM {${ProductModel._TYPECODE}} WHERE {$ProductModel.CODE} = ?c"',
      'def q3 = "SELECT {pk} FROM {Product} WHERE {code} IN (${codes.collect { "\'${it}\'" }.join(\',\')})"',
      "def q4 = 'SELECT {pk} FROM {Product} WHERE {code} = \"$notInterpolated\"'",
    ].join('\n');
    const queries = findGroovyQueries(groovy, resolve);
    expect(queries.map((q) => `${q.text} | ${q.incomplete}`)).toEqual([
      "SELECT {pk} FROM {Product} WHERE {code} = '__unknown1' AND {name} = '__unknown2' | true",
      'SELECT {pk} FROM {Product} WHERE {code} = ?c | false',
      'SELECT {pk} FROM {Product} WHERE {code} IN (__unknown1) | true',
      'SELECT {pk} FROM {Product} WHERE {code} = "$notInterpolated" | false',
    ]);
    expect(queries[0]!.segments.filter((s) => s.kind === 'unknown').map((s) => s.expression)).toEqual(['code', 'product.name.trim()']);
    expect(queries[1]!.segments.map((s) => s.kind)).toEqual(['literal', 'constant', 'literal', 'constant', 'literal']);
    expect(queries[2]!.segments.find((s) => s.kind === 'unknown')!.expression).toBe(`codes.collect{"'\${it}'"}.join(',')`);
    // The interpolated values are joined into the text: hints, on the interpolation.
    expect(queries.flatMap((q) => validateJavaQuery(q, { ...context, host: 'groovy' }).map((p) => `${p.code} ${written(groovy, q, p.span)}`))).toEqual([
      'joined-value $code',
      'joined-value ${product.name.trim()}',
      `joined-value \${codes.collect { "'\${it}'" }.join(',')}`,
    ]);
  });

  it('reads slashy and dollar-slashy strings, and tells a slashy string from a division', () => {
    const groovy = [
      "def a = /SELECT {pk} FROM {Product} WHERE {code} LIKE 'a\\/b'/",
      "def b = $/SELECT {pk} FROM {Product} WHERE {code} = '$$x$/y'/$",
      // A division, not a slashy string that would swallow the query.
      "def c = total / 2; def d = \"SELECT {pk} FROM {Product} WHERE {code} = '/'\"",
    ].join('\n');
    expect(texts(groovy)).toEqual(["SELECT {pk} FROM {Product} WHERE {code} LIKE 'a/b'", "SELECT {pk} FROM {Product} WHERE {code} = '$x/y'", "SELECT {pk} FROM {Product} WHERE {code} = '/'"]);
  });

  it('skips comments and the #! line, also with quotes in them', () => {
    const groovy = [
      '#!/usr/bin/env groovy "SELECT {pk} FROM {Nope}"',
      '// "SELECT {pk} FROM {Nope}"',
      '/* "SELECT {pk} FROM {Nope}" \' */',
      'def q = "SELECT {pk} FROM {Product}" // it\'s here',
    ].join('\n');
    expect(texts(groovy)).toEqual(['SELECT {pk} FROM {Product}']);
  });

  it('joins strings with + over lines, appends of a StringBuilder, and strips margins', () => {
    const groovy = [
      'def q = "SELECT {p.pk} FROM {" + ProductModel._TYPECODE + " AS p} " +',
      '    "WHERE {p.code} = ?code"',
      'def sb = new StringBuilder("SELECT {pk} FROM {Product}")',
      'sb.append(" WHERE {code} = ?c")',
      '  .append(" AND {name} IS NULL")',
      "def m = '''SELECT {pk}",
      "          |FROM {Product}",
      "          |WHERE {code} = ?c'''.stripMargin()",
      'def t = """',
      '    SELECT {pk} FROM {Product}',
      '""".stripIndent().trim()',
    ].join('\n');
    const queries = findGroovyQueries(groovy, resolve);
    expect(queries.map((q) => `${q.text} | ${q.incomplete}`)).toEqual([
      'SELECT {p.pk} FROM {Product AS p} WHERE {p.code} = ?code | false',
      // Two statements (a line break ends the first): they may be conditional, as in Java.
      'SELECT {pk} FROM {Product} WHERE {code} = ?c AND {name} IS NULL | true',
      'SELECT {pk}\nFROM {Product}\nWHERE {code} = ?c | false',
      '\n    SELECT {pk} FROM {Product}\n | false',
    ]);
  });

  it('ends statements at line breaks only where Groovy does', () => {
    const tokens = tokenizeGroovy('def a = foo(1,\n  2)\ndef b = x\n  .y()\ndef c = [\n 1 ]\n');
    expect(tokens.filter((t) => t.text === ';').length).toBe(3);
  });
});

describe('Groovy query mapping', () => {
  // A triple-quoted string over lines, with escapes and an interpolation before the attribute.
  const groovy = ['def run() {', '  def q = """SELECT {p.pk} FROM {Product AS p}', "      WHERE {p.code} = \\'${code}\\' \\", '      AND {p.colour} IS NULL"""', '}'].join('\n');
  const [query] = findGroovyQueries(groovy, resolve);

  it('maps problems to the characters that have them', () => {
    const problems = validateJavaQuery(query!, context);
    expect(problems.map((p) => `${p.code} ${written(groovy, query!, p.span)}`)).toEqual(['unknown-attribute colour', 'joined-value ${code}']);
  });

  it('maps Groovy offsets to query offsets and back, on every line', () => {
    for (const needle of ['pk}', 'code}', 'colour', 'NULL']) {
      const offset = groovy.indexOf(needle) + 1;
      const inQuery = queryOffsetOf(query!, offset)!;
      expect(query!.text.slice(inQuery - 1, inQuery - 1 + needle.length)).toBe(needle);
      expect(written(groovy, query!, { start: inQuery - 1, end: inQuery - 1 + needle.length })).toBe(needle);
    }
    // Inside the interpolation: not query text.
    expect(queryOffsetOf(query!, groovy.indexOf('{code}') + 2)).toBeUndefined();
  });
});

describe('The fixture script', () => {
  it('has two queries, the constant resolved and the interpolation unknown, and the hint on the joined value only', () => {
    const groovy = readFileSync(path.join(shop, 'hybris/bin/custom/shop/shopcore/resources/scripts/warrantyCleanup.groovy'), 'utf8');
    const queries = findGroovyQueries(groovy, modelConstantResolver(types));
    expect(queries.map((q) => `${q.text.replace(/\s+/g, ' ').trim()} | ${q.incomplete}`)).toEqual([
      'SELECT {pk} FROM {Warranty} WHERE {years} < ?years | false',
      "SELECT {w.pk}, {w.code} FROM {Warranty AS w JOIN Product AS p ON {w.product} = {p.pk}} WHERE {w.years} < ?years AND {p.code} LIKE '__unknown1%' ORDER BY {w.code} | true",
    ]);
    expect(queries.flatMap((q) => validateJavaQuery(q, { ...context, host: 'groovy' }).map((p) => `${p.code} ${written(groovy, q, p.span)}`))).toEqual(['joined-value ${prefix}']);
  });
});

describe('groovyFilesIn', () => {
  it('finds the scripts of the fixture extension', () => {
    const files = groovyFilesIn(path.join(shop, 'hybris/bin/custom/shop/shopcore')).map((f) => path.basename(f));
    expect(files).toEqual(['warrantyCleanup.groovy']);
  });
});
