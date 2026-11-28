// Rename within a file: an ImpEx macro (its definitions and uses), an ImpEx document id (the
// `&name` of its columns, or one id: the rows that define it and the values that use it), a
// business process node (its id and every place that leads to it). Spring bean names aren't
// renamed: their references reach across files, contexts, component scans and Java strings.
import { definitionsOf, documentIdAt, documentIds, LineIndex, processTargetAt, usesOf, type ImpexDocument, type ProcessDefinition, type Span } from '@vscode-hybris/core';
import { ResponseError, type Range, type TextEdit } from 'vscode-languageserver';

interface RenameTarget {
  /** What the new name must be like. */
  kind: 'macro' | 'documentIdColumn' | 'documentId' | 'node';
  name: string;
  /** Where the name is written, each place (an ImpEx macro without its `$`, a document id column without its `&`). */
  spans: Span[];
  at: Span;
  /** Why it can't be renamed, if it can't. */
  refused?: string;
}

function impexTarget(doc: ImpexDocument, offset: number): RenameTarget | undefined {
  const covers = (s: Span) => offset >= s.start && offset <= s.end;
  const name = doc.macros.find((m) => covers(m.nameSpan))?.name ?? doc.macroUsages.find((u) => covers(u.span))?.name;
  if (!name) return documentIdTarget(doc, offset);
  const spans = [...doc.macros.filter((m) => m.name === name).map((m) => m.nameSpan), ...doc.macroUsages.filter((u) => u.name === name).map((u) => ({ start: u.span.start + 1, end: u.span.end }))];
  const at = spans.find((s) => offset >= s.start - 1 && offset <= s.end);
  return at && { kind: 'macro', name, spans, at };
}

function documentIdTarget(doc: ImpexDocument, offset: number): RenameTarget | undefined {
  const id = documentIdAt(doc, offset);
  if (!id) return undefined;
  const ids = documentIds(doc);
  if (id.kind === 'documentIdColumn') {
    const spans = ids.columns.filter((c) => c.qualifier === id.qualifier).map((c) => ({ start: c.span.start + 1, end: c.span.end }));
    return { kind: 'documentIdColumn', name: id.qualifier, spans, at: { start: id.span.start + 1, end: id.span.end } };
  }
  const values = [...definitionsOf(ids, id.qualifier, id.value), ...usesOf(ids, id.qualifier, id.value)];
  const refused = values.some((v) => !v.exact) ? `"${id.value}" is written in a quoted or continued value on some row; rename it there by hand` : undefined;
  return { kind: 'documentId', name: id.value, spans: values.map((v) => v.span), at: id.span, ...(refused ? { refused } : {}) };
}

function processTarget(definition: ProcessDefinition, offset: number): RenameTarget | undefined {
  const target = processTargetAt(definition, offset);
  if (target?.kind !== 'node') return undefined;
  const spans = [...definition.nodes.filter((n) => n.id.value === target.name).map((n) => n.id), ...definition.references.filter((r) => r.value === target.name)];
  return { kind: 'node', name: target.name, spans, at: { start: target.start, end: target.end } };
}

export type RenameSubject = { kind: 'impex'; doc: ImpexDocument } | { kind: 'process'; definition: ProcessDefinition; text: string };

function targetOf(subject: RenameSubject, offset: number): RenameTarget | undefined {
  return subject.kind === 'impex' ? impexTarget(subject.doc, offset) : processTarget(subject.definition, offset);
}

function linesOf(subject: RenameSubject): LineIndex {
  return subject.kind === 'impex' ? subject.doc.lines : new LineIndex(subject.text);
}

/** The new name as written, or why it isn't one. */
const NAMES: Record<RenameTarget['kind'], { clean(name: string): string; valid(name: string): boolean; rule: string }> = {
  macro: { clean: (n) => n.replace(/^\$/, ''), valid: (n) => /^[\w-]+$/.test(n), rule: 'A macro name is letters, digits, _ and -' },
  documentIdColumn: { clean: (n) => n.replace(/^&/, ''), valid: (n) => /^[\w-]+$/.test(n), rule: 'A document id column is & and letters, digits, _ and -' },
  documentId: { clean: (n) => n.trim(), valid: (n) => n.length > 0 && !/[;,:"$\r\n]/.test(n) && n !== '<ignore>', rule: "A document id can't hold ; , : \" $ or a line break" },
  node: { clean: (n) => n.trim(), valid: (n) => n.length > 0 && !/["'<>&]/.test(n), rule: "A node id can't hold quotes, < > or &" },
};

export function prepareRename(subject: RenameSubject, offset: number): { range: Range; placeholder: string } | null {
  const target = targetOf(subject, offset);
  if (target?.refused) throw new ResponseError(0, target.refused);
  return target ? { range: linesOf(subject).range(target.at), placeholder: target.name } : null;
}

export function rename(subject: RenameSubject, offset: number, newName: string): TextEdit[] | null {
  const target = targetOf(subject, offset);
  if (!target) return null;
  if (target.refused) throw new ResponseError(0, target.refused);
  const rules = NAMES[target.kind];
  const name = rules.clean(newName);
  if (!rules.valid(name)) throw new ResponseError(0, rules.rule);
  const lines = linesOf(subject);
  return target.spans.map((span) => ({ range: lines.range(span), newText: name }));
}
