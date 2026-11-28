// FlexibleSearch and Polyglot queries inside Java strings (and Groovy's, read by their own
// scanner): problems, go to definition, find references, hover and completion, with everything
// mapped back to the Java or Groovy text.
import {
  findGroovyQueries,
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
  type JavaConstantResolver,
  type JavaQuery,
  type TypeIndex,
} from '@vscode-hybris/core';
import { DiagnosticSeverity, type CompletionItem, type Diagnostic, type Hover, type Location, type Range } from 'vscode-languageserver';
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

export function javaQueryDiagnostics(project: ProjectState, queries: JavaQuery[], text: string): Diagnostic[] {
  if (!queries.length) return [];
  const lines = new LineIndex(text);
  const context = fxsContext(project);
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
