import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { validateJavaQuery } from './analysis';
import { findJavaQueries, javaSpanOf, modelConstantResolver, queryOffsetOf } from './javaQueries';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const resolve = modelConstantResolver(types);
const context = { types, platformInstalled: true };

/** Java source around `body`, so offsets in tests stay readable. */
const java = (body: string) => `class Dao {\n${body}\n}\n`;

describe('findJavaQueries', () => {
  it('rebuilds the fixture query from Model constants', () => {
    const file = path.join(shop, 'hybris/bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');
    const [query, ...rest] = findJavaQueries(readFileSync(file, 'utf8'), resolve);
    expect(rest).toEqual([]);
    expect(query!.text).toBe('SELECT {pk} FROM {Warranty} WHERE {product} = ?product');
    expect(query!.incomplete).toBe(false);
    expect(query!.segments.map((s) => s.kind)).toEqual(['literal', 'constant', 'literal', 'constant', 'literal', 'literal', 'constant', 'literal']);
    expect(validateJavaQuery(query!, context)).toEqual([]);
  });

  it('reads escapes, text blocks, constants of the file and TC constants', () => {
    const text = java(
      [
        '  private static final String BASE = "SELECT {p.pk} FROM {" + GeneratedCoreConstants.TC.PRODUCT + " AS p} ";',
        '  String q1 = BASE + "WHERE {p.code} = \\"x\\" AND {p:name[en]} IS NULL";',
        '  String q2 = """',
        '      SELECT {pk}',
        '      FROM {Warranty}',
        '      """;',
      ].join('\n'),
    );
    const queries = findJavaQueries(text, resolve);
    expect(queries.map((q) => q.text)).toEqual([
      'SELECT {p.pk} FROM {Product AS p} ',
      'SELECT {p.pk} FROM {Product AS p} WHERE {p.code} = "x" AND {p:name[en]} IS NULL',
      // Text blocks keep their indentation: whitespace doesn't matter to a query.
      '      SELECT {pk}\n      FROM {Warranty}\n      ',
    ]);
    expect(queries[1]!.segments.map((s) => s.kind)).toEqual(['constant', 'literal']);
  });

  it('marks queries with variables as incomplete and skips templates', () => {
    const text = java(
      [
        '  String q1 = "SELECT {pk} FROM {" + typeCode + "} WHERE {code} = ?c";',
        '  String q2 = String.format("SELECT {pk} FROM {%s}", type);',
        '  String q3 = "SELECT {" + getField() + "} FROM {Product}";',
      ].join('\n'),
    );
    const queries = findJavaQueries(text, resolve);
    expect(queries.map((q) => `${q.text} ${q.incomplete}`)).toEqual(['SELECT {pk} FROM {__unknown1} WHERE {code} = ?c true', 'SELECT {__unknown1} FROM {Product} true']);
    expect(queries.flatMap((q) => validateJavaQuery(q, context))).toEqual([]);
  });

  it('only finds strings that look like queries, unless asked for queries being written', () => {
    const text = java('  String a = "select a value from the list {x}";\n  String b = "SELECT {p.";');
    expect(findJavaQueries(text, resolve).map((q) => q.text)).toEqual(['select a value from the list {x}']);
    expect(findJavaQueries(text, resolve, { partial: true }).map((q) => q.text)).toEqual(['select a value from the list {x}', 'SELECT {p.']);
  });
});

describe('findJavaQueries on builders and building blocks', () => {
  it('joins the appends of a StringBuilder into one query', () => {
    const text = java(
      [
        '  void find() {',
        '    final StringBuilder builder = new StringBuilder("SELECT {" + ProductModel.PK + "} ");',
        '    builder.append("FROM {").append(ProductModel._TYPECODE).append(" AS p} ");',
        '    if (x) builder.append("WHERE {p.colour} = ?c");',
        '    String other = new StringBuilder("SELECT {pk} FROM {Warranty}").append(" WHERE {code} = ?c").toString();',
        '  }',
      ].join('\n'),
    );
    const queries = findJavaQueries(text, resolve);
    expect(queries.map((q) => `${q.text} | ${q.incomplete}`)).toEqual([
      'SELECT {pk} FROM {Product AS p} WHERE {p.colour} = ?c | true',
      'SELECT {pk} FROM {Warranty} WHERE {code} = ?c | false',
    ]);
    // Incomplete, but an aliased attribute that doesn't exist is still wrong.
    expect(validateJavaQuery(queries[0]!, context).map((p) => p.code)).toEqual(['unknown-attribute']);
  });

  it('treats a constant used to build other queries as a piece of one', () => {
    const text = java(
      [
        '  private static final String SELECT_FROM = "SELECT {pk} FROM {";',
        '  private static final String BY_CODE = SELECT_FROM + Item.PK + "Product} WHERE {code} = ?c";',
      ].join('\n'),
    );
    const queries = findJavaQueries(text, resolve);
    expect(queries.map((q) => `${q.text} | ${q.incomplete}`)).toEqual(['SELECT {pk} FROM { | true', 'SELECT {pk} FROM {pkProduct} WHERE {code} = ?c | false']);
    expect(validateJavaQuery(queries[0]!, context)).toEqual([]);
  });

  it('treats strings built with += as pieces, and constants joined only with names', () => {
    const text = java(
      [
        '  private static final String SELECT = "SELECT {p.pk} FROM {Product as p ";',
        '  private static final String CLOSE = "}";',
        '  String q = SELECT + CLOSE;',
        '  void find() {',
        '    String query = "SELECT {pk} FROM {Product AS p} WHERE {p.code} = ?c";',
        '    query += " AND EXISTS ({{ SELECT 1 FROM {Warranty AS w} WHERE {w.product} = {p.pk}";',
        '    query += " }})";',
        '  }',
      ].join('\n'),
    );
    const queries = findJavaQueries(text, resolve);
    expect(queries.map((q) => q.incomplete)).toEqual([true, true, true]);
    expect(queries.flatMap((q) => validateJavaQuery(q, context))).toEqual([]);
  });

  it('resolves Jalo constants and skips regular expressions', () => {
    const text = java('  String a = "SELECT {" + Item.PK + "} FROM {" + Product.CODE + "}";\n  String b = "SELECT\\\\s+FROM\\\\s+{x}";');
    expect(findJavaQueries(text, resolve).map((q) => q.text)).toEqual(['SELECT {pk} FROM {code}']);
  });
});

describe('Java query mapping', () => {
  const text = java('  String q = "SELECT {p.colour} FROM {" + ProductModel._TYPECODE + " AS p} WHERE {p." + ProductModel.CODE + "} = \\"a\\"";');
  const [query] = findJavaQueries(text, resolve);

  it('reports problems at the Java text that has them', () => {
    const problems = validateJavaQuery(query!, context);
    expect(problems.map((p) => `${p.code} ${text.slice(javaSpanOf(query!, p.span).start, javaSpanOf(query!, p.span).end)}`)).toEqual(['unknown-attribute colour']);
  });

  it('maps Java offsets in literals to query offsets and back', () => {
    const javaOffset = text.indexOf('colour') + 2;
    const queryOffset = queryOffsetOf(query!, javaOffset)!;
    expect(query!.text.slice(queryOffset - 2, queryOffset + 4)).toBe('colour');
    // Before the closing quote of a literal: the end of that literal's text.
    const beforeQuote = text.indexOf('{p." +') + 3;
    expect(query!.text.slice(0, queryOffsetOf(query!, beforeQuote))).toMatch(/WHERE \{p\.$/);
    // On a constant: not in a literal.
    expect(queryOffsetOf(query!, text.indexOf('ProductModel.CODE') + 3)).toBeUndefined();
    // An escaped quote maps to both its characters.
    const quoteSpan = javaSpanOf(query!, { start: query!.text.indexOf('"a"'), end: query!.text.indexOf('"a"') + 3 });
    expect(text.slice(quoteSpan.start, quoteSpan.end)).toBe('\\"a\\"');
  });
});
