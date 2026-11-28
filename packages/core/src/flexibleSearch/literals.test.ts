import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { validateJavaQuery } from './analysis';
import { findGroovyQueries } from './groovyQueries';
import { findJavaQueries, javaSpanOf, modelConstantResolver, type JavaQuery } from './javaQueries';
import { queryValues, valueProblems } from './literals';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const resolve = modelConstantResolver(types);

/** Java source around `body`. */
const java = (body: string) => `class Dao {\n  private static final String TYPE = "Warranty";\n  ${body}\n}\n`;
const queriesOf = (text: string): JavaQuery[] => findJavaQueries(text, resolve);
/** Each value as `source kind operator written`, written as the Java text has it. */
function values(text: string, find = queriesOf): string[] {
  return find(text).flatMap((q) =>
    queryValues(q).map((v) => {
      const at = javaSpanOf(q, v.span);
      return [v.source, v.literal ?? (v.quoted ? 'quoted' : 'bare'), v.operator, text.slice(at.start, at.end)].join(' ');
    }),
  );
}
function problems(text: string, host: 'java' | 'groovy' = 'java', find = queriesOf): string[] {
  return find(text).flatMap((q) =>
    valueProblems(q, host).map((p) => {
      const at = javaSpanOf(q, p.span);
      return `${p.code} ${text.slice(at.start, at.end)}`;
    }),
  );
}

describe('literals compared with an attribute', () => {
  it('finds strings, numbers and booleans after each operator, and before one', () => {
    const text = java(
      'String q = "SELECT {pk} FROM {Warranty AS w} WHERE {w.code} = \'A\' AND {w.years} >= 2 AND {w.code} <> \'B\' AND {w.active} = true ' +
        "AND {w.code} IN ('C', 'D') AND {w.code} NOT IN ('E') AND {w.years} BETWEEN 1 AND -3 AND 'F' = {w.code} AND LOWER({w.code}) = 'g' " +
        "AND {w.code} LIKE 'H%' AND {w.code} NOT LIKE '%i' AND {w.code} != ''\";",
    );
    expect(values(text)).toEqual([
      "literal string = 'A'",
      'literal number >= 2',
      "literal string <> 'B'",
      'literal boolean = true',
      "literal string in 'C'",
      "literal string in 'D'",
      "literal string not in 'E'",
      'literal number between 1',
      'literal number between 3',
      "literal string = 'F'",
      "literal string = 'g'",
      "literal string like 'H%'",
      "literal string not like '%i'",
      "literal string != ''",
    ]);
    // Reported: strings, not numbers and booleans, not LIKE patterns, not ''.
    expect(problems(text)).toEqual(["literal-value 'A'", "literal-value 'B'", "literal-value 'C'", "literal-value 'D'", "literal-value 'E'", "literal-value 'F'", "literal-value 'g'"]);
  });

  it('leaves parameters, columns, subqueries and IS NULL alone, and looks into subqueries', () => {
    const text = java(
      'String q = "SELECT {pk} FROM {Warranty AS w JOIN Product AS p ON {w.product} = {p.pk}} WHERE {w.code} = ?code AND {w.years} IS NULL ' +
        "AND {w.code} IN ({{ SELECT {code} FROM {Product} WHERE {code} = 'X' }}) AND {w.code} IN (?codes)\";",
    );
    expect(problems(text)).toEqual(["literal-value 'X'"]);
  });

  it('leaves a Model constant and a constant of the file alone: known, and the same every time', () => {
    const text = java('String q = "SELECT {pk} FROM {Warranty} WHERE {code} = \'" + TYPE + "\' AND {" + WarrantyModel.CODE + "} = ?c";');
    expect(values(text)).toEqual([]);
  });

  it('leaves Polyglot Query to its own check, which reports literals', () => {
    const [query] = queriesOf(java('String q = "GET {Warranty} WHERE {code} = \'A\'";'));
    expect(valueProblems(query!, 'java')).toEqual([]);
    expect(validateJavaQuery(query!, { types, platformInstalled: true }).map((p) => p.code)).toEqual(['polyglot-unsupported']);
  });
});

describe('values joined into the query', () => {
  it('finds a joined part where a value belongs: in quotes, bare, in an IN list, in a LIKE pattern', () => {
    const text = java(
      [
        'String a = "SELECT {pk} FROM {Warranty} WHERE {code} = \'" + code + "\'";',
        'String b = "SELECT {pk} FROM {Warranty} WHERE {years} > " + years + " ORDER BY {code}";',
        'String c = "SELECT {pk} FROM {Warranty} WHERE {code} IN (" + String.join(",", codes) + ")";',
        'String d = "SELECT {pk} FROM {Warranty} WHERE {code} LIKE \'%" + text.trim() + "%\'";',
      ].join('\n  '),
    );
    expect(values(text)).toEqual(['joined quoted = code', 'joined bare > years', 'joined bare in String.join(",", codes)', 'joined quoted like text.trim()']);
    expect(problems(text)).toEqual(['joined-value code', 'joined-value years', 'joined-value String.join(",", codes)', 'joined-value text.trim()']);
  });

  it("isn't a joined part elsewhere: a type, a whole condition, an ORDER BY, an alias", () => {
    const text = java(
      [
        'String a = "SELECT {pk} FROM {" + type + "} WHERE {code} = ?code";',
        'String b = "SELECT {pk} FROM {Warranty} WHERE " + condition;',
        'String c = "SELECT {pk} FROM {Warranty} ORDER BY {code} " + direction;',
        'String d = "SELECT {pk} FROM {Warranty AS w} WHERE {" + alias + ".code} = ?code";',
        'String e = "SELECT {pk} FROM {Warranty} WHERE {code} = ?code AND " + more + " = 1";',
      ].join('\n  '),
    );
    expect(values(text)).toEqual([]);
  });

  it('leaves out a part that looks like a constant of another class, and says nothing of injection for a PK', () => {
    const text = java(
      [
        'String a = "SELECT {pk} FROM {User} WHERE {uid} = \'" + ShopConstants.DEFAULT_CODE + "\' AND {code} = " + OrderStatus.CREATED.getCode();',
        'String b = "SELECT {pk} FROM {Warranty} WHERE {product} = " + product.getPk() + " AND {code} = \'" + code + "\'";',
      ].join('\n  '),
    );
    const [, b] = queriesOf(text);
    expect(problems(text)).toEqual(['joined-value product.getPk()', 'joined-value code']);
    const [pk, code] = valueProblems(b!, 'java');
    expect(pk!.message).not.toMatch(/from outside/);
    expect(code!.message).toMatch(/a value from outside can change the query/);
  });

  it('is reported after the other problems, on the joined part, also in a query that isn\'t known whole', () => {
    const [query] = queriesOf(java('String q = "SELECT {pk} FROM {Warranty} WHERE {colour} = \'A\' AND {code} = \'" + code + "\'";'));
    expect(query!.incomplete).toBe(true);
    // The query isn't known whole, so the unknown attribute without an alias isn't reported; the
    // literal is (here without the settings, which turn it off by default).
    expect(validateJavaQuery(query!, { types, platformInstalled: true }).map((p) => p.code)).toEqual(['literal-value', 'joined-value']);
  });
});

describe('in Groovy strings', () => {
  const groovy = [
    'def q1 = "SELECT {pk} FROM {Warranty} WHERE {code} = \'${code}\' AND {years} > $years AND {code} <> \'A\'"',
    'def q2 = "SELECT {pk} FROM {Warranty} WHERE {code} = \'${SOME_CODE}\'"',
    "def q3 = 'SELECT {pk} FROM {Warranty} WHERE {code} = \"$notInterpolated\"'",
  ].join('\n');
  const find = (text: string) => findGroovyQueries(text, resolve);

  it('finds interpolations where a value belongs, and literals', () => {
    // q3's "$notInterpolated" is a quoted name in the query, not a string.
    expect(values(groovy, find)).toEqual(['joined quoted = ${code}', 'joined bare > $years', "literal string <> 'A'", 'joined quoted = ${SOME_CODE}']);
  });

  it('reports the joined values only: literals in scripts are mostly fixed values of migrations', () => {
    expect(problems(groovy, 'groovy', find)).toEqual(['joined-value ${code}', 'joined-value $years']);
  });
});
