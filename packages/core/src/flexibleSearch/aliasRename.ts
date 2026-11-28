// Rename of a FlexibleSearch table alias: its declaration in a FROM block (`{Product AS p}`,
// `{Product p}`, a join's) and the columns that mean it (`{p.code}`, `{p:name[en]}`), in its
// query and the subqueries that see it. An inner query that declares the same name has an alias
// of its own, which stays. The new name is checked: a name, not a keyword, and none that would
// change what a column of the query means (see `aliasNameProblem`).
//
// In a Java or Groovy string, only a query known whole can be renamed, and only where every place
// to edit is written plainly in one literal (see `javaAliasRenameAt`).
import type { Span } from '../impex/parser';
import { aliasUsages, findAlias } from './analysis';
import { javaSpanOf, type JavaQuery } from './javaQueries';
import { allQueries, FXS_KEYWORDS, parseFlexibleSearch, type FxsDocument, type FxsQuery, type FxsTypeRef } from './parser';

export interface AliasRenameTarget {
  /** The FROM entry that declares the alias. */
  ref: FxsTypeRef;
  /** As declared. */
  name: string;
  /** The occurrence at the cursor, as written there. */
  at: Span;
  /** The declaration, then the uses. */
  spans: Span[];
  /** The queries the alias is declared or used in: no other name there may become the new one. */
  scopes: FxsQuery[];
}

export type AliasRenameAt = { target: AliasRenameTarget } | { refused: string };

export interface AliasEdit {
  span: Span;
  newText: string;
}

export type AliasRenameResult = { edits: AliasEdit[] } | { refused: string };

const lower = (s: string) => s.toLowerCase();
const covers = (span: Span, offset: number) => offset >= span.start && offset <= span.end;
const rootOf = (query: FxsQuery) => {
  let root = query;
  while (root.parent) root = root.parent;
  return root;
};

/** A name aliases go by: letters, digits and `_`, not starting with a digit. */
const ALIAS_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * What renaming at `offset` would rename: undefined outside every query of the document, a
 * refusal (with the reason) anywhere in a query but on an alias that can be renamed.
 */
export function aliasRenameAt(doc: FxsDocument, offset: number): AliasRenameAt | undefined {
  const queries = allQueries(doc);
  if (!doc.queries.some((q) => covers(q.span, offset))) return undefined;
  let ref: FxsTypeRef | undefined;
  let at: Span | undefined;
  let written: string | undefined;
  for (const query of queries) {
    const declared = query.types.find((t) => t.alias && covers(t.alias.span, offset));
    if (declared) {
      ref = declared;
      at = declared.alias!.span;
      break;
    }
    const column = query.columns.find((c) => c.alias && covers(c.alias.span, offset));
    if (column) {
      at = column.alias!.span;
      written = column.alias!.name;
      ref = findAlias(query, written);
      if (!ref) {
        return rootOf(query).types.length
          ? { refused: `No type in FROM has the alias "${written}"` }
          : { refused: `This is a piece of a query without FROM: "${written}" is declared elsewhere` };
      }
      break;
    }
  }
  if (!ref || !at) return { refused: 'Only a table alias can be renamed here' };
  if (rootOf(ref.query).kind === 'polyglot') return { refused: 'Polyglot Query has no aliases' };
  if (!ref.alias) return { refused: `"${written ?? ref.code}" is the type ${ref.code} itself, not an alias: only an alias declared with a type ({${ref.code} AS x}) can be renamed` };
  const name = ref.alias.name;
  const twice = ref.query.types.filter((t) => t.alias && lower(t.alias.name) === lower(name));
  if (twice.length > 1) return { refused: `The alias "${name}" is declared ${twice.length} times in this query, so its uses are ambiguous` };
  const uses = aliasUsages(ref);
  const columns = queries.flatMap((q) => q.columns.filter((c) => c.alias && uses.some((u) => u.start === c.alias!.span.start)));
  const scopes = [ref.query, ...new Set(columns.map((c) => c.query))].filter((q, i, all) => all.indexOf(q) === i);
  return { target: { ref, name, at, spans: [ref.alias.span, ...uses], scopes } };
}

/** The name a FROM entry goes by: its alias, or its type code without one. */
const nameOf = (ref: FxsTypeRef) => lower(ref.alias?.name ?? ref.code);
const describe = (ref: FxsTypeRef) => (ref.alias ? `the alias "${ref.alias.name}" of ${ref.code}` : `the type ${ref.code} without an alias`);
/** The queries from `query` out to `outer` (both included). */
const outwards = (query: FxsQuery, outer: FxsQuery) => {
  const chain: FxsQuery[] = [];
  for (let q: FxsQuery | undefined = query; q; q = q.parent) {
    chain.push(q);
    if (q === outer) break;
  }
  return chain;
};

/**
 * Why `newName` can't be the alias's new name, if it can't: not a name, a keyword, or a name that
 * would change what a column means. That is another entry of that name in the alias's own query;
 * one in a query between a use and the declaration, which the use would mean instead; or an outer
 * one that columns inside the alias's query use, which would mean the renamed alias instead. An
 * inner query may declare the new name for itself where nothing in it uses the renamed alias.
 */
export function aliasNameProblem(target: AliasRenameTarget, newName: string): string | undefined {
  if (!ALIAS_NAME.test(newName)) return 'An alias is letters, digits and _, and starts with a letter or _';
  if (FXS_KEYWORDS.has(lower(newName))) return `"${newName}" is a keyword`;
  const key = lower(newName);
  const { ref } = target;
  const same = ref.query.types.find((t) => t !== ref && nameOf(t) === key);
  if (same) return `"${newName}" would clash with ${describe(same)} in the same query`;
  for (const scope of target.scopes) {
    if (scope === ref.query) continue;
    const between = outwards(scope, ref.query).filter((q) => q !== ref.query);
    const nearer = between.flatMap((q) => q.types).find((t) => nameOf(t) === key);
    if (nearer) return `"${newName}" would clash with ${describe(nearer)}: a use of "${target.name}" inside its query would mean it instead`;
  }
  const inside: FxsQuery[] = [];
  const walk = (q: FxsQuery) => {
    inside.push(q);
    q.subqueries.forEach(walk);
  };
  walk(ref.query);
  for (const q of inside) {
    for (const column of q.columns) {
      if (!column.alias || lower(column.alias.name) !== key) continue;
      const meant = findAlias(q, column.alias.name);
      if (!meant || !outwards(q, ref.query).some((o) => o.types.includes(meant))) {
        return `"${newName}" would clash with ${meant ? describe(meant) : `the unknown alias "${column.alias.name}"`}: its uses inside the query of "${target.name}" would mean the renamed alias instead`;
      }
    }
  }
  return undefined;
}

/** The edits of a rename in the query text, or why there are none. */
export function aliasRenameEdits(doc: FxsDocument, target: AliasRenameTarget, newName: string): AliasRenameResult {
  const problem = aliasNameProblem(target, newName);
  if (problem) return { refused: problem };
  const edits = target.spans.map((span) => ({ span, newText: newName }));
  // The same query, read again: every column must still mean the entry it meant.
  if (!sameMeaning(doc, applyEdits(doc.text, edits))) return { refused: `The query would read differently with "${newName}"` };
  return { edits };
}

export function applyEdits(text: string, edits: AliasEdit[]): string {
  let result = text;
  for (const edit of [...edits].sort((a, b) => b.span.start - a.span.start)) result = result.slice(0, edit.span.start) + edit.newText + result.slice(edit.span.end);
  return result;
}

/** The shape of a parse: for each query its types, and the entry each column's alias resolves to. */
export function queryShape(doc: FxsDocument): string {
  const queries = allQueries(doc);
  const refs = queries.flatMap((q) => q.types);
  return queries
    .map((q) => {
      const types = q.types.map((t) => `${t.code}${t.alias ? ' AS' : ''}`).join(',');
      const columns = q.columns.map((c) => `${c.alias ? refs.indexOf(findAlias(q, c.alias.name)!) : '-'}${c.separator?.char ?? ''}${c.attribute?.name ?? ''}`).join(',');
      return `${q.kind}[${types}](${columns})${q.subqueries.length}`;
    })
    .join(';');
}

function sameMeaning(doc: FxsDocument, renamed: string): boolean {
  const again = parseFlexibleSearch(renamed);
  return again.errors.length === doc.errors.length && queryShape(again) === queryShape(doc);
}

// --- Queries in Java and Groovy strings ---------------------------------------------------

/**
 * What renaming at a query offset of a Java or Groovy string would rename, with its places in
 * the Java text. Refused when the query isn't known whole (an unknown part may use the alias,
 * or the string is a piece of a query built elsewhere), or when a place to edit isn't written
 * plainly in one literal: in a constant's value, split between literals, or written with escapes.
 */
export function javaAliasRenameAt(query: JavaQuery, javaText: string, queryOffset: number): ({ target: AliasRenameTarget; javaSpans: Span[] } | { refused: string }) | undefined {
  const at = aliasRenameAt(query.doc, queryOffset);
  if (!at || 'refused' in at) return at;
  const { target } = at;
  const unknown = query.segments.filter((s) => s.kind === 'unknown');
  if (unknown.length) {
    const parts = [...new Set(unknown.map((s) => s.expression ?? ''))].map((e) => `\`${e.length > 40 ? `${e.slice(0, 40)}…` : e}\``).join(', ');
    return { refused: `Part of this query isn't known (${parts}): a use of "${target.name}" may be in it, so rename it by hand` };
  }
  if (query.incomplete) return { refused: `This string is a piece of a query built elsewhere (appended to, or joined into another string): uses of "${target.name}" may be there, so rename it by hand` };
  const javaSpans: Span[] = [];
  for (const span of target.spans) {
    const literal = query.segments.find((s) => s.kind === 'literal' && span.start >= s.querySpan.start && span.end <= s.querySpan.end);
    if (!literal) {
      const constant = query.segments.find((s) => s.kind === 'constant' && span.start < s.querySpan.end && span.end > s.querySpan.start);
      return {
        refused: constant
          ? `"${target.name}" is written in the value of ${constant.expression}, which other queries may use: rename it by hand`
          : `"${target.name}" is split between two strings: rename it by hand`,
      };
    }
    const javaSpan = javaSpanOf(query, span);
    if (javaText.slice(javaSpan.start, javaSpan.end) !== query.text.slice(span.start, span.end)) return { refused: `"${target.name}" is written with an escape: rename it by hand` };
    javaSpans.push(javaSpan);
  }
  return { target, javaSpans };
}

/** The edits of a rename in the Java or Groovy text, or why there are none. */
export function javaAliasRenameEdits(query: JavaQuery, javaText: string, queryOffset: number, newName: string): AliasRenameResult | undefined {
  const at = javaAliasRenameAt(query, javaText, queryOffset);
  if (!at || 'refused' in at) return at;
  const inQuery = aliasRenameEdits(query.doc, at.target, newName);
  if ('refused' in inQuery) return inQuery;
  return { edits: at.javaSpans.map((span) => ({ span, newText: newName })) };
}
