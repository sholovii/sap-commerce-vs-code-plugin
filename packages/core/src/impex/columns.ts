// The cells of an ImpEx block, and commands on its columns: move one left or right, insert an
// empty one, remove one.
//
// Each line of the block (the header and every row) is cut at the `;` that separate its fields
// as ImpEx reads them, and the pieces in between move whole: quoted values (with `;` inside, or
// over several lines), macros and the spaces around a value stay as they're written. Where a row
// is shorter than the header and a value has to move past its end, empty fields are added; empty
// fields a move leaves at the end of a row are dropped again, and the empty fields a row ended
// with stay. A block the formatter had aligned is formatted again with the same options. The
// edited text is read back before anything is changed: every row must keep its values, in the
// new order. A block where that can't be promised (a line that can't be read, a line continued
// with `\`, a macro whose value has a `;`) isn't changed, and the reason is given.
import { formatImpexBlock, isImpexBlockFormatted, type ImpexEdit, type ImpexFormatOptions } from './format';
import { parseImpex, type ImpexBlock, type ImpexColumn, type ImpexDocument, type ImpexField, type ImpexRow, type Span } from './parser';

export type ImpexColumnCommand = 'moveLeft' | 'moveRight' | 'insert' | 'remove';

export type ImpexColumnResult =
  /** `cursor`: in the edited text, where the column's cell on the cursor's line now starts. */
  | { edits: ImpexEdit[]; cursor: number }
  | { refused: string };

/** A cell of a block: the header's (0 is the mode and type) or a row's (0 is the subtype field). */
export interface ImpexCell {
  block: ImpexBlock;
  blockIndex: number;
  /** Undefined on the header. */
  row?: ImpexRow;
  index: number;
  /** From after the `;` before it to the `;` after it. */
  span: Span;
  /** The header's column of this index, if it has one. */
  column?: ImpexColumn;
  /** On a row: its field. */
  field?: ImpexField;
}

/** Stands for the name of a column inserted at the end while the block is formatted, so the formatter keeps it. */
const PLACEHOLDER = '\u0000';

/** The cell at `offset`, on a header or a data row. */
export function impexCellAt(doc: ImpexDocument, offset: number): ImpexCell | undefined {
  for (let blockIndex = 0; blockIndex < doc.blocks.length; blockIndex++) {
    const block = doc.blocks[blockIndex]!;
    const header = block.header;
    if (offset < lineStart(doc, header.span.start)) break;
    const end = block.rows.at(-1)?.span.end ?? header.span.end;
    if (offset > end) continue;
    if (offset <= header.span.end) {
      const cells = headerCells(doc, block);
      const index = cellIndex(cells, offset);
      const column = header.columns.find((c) => c.index === index);
      return { block, blockIndex, index, span: cells[index]!, ...(column ? { column } : {}) };
    }
    // The last row starting on or before the cursor's line (rows can be many).
    let low = 0;
    let high = block.rows.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStart(doc, block.rows[mid]!.span.start) <= offset) low = mid;
      else high = mid - 1;
    }
    const row = block.rows[low];
    if (!row || offset < lineStart(doc, row.span.start) || offset > row.span.end) return undefined;
    const cells = rowCells(doc, row);
    if (!cells) return undefined;
    const index = cellIndex(cells, offset);
    const column = header.columns.find((c) => c.index === index);
    const field = row.fields[index];
    return { block, blockIndex, row, index, span: cells[index]!, ...(column ? { column } : {}), ...(field ? { field } : {}) };
  }
  return undefined;
}

/** Edits that carry out `command` on the column at `offset`, or why it isn't done. */
export function editImpexColumn(doc: ImpexDocument, offset: number, command: ImpexColumnCommand, options: Partial<ImpexFormatOptions> = {}): ImpexColumnResult {
  const text = doc.text;
  const cell = impexCellAt(doc, offset);
  if (!cell) return { refused: 'Put the cursor on an ImpEx header or one of its data rows.' };
  const { block, blockIndex } = cell;
  const header = block.header;
  const lineOf = (at: number) => doc.lines.positionAt(at).line + 1;
  const blockEnd = block.rows.at(-1)?.span.end ?? header.span.end;
  const unchanged = 'nothing was changed';

  const error = doc.errors.find((e) => e.span.start >= header.span.start && e.span.start <= blockEnd);
  if (error) return { refused: `Line ${lineOf(error.span.start)} of this block can't be read (${error.message}), so ${unchanged}.` };
  if (/[\r\n]/.test(text.slice(header.span.start, header.span.end))) {
    return { refused: `The header continues on the next line (a \\ at the end of the line); put it on one line first. ${capitalize(unchanged)}.` };
  }
  for (const row of block.rows) {
    const breaks = [...text.slice(row.span.start, row.span.end).matchAll(/\n/g)].map((m) => row.span.start + m.index);
    const outside = breaks.find((at) => !row.fields.some((f) => f.quoted && at > f.span.start && at < f.span.end));
    if (outside !== undefined) return { refused: `Line ${lineOf(outside)} continues a value on the next line with \\; ${unchanged}.` };
  }
  const macro = doc.macroUsages.find((u) => u.span.start >= header.span.start && u.span.start <= blockEnd && u.definition?.value.includes(';'));
  if (macro) return { refused: `Line ${lineOf(macro.span.start)} uses $${macro.name}, whose value has a ";", so its columns can't be told apart here; ${unchanged}.` };

  const rows = block.rows.map((row) => ({ row, cells: rowCells(doc, row) }));
  const uncut = rows.find((r) => !r.cells);
  if (uncut) return { refused: `Line ${lineOf(uncut.row.span.start)} can't be cut into its fields, so ${unchanged}.` };
  const hcells = headerCells(doc, block);
  const n = header.columns.length;
  const c = cell.index;
  const onRow = Boolean(cell.row);
  if (onRow && c > n) return { refused: `This value has no column in the header (it has ${n}); ${unchanged}.` };
  if (command !== 'insert') {
    if (c === 0) return { refused: onRow ? "Put the cursor on a value of a column, not on the row's type." : 'Put the cursor on a column of the header, not on its mode and type.' };
    if (command === 'moveLeft' && c === 1) return { refused: 'This is the first column already.' };
    if ((command === 'moveLeft' || command === 'moveRight') && c > n) return { refused: 'There is no column here to move.' };
    if (command === 'moveRight' && c === n) return { refused: 'This is the last column already.' };
    // An empty header cell at the end isn't a column any more: there'd be no way back.
    const unnamedLast = (command === 'moveRight' && c + 1 === n && !header.columns[c - 1]!.text) || (command === 'moveLeft' && c === n && !header.columns[c - 2]!.text);
    if (unnamedLast) return { refused: `A column without a name can't become the last one, where it isn't a column any more; ${unchanged}.` };
  }

  const formatted = wasFormatted(doc, block, blockIndex, hcells, options);
  const atEnd = command === 'insert' && c + 1 > n;
  const inserted = atEnd && formatted && !text.includes(PLACEHOLDER) ? PLACEHOLDER : '';
  const replacements: ImpexEdit[] = [];
  const replaceLine = (span: Span, cells: Span[], change: (texts: string[]) => string[]) => {
    const before = cells.map((s) => text.slice(s.start, s.end));
    const after = change(before);
    const newText = after.join(';');
    if (newText !== text.slice(span.start, span.end)) replacements.push({ span, newText });
  };
  replaceLine(header.span, hcells, (texts) => changeHeader(texts, command, c, inserted));
  for (const { row, cells } of rows) replaceLine(row.span, cells!, (texts) => changeRow(texts, command, c));
  let edited = applyImpexEdits(text, replacements);
  if (formatted) {
    const reread = parseImpex(edited);
    const again = reread.blocks[blockIndex];
    if (again) edited = applyImpexEdits(edited, formatImpexBlock(reread, again, options));
  }
  if (inserted) edited = edited.replaceAll(PLACEHOLDER, '');

  const after = parseImpex(edited);
  const mismatch = readsBack(doc, after, blockIndex, command, c);
  if (mismatch !== undefined) return { refused: `Line ${lineOf(mismatch)} wouldn't read back with the same values after this, so ${unchanged}.` };

  const regionStart = lineStart(doc, header.span.start);
  const edits = lineEdits(text, edited, regionStart, blockEnd, blockEnd + edited.length - text.length);
  return { edits, cursor: cursorAfter(after, blockIndex, cell, command, c) };
}

// --- Cells -------------------------------------------------------------------------------

/** The header's cells: split at `;` outside brackets and parentheses (and quotes inside them), as the parser does. */
function headerCells(doc: ImpexDocument, block: ImpexBlock): Span[] {
  const text = doc.text;
  const { start, end } = block.header.span;
  const cells: Span[] = [];
  let cellStart = start;
  let depth = 0;
  let quote: string | undefined;
  for (let i = start; i < end; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === "'" || ch === '"') {
      if (depth > 0) quote = ch;
    } else if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) {
      cells.push({ start: cellStart, end: i });
      cellStart = i + 1;
    }
  }
  cells.push({ start: cellStart, end });
  return cells;
}

/** A row's cells, from the `;` after each of its fields. Undefined if they don't add up. */
function rowCells(doc: ImpexDocument, row: ImpexRow): Span[] | undefined {
  const cells: Span[] = [];
  let start = row.span.start;
  for (let i = 0; i < row.fields.length - 1; i++) {
    const separator = doc.text.indexOf(';', row.fields[i]!.span.end);
    if (separator < 0 || separator >= row.fields[i + 1]!.span.start) return undefined;
    cells.push({ start, end: separator });
    start = separator + 1;
  }
  // A ; at the very end of the row starts no field of the parser's, but it's a cell here.
  const last = row.fields.at(-1);
  for (let at = last ? doc.text.indexOf(';', last.span.end) : -1; at >= 0 && at < row.span.end; at = doc.text.indexOf(';', at + 1)) {
    cells.push({ start, end: at });
    start = at + 1;
  }
  cells.push({ start, end: row.span.end });
  return cells;
}

function cellIndex(cells: Span[], offset: number): number {
  const index = cells.findIndex((s) => offset >= s.start && offset <= s.end);
  return index < 0 ? (offset < cells[0]!.start ? 0 : cells.length - 1) : index;
}

function lineStart(doc: ImpexDocument, offset: number): number {
  return doc.lines.offsetAt({ line: doc.lines.positionAt(offset).line, character: 0 });
}

// --- The change of a line -------------------------------------------------------------------

/** The header's cells: every cell is a column, also an empty one at the end. */
function changeHeader(cells: string[], command: ImpexColumnCommand, c: number, inserted: string): string[] {
  const out = [...cells];
  if (command === 'moveRight') [out[c], out[c + 1]] = [out[c + 1]!, out[c]!];
  else if (command === 'moveLeft') [out[c - 1], out[c]] = [out[c]!, out[c - 1]!];
  else if (command === 'insert') out.splice(c + 1, 0, inserted);
  else out.splice(c, 1);
  return out;
}

/**
 * A row's cells. The empty cells it ends with stay at its end; of the others, a value moving past
 * the row's end gets empty cells before it, and empty cells left at the end are dropped.
 */
function changeRow(cells: string[], command: ImpexColumnCommand, c: number): string[] {
  let tail = 0;
  while (tail < cells.length - 1 && cells[cells.length - 1 - tail] === '') tail++;
  const data = cells.slice(0, cells.length - tail);
  const ending = cells.slice(cells.length - tail);
  const swap = (a: number) => {
    if (data.length <= a) return;
    while (data.length <= a + 1) data.push('');
    [data[a], data[a + 1]] = [data[a + 1]!, data[a]!];
  };
  if (command === 'moveRight') swap(c);
  else if (command === 'moveLeft') swap(c - 1);
  else if (command === 'insert') {
    if (data.length > c + 1) data.splice(c + 1, 0, '');
  } else if (data.length > c) data.splice(c, 1);
  while (data.length > 1 && data.at(-1) === '') data.pop();
  return [...data, ...ending];
}

/**
 * Whether the formatter had aligned the block: as it leaves it, or as it leaves it with a name in
 * the empty column a command inserted at the end.
 */
function wasFormatted(doc: ImpexDocument, block: ImpexBlock, blockIndex: number, hcells: Span[], options: Partial<ImpexFormatOptions>): boolean {
  if (isImpexBlockFormatted(doc, block, options)) return true;
  const last = hcells.at(-1)!;
  if (hcells.length !== block.header.columns.length + 2 || !/^[ \t]*$/.test(doc.text.slice(last.start, last.end)) || doc.text.includes(PLACEHOLDER)) return false;
  const named = parseImpex(doc.text.slice(0, last.end) + PLACEHOLDER + doc.text.slice(last.end));
  const again = named.blocks[blockIndex];
  return again ? isImpexBlockFormatted(named, again, options) : false;
}

// --- Reading back ----------------------------------------------------------------------------

/** The values each line should have afterwards, moved as the command moves them; empty values at the end don't count. */
function expected(values: string[], command: ImpexColumnCommand, c: number): string[] {
  const out = [...values];
  const swap = (a: number) => {
    if (out.length <= a) return;
    while (out.length <= a + 1) out.push('');
    [out[a], out[a + 1]] = [out[a + 1]!, out[a]!];
  };
  if (command === 'moveRight') swap(c);
  else if (command === 'moveLeft') swap(c - 1);
  else if (command === 'insert') {
    if (out.length > c + 1) out.splice(c + 1, 0, '');
  } else if (out.length > c) out.splice(c, 1);
  return trimmed(out);
}

function trimmed(values: string[]): string[] {
  const out = [...values];
  while (out.length && out.at(-1) === '') out.pop();
  return out;
}

const rowValues = (row: ImpexRow) => row.fields.map((f) => (f.quoted ? `"${f.value}` : f.value));
const headerValues = (block: ImpexBlock) => ['', ...block.header.columns.map((c) => c.text.replace(/\s+/g, ''))];
const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Where the edited text doesn't read as it should (an offset in the original), or undefined. */
function readsBack(before: ImpexDocument, after: ImpexDocument, blockIndex: number, command: ImpexColumnCommand, c: number): number | undefined {
  const block = before.blocks[blockIndex]!;
  if (after.blocks.length !== before.blocks.length || after.errors.length !== before.errors.length || after.macros.length !== before.macros.length) return block.header.span.start;
  for (let i = 0; i < before.blocks.length; i++) {
    const a = before.blocks[i]!;
    const b = after.blocks[i]!;
    const edited = i === blockIndex;
    const header = edited ? expected(headerValues(a), command, c) : trimmed(headerValues(a));
    if (!same(header, trimmed(headerValues(b)))) return a.header.span.start;
    // A row left without values isn't a row any more.
    const rows = a.rows.map((row) => ({ row, values: edited ? expected(rowValues(row), command, c) : trimmed(rowValues(row)) })).filter((r) => r.values.some((v) => v !== ''));
    if (rows.length !== b.rows.length) return (rows[b.rows.length] ?? rows.at(-1))?.row.span.start ?? a.header.span.start;
    for (let r = 0; r < rows.length; r++) if (!same(rows[r]!.values, trimmed(rowValues(b.rows[r]!)))) return rows[r]!.row.span.start;
  }
  return undefined;
}

// --- Edits -----------------------------------------------------------------------------------

/** The text with non-overlapping edits applied, in one pass (a block may have many thousand rows). */
export function applyImpexEdits(text: string, edits: ImpexEdit[]): string {
  const parts: string[] = [];
  let at = 0;
  for (const edit of [...edits].sort((a, b) => a.span.start - b.span.start)) {
    parts.push(text.slice(at, edit.span.start), edit.newText);
    at = edit.span.end;
  }
  parts.push(text.slice(at));
  return parts.join('');
}

/** The changed lines of a region (the text outside it is the same), one edit per line. */
function lineEdits(before: string, after: string, start: number, end: number, newEnd: number): ImpexEdit[] {
  const oldLines = before.slice(start, end).split('\n');
  const newLines = after.slice(start, newEnd).split('\n');
  if (oldLines.length !== newLines.length) return [{ span: { start, end }, newText: after.slice(start, newEnd) }];
  const edits: ImpexEdit[] = [];
  let at = start;
  oldLines.forEach((line, i) => {
    let next = newLines[i]!;
    // A \r before the \n stays where it is.
    const content = line.endsWith('\r') && next.endsWith('\r') ? line.slice(0, -1) : line;
    if (content !== line) next = next.slice(0, -1);
    if (content !== next) edits.push({ span: { start: at, end: at + content.length }, newText: next });
    at += line.length + 1;
  });
  return edits;
}

/** Where the column's cell on the cursor's line starts after the command (past the spaces before its value). */
function cursorAfter(after: ImpexDocument, blockIndex: number, cell: ImpexCell, command: ImpexColumnCommand, c: number): number {
  const block = after.blocks[blockIndex]!;
  const rowIndex = cell.row ? cell.block.rows.indexOf(cell.row) : -1;
  const row = rowIndex >= 0 ? block.rows[rowIndex] : undefined;
  const target = command === 'moveLeft' ? c - 1 : command === 'moveRight' || command === 'insert' ? c + 1 : c;
  const cells = row ? rowCells(after, row) : headerCells(after, block);
  const lineEnd = row ? row.span.end : block.header.span.end;
  if (!cells) return lineEnd;
  const span = cells[Math.min(target, cells.length - 1)]!;
  if (target >= cells.length) return command === 'remove' ? span.start : lineEnd;
  let at = span.start;
  while (at < span.end && (after.text[at] === ' ' || after.text[at] === '\t')) at++;
  return at;
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
