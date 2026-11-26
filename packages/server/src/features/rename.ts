// Rename within a file: an ImpEx macro (its definitions and uses), a business process node (its
// id and every place that leads to it). Spring bean names aren't renamed: their references reach
// across files, contexts, component scans and Java strings.
import { LineIndex, processTargetAt, type ImpexDocument, type ProcessDefinition, type Span } from '@vscode-hybris/core';
import { ResponseError, type Range, type TextEdit } from 'vscode-languageserver';

interface RenameTarget {
  name: string;
  /** Where the name is written, each place (an ImpEx macro without its `$`). */
  spans: Span[];
  at: Span;
}

function impexTarget(doc: ImpexDocument, offset: number): RenameTarget | undefined {
  const covers = (s: Span) => offset >= s.start && offset <= s.end;
  const name = doc.macros.find((m) => covers(m.nameSpan))?.name ?? doc.macroUsages.find((u) => covers(u.span))?.name;
  if (!name) return undefined;
  const spans = [...doc.macros.filter((m) => m.name === name).map((m) => m.nameSpan), ...doc.macroUsages.filter((u) => u.name === name).map((u) => ({ start: u.span.start + 1, end: u.span.end }))];
  const at = spans.find((s) => offset >= s.start - 1 && offset <= s.end);
  return at && { name, spans, at };
}

function processTarget(definition: ProcessDefinition, offset: number): RenameTarget | undefined {
  const target = processTargetAt(definition, offset);
  if (target?.kind !== 'node') return undefined;
  const spans = [...definition.nodes.filter((n) => n.id.value === target.name).map((n) => n.id), ...definition.references.filter((r) => r.value === target.name)];
  return { name: target.name, spans, at: { start: target.start, end: target.end } };
}

export type RenameSubject = { kind: 'impex'; doc: ImpexDocument } | { kind: 'process'; definition: ProcessDefinition; text: string };

function targetOf(subject: RenameSubject, offset: number): RenameTarget | undefined {
  return subject.kind === 'impex' ? impexTarget(subject.doc, offset) : processTarget(subject.definition, offset);
}

function linesOf(subject: RenameSubject): LineIndex {
  return subject.kind === 'impex' ? subject.doc.lines : new LineIndex(subject.text);
}

export function prepareRename(subject: RenameSubject, offset: number): { range: Range; placeholder: string } | null {
  const target = targetOf(subject, offset);
  return target ? { range: linesOf(subject).range(target.at), placeholder: target.name } : null;
}

export function rename(subject: RenameSubject, offset: number, newName: string): TextEdit[] | null {
  const target = targetOf(subject, offset);
  if (!target) return null;
  const name = subject.kind === 'impex' ? newName.replace(/^\$/, '') : newName.trim();
  const valid = subject.kind === 'impex' ? /^[\w-]+$/.test(name) : name.length > 0 && !/["'<>&]/.test(name);
  if (!valid) throw new ResponseError(0, subject.kind === 'impex' ? 'A macro name is letters, digits, _ and -' : "A node id can't hold quotes, < > or &");
  const lines = linesOf(subject);
  return target.spans.map((span) => ({ range: lines.range(span), newText: name }));
}
