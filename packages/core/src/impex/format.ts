// Aligns the columns of each ImpEx block: the header and its data rows get their `;` one under
// the other, with one space after each. Blocks with a value or header spanning lines are left as
// they are, since padding would change what those lines mean.
import type { ImpexBlock, ImpexDocument, Span } from './parser';

export interface ImpexEdit {
  span: Span;
  newText: string;
}

/** Edits that align the blocks overlapping `range` (the whole document by default). */
export function formatImpex(doc: ImpexDocument, range: Span = { start: 0, end: doc.text.length }): ImpexEdit[] {
  const edits: ImpexEdit[] = [];
  for (const block of doc.blocks) {
    const end = block.rows.at(-1)?.span.end ?? block.header.span.end;
    if (end < range.start || block.header.span.start > range.end) continue;
    edits.push(...formatBlock(doc, block));
  }
  return edits;
}

function formatBlock(doc: ImpexDocument, block: ImpexBlock): ImpexEdit[] {
  const text = doc.text;
  const header = block.header;
  const spansLines = (span: Span) => /[\r\n]/.test(text.slice(span.start, span.end));
  if (spansLines(header.span) || block.rows.some((r) => spansLines(r.span))) return [];

  const firstColumn = header.columns[0];
  // The ; before the first column. An empty column's span starts at the next ;, hence the - 1.
  const headerStart = firstColumn ? text.lastIndexOf(';', firstColumn.span.start - 1) : header.span.end;
  const lines: { span: Span; cells: string[] }[] = [
    {
      span: lineSpan(doc, header.span),
      cells: [text.slice(header.span.start, headerStart < 0 ? header.span.end : headerStart).trim(), ...header.columns.map((c) => c.text)],
    },
    ...block.rows.map((row) => {
      const cells = row.fields.map((f) => text.slice(f.span.start, f.span.end).trim());
      // Trailing empty fields mean nothing; don't pad for them.
      while (cells.length > 1 && cells.at(-1) === '') cells.pop();
      return { span: lineSpan(doc, row.span), cells };
    }),
  ];
  const widths: number[] = [];
  for (const { cells } of lines) cells.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));

  const edits: ImpexEdit[] = [];
  for (const { span, cells } of lines) {
    const newText = cells.map((cell, i) => (i < cells.length - 1 ? cell.padEnd(widths[i]!) : cell)).join('; ');
    if (newText !== text.slice(span.start, span.end)) edits.push({ span, newText });
  }
  return edits;
}

/** From the start of the line to the end of `span`, so indentation is replaced too. */
function lineSpan(doc: ImpexDocument, span: Span): Span {
  const line = doc.lines.positionAt(span.start).line;
  return { start: doc.lines.offsetAt({ line, character: 0 }), end: span.end };
}
