// What the braces of a FlexibleSearch or Polyglot query mean in the type system, what's wrong
// with them, what the cursor is on, and what can be completed there.
import type { ProblemData } from '../checks';
import { isFullyKnown, isLocalized } from '../impex/analysis';
import type { Span } from '../impex/parser';
import type { InheritedAttribute, TypeIndex, TypeInfo } from '../typeSystem/typeIndex';
import { onLiteral, onUnknown, type JavaQuery } from './javaQueries';
import { valueProblems } from './literals';
import { allQueries, type FxsColumn, type FxsDocument, type FxsName, type FxsQuery, type FxsToken, type FxsTypeRef } from './parser';

/** Attributes every relation has, whether or not the `Link` type is indexed. */
const RELATION_ATTRIBUTES = ['source', 'target', 'qualifier', 'language', 'sequenceNumber', 'reverseSequenceNumber'];

export interface ResolvedColumn {
  column: FxsColumn;
  /** The FROM entry the column belongs to. */
  typeRef?: FxsTypeRef;
  type?: TypeInfo;
  attribute?: InheritedAttribute;
  /** A relation's own column (source, target, …) when `Link` isn't indexed. */
  relationColumn?: boolean;
}

const lower = (s: string) => s.toLowerCase();

/** The FROM entries a query sees: its own, then those of the queries around it. */
export function visibleTypes(query: FxsQuery): FxsTypeRef[] {
  const result: FxsTypeRef[] = [];
  for (let q: FxsQuery | undefined = query; q; q = q.parent) result.push(...q.types);
  return result;
}

/** The FROM entry an alias names: by alias, or by type code for an entry without one. */
export function findAlias(query: FxsQuery, name: string): FxsTypeRef | undefined {
  const key = lower(name);
  for (let q: FxsQuery | undefined = query; q; q = q.parent) {
    const found = q.types.find((t) => t.alias && lower(t.alias.name) === key) ?? q.types.find((t) => !t.alias && lower(t.code) === key);
    if (found) return found;
  }
  return undefined;
}

export function resolveFxsColumn(types: TypeIndex, column: FxsColumn): ResolvedColumn {
  const attributeName = column.attribute?.name;
  const lookup = (ref: FxsTypeRef): ResolvedColumn => {
    const type = types.get(ref.code);
    const attribute = type && attributeName ? types.findAttribute(type.code, attributeName) : undefined;
    const relationColumn = Boolean(type?.creator?.relation && attributeName && RELATION_ATTRIBUTES.some((a) => lower(a) === lower(attributeName)));
    return { column, typeRef: ref, ...(type ? { type } : {}), ...(attribute ? { attribute } : {}), ...(relationColumn ? { relationColumn } : {}) };
  };
  if (column.alias) {
    const ref = findAlias(column.query, column.alias.name);
    return ref ? lookup(ref) : { column };
  }
  // No alias: the attribute of whichever type of this query has it, the first type otherwise.
  const candidates = column.query.types.length ? column.query.types : visibleTypes(column.query);
  const resolved = candidates.map(lookup);
  return resolved.find((r) => r.attribute || r.relationColumn) ?? resolved[0] ?? { column };
}

// --- Validation ------------------------------------------------------------------------

export type FxsProblemCode =
  | 'syntax'
  | 'unknown-type'
  | 'type-case'
  | 'unknown-alias'
  | 'duplicate-alias'
  | 'unknown-attribute'
  | 'not-localized'
  | 'unknown-language'
  | 'mixed-separators'
  | 'polyglot-alias'
  | 'polyglot-unsupported'
  | 'wrong-language'
  | 'literal-value'
  | 'joined-value';

export interface FxsProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: FxsProblemCode;
  message: string;
  span: Span;
  /** For the quick fix: the type of an unknown attribute, when the query names one. */
  data?: ProblemData;
}

export interface FxsValidationContext {
  types: TypeIndex;
  /** Without the platform, platform types are unknown; don't report them as errors. */
  platformInstalled: boolean;
  /** Language ISO codes; undefined skips the language check. */
  languages?: ReadonlySet<string>;
  /** The file's language: a .pgq file holds Polyglot queries only. Any by default. */
  fileLanguage?: 'flexibleSearch' | 'polyglot';
  /**
   * Parts of the query aren't known (a query built in Java from variables): skip what they
   * may explain, syntax errors, unknown aliases and attributes without an alias.
   */
  incomplete?: boolean;
  /**
   * A query in a Java or Groovy string: also report values where a `?parameter` could stand
   * (`literal-value` in Java only, `joined-value` in both). Java when not given.
   */
  host?: 'java' | 'groovy';
}

/** What Polyglot Query understands besides braces and parameters. */
// SAP's own code uses IN (?values) and LIMIT n.
const POLYGLOT_WORDS = new Set(['get', 'where', 'and', 'or', 'not', 'is', 'null', 'order', 'by', 'asc', 'desc', 'in', 'limit']);
const POLYGLOT_PUNCTUATION = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '(', ')', ',']);

export function validateFlexibleSearch(doc: FxsDocument, context: FxsValidationContext): FxsProblem[] {
  const { types } = context;
  const problems: FxsProblem[] = context.incomplete ? [] : doc.errors.map((e) => ({ severity: 'error', code: 'syntax', message: e.message, span: e.span }));
  const unknownSeverity = context.platformInstalled ? 'error' : 'info';
  const separators: { char: string; span: Span }[] = [];

  if (context.fileLanguage === 'polyglot') {
    for (const query of doc.queries) {
      if (query.kind !== 'polyglot') problems.push({ severity: 'error', code: 'wrong-language', message: 'A Polyglot query starts with GET', span: firstWord(doc, query) });
    }
  }
  for (const query of doc.queries) if (query.kind === 'polyglot') checkPolyglot(problems, doc, query);

  for (const query of allQueries(doc)) {
    const seen = new Map<string, FxsName>();
    for (const ref of query.types) {
      const type = types.get(ref.code);
      if (!type || (!type.creator && !type.declarations.length)) {
        // Without the platform most types are unknown, so only report them with it.
        if (context.platformInstalled) problems.push({ severity: 'error', code: 'unknown-type', message: `Unknown type "${ref.code}"`, span: ref.span });
      } else if (type.code !== ref.code) {
        problems.push({ severity: 'hint', code: 'type-case', message: `Type is declared as "${type.code}"`, span: ref.span });
      }
      if (ref.alias) {
        const key = lower(ref.alias.name);
        if (seen.has(key)) problems.push({ severity: 'warning', code: 'duplicate-alias', message: `Alias "${ref.alias.name}" is used twice in this query`, span: ref.alias.span });
        seen.set(key, ref.alias);
      }
    }
    for (const column of query.columns) {
      if (column.separator) separators.push(column.separator);
      if (query.kind === 'polyglot' && column.alias) {
        problems.push({ severity: 'error', code: 'polyglot-alias', message: "Polyglot Query has no aliases: write {attribute}", span: column.alias.span });
        continue;
      }
      checkColumn(problems, resolveFxsColumn(types, column), context, unknownSeverity);
    }
  }

  // . and : both work; a query that mixes them reads badly.
  const dots = separators.filter((s) => s.char === '.').length;
  if (dots && dots < separators.length) {
    const majority = dots * 2 >= separators.length ? '.' : ':';
    for (const s of separators) {
      if (s.char !== majority) problems.push({ severity: 'hint', code: 'mixed-separators', message: `The rest of the query writes "${majority}" here`, span: s.span });
    }
  }
  return problems;
}

function firstWord(doc: FxsDocument, query: FxsQuery): Span {
  const token = doc.tokens.find((t) => t.start >= query.span.start && t.kind !== 'comment');
  return token ? { start: token.start, end: token.end } : query.span;
}

/** Polyglot Query is GET {Type}, conditions on attributes and parameters, and ORDER BY. */
function checkPolyglot(problems: FxsProblem[], doc: FxsDocument, query: FxsQuery): void {
  const unsupported = (span: Span, what: string) =>
    problems.push({ severity: 'warning', code: 'polyglot-unsupported', message: `Polyglot Query doesn't support ${what}`, span });
  if (query.types.length > 1) unsupported(query.types[1]!.span, 'more than one type');
  for (const sub of query.subqueries) unsupported(sub.span, 'subqueries');
  const inBraces: Span[] = [...query.blocks, ...query.columns.map((c) => c.span), ...query.subqueries.map((q) => q.span)];
  for (const token of doc.tokens) {
    if (token.start < query.span.start || token.end > query.span.end || token.kind === 'comment' || token.kind === 'open' || token.kind === 'close') continue;
    if (inBraces.some((b) => token.start >= b.start && token.end <= b.end)) continue;
    if (token.kind === 'param') continue;
    if (token.kind === 'word' && POLYGLOT_WORDS.has(lower(token.text))) continue;
    if (token.kind === 'punct' && POLYGLOT_PUNCTUATION.has(token.text)) continue;
    const previous = doc.tokens[doc.tokens.indexOf(token) - 1];
    if (token.kind === 'number' && previous?.kind === 'word' && lower(previous.text) === 'limit') continue;
    unsupported(token, token.kind === 'string' || token.kind === 'number' ? 'literal values; use a parameter' : `"${token.text}"`);
  }
}

function checkColumn(problems: FxsProblem[], resolved: ResolvedColumn, context: FxsValidationContext, unknownSeverity: FxsProblem['severity']): void {
  const { column } = resolved;
  // A statement without FROM is a piece of a query (a search restriction, or a WHERE
  // appended in code): its aliases are defined elsewhere.
  let root = column.query;
  while (root.parent) root = root.parent;
  if (!root.types.length) return;
  if (column.alias && !resolved.typeRef) {
    if (context.incomplete) return;
    problems.push({ severity: 'error', code: 'unknown-alias', message: `No type in FROM has the alias "${column.alias.name}"`, span: column.alias.span });
    return;
  }
  const attribute = column.attribute;
  if (!attribute || !resolved.type) return;
  if (!resolved.attribute && !resolved.relationColumn) {
    if (context.incomplete && !column.alias) return;
    // Without an alias, every type of the query must be known to be sure.
    const candidates = column.alias ? [resolved.type] : column.query.types.map((t) => context.types.get(t.code));
    if (candidates.every((t) => t && isFullyKnown(context.types, t))) {
      const on = column.alias ? resolved.type.code : candidates.map((t) => t!.code).join(' or ');
      // Of several types, none is the one to suggest from.
      const owner = column.alias ? resolved.type.code : candidates.length === 1 ? candidates[0]!.code : undefined;
      problems.push({ severity: unknownSeverity, code: 'unknown-attribute', message: `"${attribute.name}" isn't an attribute of ${on} or its supertypes`, span: attribute.span, ...(owner ? { data: { owner } } : {}) });
    }
    return;
  }
  // Attribute names are case-insensitive, and {PK} is as common as {pk}: no case hint here.
  if (resolved.attribute) {
    const declared = resolved.attribute.attribute.qualifier;
    if (column.language && !isLocalized(context.types, resolved.attribute)) {
      problems.push({ severity: 'warning', code: 'not-localized', message: `${resolved.attribute.declaredOn}.${declared} isn't localized`, span: column.language.span });
    }
  }
  // [ANY] matches any language.
  if (column.language && context.languages && lower(column.language.name) !== 'any' && !context.languages.has(lower(column.language.name))) {
    problems.push({ severity: 'warning', code: 'unknown-language', message: `"${column.language.name}" isn't one of the languages (${[...context.languages].join(', ')})`, span: column.language.span });
  }
}

// --- Cursor targets --------------------------------------------------------------------

export type FxsTarget =
  | { kind: 'type'; ref: FxsTypeRef; span: Span }
  | { kind: 'alias'; ref: FxsTypeRef; span: Span }
  | { kind: 'attribute'; resolved: ResolvedColumn; span: Span }
  | { kind: 'param'; name: string; span: Span };

const inside = (span: Span, offset: number) => offset >= span.start && offset <= span.end;

export function fxsTargetAt(doc: FxsDocument, types: TypeIndex, offset: number): FxsTarget | undefined {
  for (const query of allQueries(doc)) {
    for (const ref of query.types) {
      if (inside(ref.span, offset)) return { kind: 'type', ref, span: ref.span };
      if (ref.alias && inside(ref.alias.span, offset)) return { kind: 'alias', ref, span: ref.alias.span };
    }
    for (const column of query.columns) {
      if (column.alias && inside(column.alias.span, offset)) {
        const ref = findAlias(query, column.alias.name);
        if (ref) return { kind: 'alias', ref, span: column.alias.span };
      }
      if (column.attribute && inside(column.attribute.span, offset)) return { kind: 'attribute', resolved: resolveFxsColumn(types, column), span: column.attribute.span };
    }
    const param = query.params.find((p) => inside(p.span, offset));
    if (param) return { kind: 'param', name: param.name, span: param.span };
  }
  return undefined;
}

/** Where an alias is defined and used: its FROM entry, and the columns naming it in its query and subqueries. */
export function aliasUsages(ref: FxsTypeRef): Span[] {
  const name = lower(ref.alias?.name ?? ref.code);
  const spans: Span[] = [];
  const walk = (q: FxsQuery) => {
    for (const c of q.columns) if (c.alias && lower(c.alias.name) === name && findAlias(q, c.alias.name) === ref) spans.push(c.alias.span);
    q.subqueries.forEach(walk);
  };
  walk(ref.query);
  return spans;
}

export function paramUsages(doc: FxsDocument, name: string): Span[] {
  return allQueries(doc).flatMap((q) => q.params.filter((p) => p.name === name).map((p) => p.span));
}

// --- Completion ------------------------------------------------------------------------

export type FxsCompletion =
  | { kind: 'type'; span: Span }
  /** Right after `{` of a column: the aliases in scope, and the attributes of the types without one. */
  | { kind: 'columnStart'; aliases: FxsTypeRef[]; types: TypeInfo[]; span: Span }
  | { kind: 'attribute'; type?: TypeInfo; span: Span }
  | { kind: 'language'; span: Span }
  | { kind: 'keyword'; polyglot: boolean; span: Span };

export function fxsCompletionAt(doc: FxsDocument, types: TypeIndex, offset: number): FxsCompletion | undefined {
  const tokens = doc.tokens.filter((t) => t.kind !== 'comment' && t.start < offset);
  const last = tokens.at(-1);
  if (doc.tokens.some((t) => (t.kind === 'string' || t.kind === 'comment' || t.kind === 'quoted') && t.start < offset && offset < t.end)) return undefined;
  // The partial word being typed, if the cursor is at its end.
  const partial = last && last.kind === 'word' && last.end === offset ? last : undefined;
  const span = partial ? { start: partial.start, end: offset } : { start: offset, end: offset };
  const before = partial ? tokens.slice(0, -1) : tokens;

  // The innermost brace open at the cursor.
  const stack: { token: FxsToken; index: number }[] = [];
  for (let i = 0; i < before.length; i++) {
    const t = before[i]!;
    if (t.kind === 'open') {
      stack.push({ token: t, index: i });
      if (t.role === 'subquery') i++;
    } else if (t.kind === 'close') {
      stack.pop();
      if (t.role === 'subquery') i++;
    }
  }
  const open = stack.at(-1);
  const query = queryAt(doc, before.at(-1)?.start ?? offset);

  if (open?.token.role === 'column') {
    const inner = before.slice(open.index + 1);
    const bracket = inner.findIndex((t) => t.kind === 'punct' && t.text === '[');
    if (bracket >= 0 && !inner.slice(bracket).some((t) => t.text === ']')) return { kind: 'language', span };
    if (inner.length === 2 && inner[0]!.kind === 'word' && inner[1]!.kind === 'punct' && (inner[1]!.text === '.' || inner[1]!.text === ':')) {
      const ref = query && findAlias(query, inner[0]!.text);
      const type = ref && types.get(ref.code);
      return { kind: 'attribute', ...(type ? { type } : {}), span };
    }
    if (inner.length === 0 && query) {
      const visible = visibleTypes(query);
      const own = query.types.length ? query.types : visible;
      return {
        kind: 'columnStart',
        aliases: query.kind === 'polyglot' ? [] : visible.filter((t) => t.alias),
        types: own.filter((t) => !t.alias || query.kind === 'polyglot').flatMap((t) => types.get(t.code) ?? []),
        span,
      };
    }
    return undefined;
  }
  if (open?.token.role === 'block') {
    const previous = before.at(-1);
    if (previous === open.token || (previous?.kind === 'word' && lower(previous.text) === 'join') || (previous?.kind === 'punct' && previous.text === ',')) return { kind: 'type', span };
    return undefined;
  }
  if (!last || partial || /\s/.test(doc.text[offset - 1] ?? ' ')) return { kind: 'keyword', polyglot: query?.kind === 'polyglot' || /^\s*get\b/i.test(doc.text), span };
  return undefined;
}

/** The innermost query whose text holds `offset`. */
function queryAt(doc: FxsDocument, offset: number): FxsQuery | undefined {
  let found: FxsQuery | undefined;
  for (const q of allQueries(doc)) if (offset >= q.span.start && offset <= q.span.end) found = q;
  return found ?? doc.queries.at(-1);
}

export const FXS_KEYWORD_COMPLETIONS = [
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'IS NULL', 'IS NOT NULL', 'LIKE', 'BETWEEN', 'EXISTS', 'AS', 'JOIN',
  'LEFT JOIN', 'ON', 'GROUP BY', 'HAVING', 'ORDER BY', 'ASC', 'DESC', 'UNION', 'UNION ALL', 'COUNT', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
];
export const POLYGLOT_KEYWORD_COMPLETIONS = ['GET', 'WHERE', 'AND', 'OR', 'IS NULL', 'IS NOT NULL', 'ORDER BY', 'ASC', 'DESC'];

/**
 * Problems of a query found in Java: only those on its literal text (a constant's own problems
 * are reported where it's declared), and none on the parts that aren't known.
 */
export function validateJavaQuery(query: JavaQuery, context: FxsValidationContext): FxsProblem[] {
  const problems = validateFlexibleSearch(query.doc, { ...context, incomplete: query.incomplete || context.incomplete === true }).filter(
    (p) => onLiteral(query, p.span) && !onUnknown(query, p.span),
  );
  // A joined value lies on the unknown part, so these come after the filter.
  return [...problems, ...valueProblems(query, context.host ?? 'java')];
}
