// Values in the text of a query built in Java or Groovy, where a `?parameter` could stand: a
// literal compared with an attribute (`{code} = 'abc'`), and a value joined into the text
// (`"… {code} = '" + code + "'"`, a GString's `${code}`).
//
// What FlexibleSearch does with them (read in the platform's classes of 2211): `QueryParser`
// keeps the translations of queries (FlexibleSearch text to SQL) in a map keyed by the query text
// with the user and a few flags, a FIFO map of `cache.flexiblesearchquery` entries (10,000 in
// advanced.properties). The result cache (`FlexibleSearchCacheKey`) is keyed by the SQL and the
// values. So a value joined into the text makes a new text for every value: it is translated
// again, takes a place in the translation map and pushes others out; with a `?parameter` the text
// stays one. A joined value from outside can also change the query; a parameter can't. A literal
// written in the source doesn't change the text, so it costs nothing in the caches.
import type { Span } from '../impex/parser';
import type { JavaQuery, JavaQuerySegment } from './javaQueries';
import { allQueries, type FxsColumn, type FxsToken } from './parser';

export type QueryValueKind = 'string' | 'number' | 'boolean';

export interface QueryValue {
  /** `literal`: written in the query's own text; `joined`: an unknown part where a value belongs. */
  source: 'literal' | 'joined';
  /** For a literal: what it is. */
  literal?: QueryValueKind;
  /** `=`, `<>`, `in`, `like`, `between`, … in lower case; `not in` and `not like` as two words. */
  operator: string;
  /** The column it is compared with. */
  column: FxsColumn;
  /** In the query text: the literal's token, or the joined part. */
  span: Span;
  /** For a joined value: the unknown part. */
  segment?: JavaQuerySegment;
  /** For a joined value: it is inside quotes in the query (`'" + code + "'`, `'${code}'`). */
  quoted?: boolean;
}

const COMPARISONS = new Set(['=', '<>', '!=', '<', '>', '<=', '>=']);
const BOOLEANS = new Set(['true', 'false']);

/** The values compared with an attribute in a query from Java or Groovy, literal or joined. */
export function queryValues(query: JavaQuery): QueryValue[] {
  const tokens = query.doc.tokens.filter((t) => t.kind !== 'comment');
  const startIndex = new Map(tokens.map((t, k) => [t.start, k]));
  const unknown = query.segments.filter((s) => s.kind === 'unknown');
  const constant = query.segments.filter((s) => s.kind === 'constant');
  const overlaps = (span: Span, segments: JavaQuerySegment[]) => segments.find((s) => span.start < s.querySpan.end && span.end > s.querySpan.start);
  const values: QueryValue[] = [];
  const seen = new Set<number>();

  const take = (token: FxsToken | undefined, operator: string, column: FxsColumn) => {
    if (!token || seen.has(token.start)) return;
    const joined = overlaps(token, unknown);
    if (joined) {
      // `'" + code + "'` is a string token around the part; `= " + pk` a word that is the part.
      if (token.kind !== 'string' && token.kind !== 'word' && token.kind !== 'number') return;
      seen.add(token.start);
      values.push({ source: 'joined', operator, column, span: joined.querySpan, segment: joined, ...(token.kind === 'string' ? { quoted: true } : {}) });
      return;
    }
    // A Model constant or a constant of the same file: known, and the same every time.
    if (overlaps(token, constant)) return;
    const literal: QueryValueKind | undefined =
      token.kind === 'string' ? 'string' : token.kind === 'number' ? 'number' : token.kind === 'word' && BOOLEANS.has(token.text.toLowerCase()) ? 'boolean' : undefined;
    if (!literal || column.query.kind === 'polyglot') return; // Polyglot Query reports literals itself.
    seen.add(token.start);
    values.push({ source: 'literal', literal, operator, column, span: { start: token.start, end: token.end } });
  };

  /** The value at `k`: one token, a negative number, or the elements of an IN list. */
  const valueAt = (at: number, operator: string, column: FxsColumn) => {
    const negative = (j: number) => tokens[j]?.kind === 'punct' && tokens[j]!.text === '-' && tokens[j + 1]?.kind === 'number' && tokens[j + 1]!.start === tokens[j]!.end;
    const k = negative(at) ? at + 1 : at;
    const token = tokens[k];
    if (!token) return;
    if (token.kind === 'punct' && token.text === '(' && (operator === 'in' || operator === 'not in')) {
      // A subquery isn't a list of values.
      if (tokens[k + 1]?.kind === 'open' && tokens[k + 1]!.role === 'subquery') return;
      for (let j = k + 1, expectValue = true; j < tokens.length; j++) {
        const t = tokens[j]!;
        if (t.kind === 'punct' && t.text === ')') break;
        if (t.kind === 'punct' && t.text === ',') expectValue = true;
        else if (expectValue) {
          take(t, operator, column);
          expectValue = false;
        }
      }
      return;
    }
    take(token, operator, column);
    if (operator === 'between' || operator === 'not between') {
      const and = tokens[k + 1];
      if (and?.kind === 'word' && and.text.toLowerCase() === 'and') take(tokens[negative(k + 2) ? k + 3 : k + 2], operator, column);
    }
  };

  /** The operator at `k` and where its value starts. */
  const operatorAt = (k: number): { operator: string; value: number } | undefined => {
    const t = tokens[k];
    if (!t) return undefined;
    if (t.kind === 'punct' && COMPARISONS.has(t.text)) return { operator: t.text, value: k + 1 };
    if (t.kind !== 'word') return undefined;
    const word = t.text.toLowerCase();
    if (word === 'like' || word === 'in' || word === 'between') return { operator: word, value: k + 1 };
    const next = tokens[k + 1];
    const second = next?.kind === 'word' ? next.text.toLowerCase() : '';
    if (word === 'not' && (second === 'like' || second === 'in' || second === 'between')) return { operator: `not ${second}`, value: k + 2 };
    return undefined;
  };

  for (const q of allQueries(query.doc)) {
    for (const column of q.columns) {
      if (!column.closed || !column.attribute) continue;
      const first = startIndex.get(column.span.start);
      const close = tokens.findIndex((t) => t.end === column.span.end && t.kind === 'close');
      if (first === undefined || close < 0) continue;
      // The column on the left, maybe in a function: LOWER({p.code}) = 'abc'.
      let after = close + 1;
      let before = first - 1;
      while (tokens[after]?.text === ')' && tokens[before]?.text === '(' && tokens[before - 1]?.role === 'function') {
        after++;
        before -= 2;
      }
      const forward = operatorAt(after);
      if (forward) valueAt(forward.value, forward.operator, column);
      // The column on the right: 'abc' = {code}.
      const back = tokens[before];
      if (back?.kind === 'punct' && COMPARISONS.has(back.text)) {
        const value = tokens[before - 1];
        const beforeValue = tokens[before - 2];
        // Not when the value is itself the end of something longer ({a} + 1 = {b}).
        if (value && (!beforeValue || beforeValue.kind === 'word' || beforeValue.text === '(' || beforeValue.text === ',')) take(value, back.text, column);
      }
    }
  }
  return values.sort((a, b) => a.span.start - b.span.start);
}

// --- Problems ----------------------------------------------------------------------------

export interface ValueProblem {
  severity: 'hint';
  code: 'literal-value' | 'joined-value';
  message: string;
  span: Span;
}

/** `ShopConstants.DEFAULT_CODE`, `SOME_CODE`, `OrderStatus.CREATED.getCode()`: a constant of another class, the same every time. */
const CONSTANT_LIKE = /^(?:[\w$]+\.)*_?[A-Z][A-Z0-9_]*(?:\.getCode\(\))?$/;
/** `product.getPk()`, `pk`, `item.getPk().getLongValue()`: a PK, which can't change the query. */
const PK_LIKE = /(?:^|\.)(?:getPk\(\)|pk)(?:\.\w+\(\))*$/i;

/**
 * The hints on values where a `?parameter` could stand, after the counts on the reference
 * projects: a joined value in Java and Groovy (not one that looks like another class's
 * constant), and a string literal compared with an attribute in Java only (not in a LIKE
 * pattern, not ''); numbers and booleans are flags and fixed codes, and Groovy scripts are
 * mostly migrations with fixed values.
 */
export function valueProblems(query: JavaQuery, host: 'java' | 'groovy'): ValueProblem[] {
  const problems: ValueProblem[] = [];
  for (const value of queryValues(query)) {
    if (value.source === 'joined') {
      const expression = value.segment!.expression ?? '';
      if (CONSTANT_LIKE.test(expression)) continue;
      const shown = expression.length > 40 ? `${expression.slice(0, 40)}…` : expression;
      const risk = PK_LIKE.test(expression) ? '' : ', and a value from outside can change the query';
      problems.push({
        severity: 'hint',
        code: 'joined-value',
        message: `"${shown}" is joined into the query text: each value makes a new text for FlexibleSearch to translate and keep in its cache of translations${risk}. A ?parameter keeps one text.`,
        span: value.span,
      });
    } else if (host === 'java' && value.literal === 'string' && !value.operator.endsWith('like') && value.span.end - value.span.start > 2) {
      problems.push({
        severity: 'hint',
        code: 'literal-value',
        message: 'A literal compared with an attribute: fine for a fixed value (the query text stays the same); a value the code decides belongs in a ?parameter.',
        span: value.span,
      });
    }
  }
  return problems;
}
