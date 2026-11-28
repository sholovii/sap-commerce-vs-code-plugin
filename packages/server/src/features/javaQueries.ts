// FlexibleSearch and Polyglot queries inside Java strings (and Groovy's, read by their own
// scanner): problems, go to definition, find references, hover and completion, with everything
// mapped back to the Java or Groovy text.
import {
  findGroovyQueries,
  javaAliasRenameAt,
  javaAliasRenameEdits,
  findJavaQueries,
  fxsCompletionAt,
  fxsTargetAt,
  javaSpanOf,
  LineIndex,
  modelConstantResolver,
  queryOffsetOf,
  validateJavaQuery,
  type FindJavaQueriesOptions,
  type FxsTarget,
  type FxsValidationContext,
  type JavaConstantResolver,
  type JavaQuery,
  type TypeIndex,
} from '@vscode-hybris/core';
import { DiagnosticSeverity, ResponseError, type CompletionItem, type Diagnostic, type Hover, type Location, type Range, type TextEdit } from 'vscode-languageserver';
import { DocumentCache } from '../documentCache';
import type { ProjectState } from '../workspace';
import { fxsCompletions, fxsContext, fxsDefinition, fxsHover, fxsReferences, type SpanPlacer } from './flexibleSearch';

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };

type FindQueries = (text: string, resolve: JavaConstantResolver, options?: FindJavaQueriesOptions) => JavaQuery[];

/** The queries of one Java or Groovy text, found once per type system (the partial ones, for completion, when asked). */
export class JavaQueries {
  private readonly text: string;
  private readonly find: FindQueries;
  private found?: { types: TypeIndex; complete: JavaQuery[]; partial?: JavaQuery[] };

  constructor(text: string, find: FindQueries = findJavaQueries) {
    this.text = text;
    this.find = find;
  }

  of(types: TypeIndex, partial = false): JavaQuery[] {
    if (this.found?.types !== types) this.found = { types, complete: this.find(this.text, modelConstantResolver(types)) };
    if (!partial) return this.found.complete;
    this.found.partial ??= this.find(this.text, modelConstantResolver(types), { partial: true });
    return this.found.partial;
  }
}

/** The queries of a Java text; the key of the document cache. */
export const javaQueriesIn = (text: string): JavaQueries => new JavaQueries(text);

/** The queries of a Groovy text; the key of the document cache. */
export const groovyQueriesIn = (text: string): JavaQueries => new JavaQueries(text, findGroovyQueries);

/** The queries of Java texts by URI (the server keeps them in its document cache). */
export class JavaQueryCache {
  private readonly documents = new DocumentCache();

  queries(uri: string, text: string, types: TypeIndex, partial = false): JavaQuery[] {
    return this.documents.get(uri, text, '', javaQueriesIn).of(types, partial);
  }

  forget(uri: string): void {
    this.documents.forget(uri);
  }
}

/** The problems of a file's string queries; `host` decides which value hints apply (see `valueProblems`). */
export function javaQueryDiagnostics(project: ProjectState, queries: JavaQuery[], text: string, host: 'java' | 'groovy' = 'java'): Diagnostic[] {
  return queries.length ? javaQueryDiagnosticsIn(fxsContext(project), queries, text, host) : [];
}

/** The same with the query check's context given: for the command line's worker thread, which has no project. */
export function javaQueryDiagnosticsIn(fxs: FxsValidationContext, queries: JavaQuery[], text: string, host: 'java' | 'groovy' = 'java'): Diagnostic[] {
  if (!queries.length) return [];
  const lines = new LineIndex(text);
  const context = { ...fxs, host };
  return queries.flatMap((query) =>
    validateJavaQuery(query, context).map((p) => ({
      severity: SEVERITY[p.severity],
      range: lines.range(javaSpanOf(query, p.span)),
      message: p.message,
      source: 'SAP Commerce',
      code: p.code,
      ...(p.data ? { data: p.data } : {}),
    })),
  );
}

/** The query whose literal text holds the Java offset, and the offset in the query. */
export function javaQueryAt(queries: JavaQuery[], javaOffset: number): { query: JavaQuery; offset: number } | undefined {
  for (const query of queries) {
    if (javaOffset < query.javaSpan.start || javaOffset > query.javaSpan.end) continue;
    const offset = queryOffsetOf(query, javaOffset);
    if (offset !== undefined) return { query, offset };
  }
  return undefined;
}

export interface JavaQueryHere {
  project: ProjectState;
  uri: string;
  text: string;
  queries: JavaQuery[];
  offset: number;
}

function targetHere(at: JavaQueryHere): { query: JavaQuery; target: FxsTarget; place: SpanPlacer; lines: LineIndex } | undefined {
  const found = javaQueryAt(at.queries, at.offset);
  if (!found) return undefined;
  const target = fxsTargetAt(found.query.doc, at.project.types, found.offset);
  if (!target) return undefined;
  const lines = new LineIndex(at.text);
  const place: SpanPlacer = (span) => ({ uri: at.uri, range: lines.range(javaSpanOf(found.query, span)) });
  return { query: found.query, target, place, lines };
}

export function javaQueryDefinition(at: JavaQueryHere): Location[] | undefined {
  const here = targetHere(at);
  return here && fxsDefinition(at.project, here.target, here.place);
}

/** The type a query names at the cursor, for the Type Hierarchy view. */
export function javaQueryType(at: JavaQueryHere): string | undefined {
  const here = targetHere(at);
  return here?.target.kind === 'type' ? here.target.ref.code : undefined;
}

export function javaQueryReferences(at: JavaQueryHere, includeDeclaration: boolean): Location[] | undefined {
  const here = targetHere(at);
  return here && fxsReferences(at.project, here.query.doc, here.target, here.place, includeDeclaration);
}

export function javaQueryHover(at: JavaQueryHere): Hover | undefined {
  const here = targetHere(at);
  const hover = here && fxsHover(at.project, here.target);
  return hover && here ? { ...hover, range: here.place(here.target.span).range } : undefined;
}

export function javaQueryCompletions(at: JavaQueryHere, cursor: Range): CompletionItem[] | undefined {
  const found = javaQueryAt(at.queries, at.offset);
  if (!found) return undefined;
  const completion = fxsCompletionAt(found.query.doc, at.project.types, found.offset);
  if (!completion) return undefined;
  // An empty span is where the cursor is; a word being typed lies in one literal.
  const span = completion.span;
  const range = span.start === span.end ? cursor : new LineIndex(at.text).range(javaSpanOf(found.query, span));
  return fxsCompletions(at.project, found.query.doc, completion, range);
}

/**
 * F2 on a table alias in a query string: its range and name. Null outside query strings, so the
 * Java extension's rename is asked; refused (with the reason) elsewhere in a query, and in a
 * query that isn't known whole or whose alias isn't written plainly in its literals.
 */
export function javaQueryPrepareRename(at: JavaQueryHere): { range: Range; placeholder: string } | null {
  const found = javaQueryAt(at.queries, at.offset);
  const renaming = found && javaAliasRenameAt(found.query, at.text, found.offset);
  if (!found || !renaming) return null;
  if ('refused' in renaming) throw new ResponseError(0, renaming.refused);
  const span = renaming.javaSpans[renaming.target.spans.findIndex((s) => s.start === renaming.target.at.start)]!;
  return { range: new LineIndex(at.text).range(span), placeholder: at.text.slice(span.start, span.end) };
}

export function javaQueryRename(at: JavaQueryHere, newName: string): TextEdit[] | null {
  const found = javaQueryAt(at.queries, at.offset);
  const result = found && javaAliasRenameEdits(found.query, at.text, found.offset, newName.trim());
  if (!found || !result) return null;
  if ('refused' in result) throw new ResponseError(0, result.refused);
  const lines = new LineIndex(at.text);
  return result.edits.map((e) => ({ range: lines.range(e.span), newText: e.newText }));
}
