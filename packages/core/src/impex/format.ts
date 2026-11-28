// Formats ImpEx blocks (a header and its rows): the `;` separators aligned in columns (with the
// header, among the rows only, or not at all), spaces around them, the spacing inside header
// cells (commas, `=`, `|`, brackets), and runs of blank lines. Values are never changed, only
// trimmed. Blocks with a value or header spanning lines are left as they are, since padding
// would change what those lines mean; so is everything between `# @formatter:off` and
// `# @formatter:on`. The defaults give what this formatter always did; the options follow the
// ImpEx code style of the IntelliJ plugin (SAP Commerce Developers Toolset).
import type { ImpexBlock, ImpexDocument, Span } from './parser';

export interface ImpexEdit {
  span: Span;
  newText: string;
}

/** For spacing inside header cells: as written, one space, or none. */
export type SpacingChoice = 'keep' | 'space' | 'none';

export interface ImpexFormatOptions {
  /** Columns aligned across the header and its rows, among the rows only, or not at all. */
  alignment: 'headerAndValues' | 'values' | 'none';
  spaceBeforeSemicolonInHeader: boolean;
  spaceAfterSemicolonInHeader: boolean;
  spaceBeforeSemicolonInValues: boolean;
  spaceAfterSemicolonInValues: boolean;
  /** After `,` between parameters: `catalogVersion(catalog(id), version)`. */
  afterCommaInParameters: SpacingChoice;
  /** After `,` between modifiers: `[unique=true, lang=en]`. */
  afterCommaInModifiers: SpacingChoice;
  /** Around `=` in modifiers: `[unique = true]`. */
  aroundEquals: SpacingChoice;
  /** Around `|` between alternatives: `owner(Principal.uid | AbstractOrder.code)`. */
  aroundPipe: SpacingChoice;
  insideParentheses: SpacingChoice;
  insideSquareBrackets: SpacingChoice;
  /** Blank lines kept in a row; -1 keeps them all. */
  maxBlankLines: number;
  /** Leave the lines between `# @formatter:off` and `# @formatter:on` alone. */
  formatterMarkers: boolean;
}

/** What this formatter always did. */
export const DEFAULT_IMPEX_FORMAT: ImpexFormatOptions = {
  alignment: 'headerAndValues',
  spaceBeforeSemicolonInHeader: false,
  spaceAfterSemicolonInHeader: true,
  spaceBeforeSemicolonInValues: false,
  spaceAfterSemicolonInValues: true,
  afterCommaInParameters: 'keep',
  afterCommaInModifiers: 'keep',
  aroundEquals: 'keep',
  aroundPipe: 'keep',
  insideParentheses: 'keep',
  insideSquareBrackets: 'keep',
  maxBlankLines: -1,
  formatterMarkers: true,
};

/** The defaults of the IntelliJ plugin's ImpEx code style (values spacing aside: values aren't changed here). */
export const INTELLIJ_IMPEX_FORMAT: ImpexFormatOptions = {
  alignment: 'headerAndValues',
  spaceBeforeSemicolonInHeader: false,
  spaceAfterSemicolonInHeader: true,
  spaceBeforeSemicolonInValues: true,
  spaceAfterSemicolonInValues: true,
  afterCommaInParameters: 'space',
  afterCommaInModifiers: 'space',
  aroundEquals: 'space',
  aroundPipe: 'space',
  insideParentheses: 'none',
  insideSquareBrackets: 'none',
  maxBlankLines: 2,
  formatterMarkers: false,
};

/** Edits that format the blocks overlapping `range` (the whole document by default). */
export function formatImpex(doc: ImpexDocument, range: Span = { start: 0, end: doc.text.length }, options: Partial<ImpexFormatOptions> = {}): ImpexEdit[] {
  const o: ImpexFormatOptions = { ...DEFAULT_IMPEX_FORMAT, ...options };
  const off = o.formatterMarkers ? offRegions(doc.text) : [];
  const isOff = (offset: number) => off.some((r) => offset >= r.start && offset < r.end);
  const edits: ImpexEdit[] = [];
  for (const block of doc.blocks) {
    const end = block.rows.at(-1)?.span.end ?? block.header.span.end;
    if (end < range.start || block.header.span.start > range.end || isOff(block.header.span.start)) continue;
    edits.push(...formatBlock(doc, block, o));
  }
  if (o.maxBlankLines >= 0) edits.push(...blankLineEdits(doc, range, o.maxBlankLines, isOff));
  return edits.sort((a, b) => a.span.start - b.span.start);
}

/** Edits that format one block, or none when it's left alone (spans lines, or between formatter markers). */
export function formatImpexBlock(doc: ImpexDocument, block: ImpexBlock, options: Partial<ImpexFormatOptions> = {}): ImpexEdit[] {
  const o: ImpexFormatOptions = { ...DEFAULT_IMPEX_FORMAT, ...options };
  if (o.formatterMarkers && offRegions(doc.text).some((r) => block.header.span.start >= r.start && block.header.span.start < r.end)) return [];
  return formatBlock(doc, block, o);
}

/** Whether the formatter would format this block and leave it as it is. */
export function isImpexBlockFormatted(doc: ImpexDocument, block: ImpexBlock, options: Partial<ImpexFormatOptions> = {}): boolean {
  const o: ImpexFormatOptions = { ...DEFAULT_IMPEX_FORMAT, ...options };
  if (o.formatterMarkers && offRegions(doc.text).some((r) => block.header.span.start >= r.start && block.header.span.start < r.end)) return false;
  if (spansLines(doc.text, block)) return false;
  return formatBlock(doc, block, o).length === 0;
}

function spansLines(text: string, block: ImpexBlock): boolean {
  const multiLine = (span: Span) => /[\r\n]/.test(text.slice(span.start, span.end));
  return multiLine(block.header.span) || block.rows.some((r) => multiLine(r.span));
}

function formatBlock(doc: ImpexDocument, block: ImpexBlock, o: ImpexFormatOptions): ImpexEdit[] {
  const text = doc.text;
  const header = block.header;
  if (spansLines(text, block)) return [];

  const firstColumn = header.columns[0];
  // The ; before the first column. An empty column's span starts at the next ;, hence the - 1.
  const headerStart = firstColumn ? text.lastIndexOf(';', firstColumn.span.start - 1) : header.span.end;
  const lines: { span: Span; cells: string[]; header: boolean }[] = [
    {
      span: lineSpan(doc, header.span),
      cells: [
        firstCell(text.slice(header.span.start, headerStart < 0 ? header.span.end : headerStart).trim(), o),
        ...header.columns.map((c) => respace(c.text, o)),
      ],
      header: true,
    },
    ...block.rows.map((row) => {
      const cells = row.fields.map((f) => text.slice(f.span.start, f.span.end).trim());
      // Trailing empty fields mean nothing; don't pad for them.
      while (cells.length > 1 && cells.at(-1) === '') cells.pop();
      return { span: lineSpan(doc, row.span), cells, header: false };
    }),
  ];
  const aligned = (line: { header: boolean }) => o.alignment === 'headerAndValues' || (o.alignment === 'values' && !line.header);
  const widths: number[] = [];
  for (const line of lines.filter(aligned)) line.cells.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, cell.length)));

  const edits: ImpexEdit[] = [];
  for (const line of lines) {
    const before = line.header ? o.spaceBeforeSemicolonInHeader : o.spaceBeforeSemicolonInValues;
    const after = line.header ? o.spaceAfterSemicolonInHeader : o.spaceAfterSemicolonInValues;
    const separator = `${before ? ' ' : ''};${after ? ' ' : ''}`;
    const last = line.cells.length - 1;
    const newText = line.cells.map((cell, i) => (i < last && aligned(line) ? cell.padEnd(widths[i]!) : cell) + (i < last ? separator : '')).join('');
    if (newText !== text.slice(line.span.start, line.span.end)) edits.push({ span: line.span, newText });
  }
  return edits;
}

/** The header's first cell: the mode, one space, the type and its modifiers. */
function firstCell(cell: string, o: ImpexFormatOptions): string {
  const match = /^(\S+)\s+([\s\S]*)$/.exec(cell);
  return match ? `${match[1]} ${respace(match[2]!, o)}` : respace(cell, o);
}

/** The spacing inside a header cell, as the options want it; quoted text is left alone. */
function respace(cell: string, o: ImpexFormatOptions): string {
  if ([o.afterCommaInParameters, o.afterCommaInModifiers, o.aroundEquals, o.aroundPipe, o.insideParentheses, o.insideSquareBrackets].every((c) => c === 'keep')) return cell;
  let out = '';
  const stack: string[] = [];
  let i = 0;
  const skipSpaces = () => {
    while (cell[i] === ' ' || cell[i] === '\t') i++;
  };
  const trimOut = () => {
    out = out.replace(/[ \t]+$/, '');
  };
  while (i < cell.length) {
    const c = cell[i]!;
    if (c === "'" || c === '"') {
      const close = cell.indexOf(c, i + 1);
      const end = close < 0 ? cell.length : close + 1;
      out += cell.slice(i, end);
      i = end;
    } else if (c === '[' || c === '(') {
      const choice = c === '[' ? o.insideSquareBrackets : o.insideParentheses;
      stack.push(c);
      out += c;
      i++;
      if (choice === 'keep') continue;
      skipSpaces();
      const empty = cell[i] === (c === '[' ? ']' : ')');
      if (choice === 'space' && !empty) out += ' ';
    } else if (c === ']' || c === ')') {
      stack.pop();
      const choice = c === ']' ? o.insideSquareBrackets : o.insideParentheses;
      if (choice !== 'keep') {
        trimOut();
        if (choice === 'space' && !out.endsWith(c === ']' ? '[' : '(')) out += ' ';
      }
      out += c;
      i++;
    } else if (c === ',' || c === '=' || c === '|') {
      const inSquare = stack.at(-1) === '[';
      const choice: SpacingChoice =
        c === '|' ? o.aroundPipe : c === '=' ? (inSquare ? o.aroundEquals : 'keep') : inSquare ? o.afterCommaInModifiers : stack.length ? o.afterCommaInParameters : 'keep';
      i++;
      if (choice === 'keep') {
        out += c;
        continue;
      }
      trimOut();
      skipSpaces();
      const space = choice === 'space' ? ' ' : '';
      out += `${c === ',' ? '' : space}${c}${space}`;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The parts of the text between `# @formatter:off` and `# @formatter:on` (or the end). */
function offRegions(text: string): Span[] {
  const regions: Span[] = [];
  let start: number | undefined;
  for (const m of text.matchAll(/^[ \t]*#[ \t]*@formatter:(off|on)[ \t]*$/gm)) {
    if (m[1] === 'off' && start === undefined) start = m.index;
    else if (m[1] === 'on' && start !== undefined) {
      regions.push({ start, end: m.index + m[0].length });
      start = undefined;
    }
  }
  if (start !== undefined) regions.push({ start, end: text.length });
  return regions;
}

/** Deletes the blank lines past `max` in a row, outside multi-line values and switched-off parts. */
function blankLineEdits(doc: ImpexDocument, range: Span, max: number, isOff: (offset: number) => boolean): ImpexEdit[] {
  const text = doc.text;
  const inside = doc.blocks.flatMap((b) => [b.header.span, ...b.rows.map((r) => r.span)]).filter((s) => /[\r\n]/.test(text.slice(s.start, s.end)));
  const edits: ImpexEdit[] = [];
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  let run: number[] = [];
  const flush = () => {
    if (run.length > max) {
      const start = lineStarts[run[max]!]!;
      const end = lineStarts[run.at(-1)! + 1] ?? text.length;
      if (start >= range.start && start <= range.end && !isOff(start) && !inside.some((s) => start > s.start && start < s.end)) edits.push({ span: { start, end }, newText: '' });
    }
    run = [];
  };
  for (let line = 0; line < lineStarts.length; line++) {
    const start = lineStarts[line]!;
    const end = lineStarts[line + 1] ?? text.length;
    // The last line without a newline isn't a blank line between others.
    if (line + 1 < lineStarts.length && /^[ \t\r]*\n?$/.test(text.slice(start, end))) run.push(line);
    else flush();
  }
  flush();
  return edits;
}

/** From the start of the line to the end of `span`, so indentation is replaced too. */
function lineSpan(doc: ImpexDocument, span: Span): Span {
  const line = doc.lines.positionAt(span.start).line;
  return { start: doc.lines.offsetAt({ line, character: 0 }), end: span.end };
}
