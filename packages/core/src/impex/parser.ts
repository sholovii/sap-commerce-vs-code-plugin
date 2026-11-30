// An error-tolerant ImpEx parser with source offsets.
//
// A file is a sequence of records, each starting at a line start:
// - `#…` comment; `#%…` or a quoted `"#%…"` (may span lines) script line: BeanShell, Groovy or
//   JavaScript code, maybe after a marker (`if:`, `beforeEach:`, …), see ImpexDirective
// - `$name=value` macro definition (a `\` at the end of a line continues it)
// - `MODE Type[modifiers];column;column…` header, MODE being INSERT, UPDATE, INSERT_UPDATE or
//   REMOVE in any case (`\` continues it)
// - `$START_USERRIGHTS` … `$END_USERRIGHTS` user rights section
// - anything else: a data row of `;`-separated fields for the header above. A field that starts
//   with `"` is quoted: `""` is a quote, and it may span lines. Outside quotes, `\` at the end of
//   a line continues the row.
// Column descriptors: `qualifier(sub,sub(…))[key=value,…][…]`, `@special[…]`, `Type.qualifier`
// inside references, and `$macro` anywhere, expanded from the macro defined above it (the longest
// defined name it starts with, see macroDefinitionFor).
import type { ProblemData } from '../checks';
import { LineIndex } from '../text';

export interface Span {
  start: number;
  end: number;
}

export type ImpexMode = 'INSERT' | 'UPDATE' | 'INSERT_UPDATE' | 'REMOVE';

export interface ImpexModifier {
  key: string;
  keySpan: Span;
  value: string;
  valueSpan: Span;
  /** Set when the modifier comes from a macro standing for modifiers, `[$u]` with `$u=unique=true`. Spans point at the reference. */
  fromMacro?: string;
}

export interface ImpexAttribute {
  /** The qualifier; for a macro reference the macro name, for a document ID its name. */
  name: string;
  /** `special` is `@media`; `documentId` is `&ref` (a column defining IDs, or a reference to one). */
  kind: 'attribute' | 'special' | 'macro' | 'documentId';
  /** The qualifier (or `$name`) itself. */
  span: Span;
  /** `User` in `owner(User.uid)`. */
  typeQualifier?: { name: string; span: Span };
  /** Attributes inside the parentheses. */
  children: ImpexAttribute[];
  hasParentheses: boolean;
  modifiers: ImpexModifier[];
  /** The whole descriptor, modifiers included. */
  fullSpan: Span;
  /** For a macro reference: its value read as a descriptor. Spans in it point at the reference. */
  expansion?: ImpexAttribute;
}

export interface ImpexColumn {
  /** 1-based; data row field `index` holds this column's value. */
  index: number;
  text: string;
  span: Span;
  attribute?: ImpexAttribute;
}

export interface ImpexHeader {
  mode: ImpexMode;
  modeSpan: Span;
  typeCode: string;
  typeSpan: Span;
  typeModifiers: ImpexModifier[];
  columns: ImpexColumn[];
  span: Span;
}

export interface ImpexField {
  /** 0 is the subtype field; the others line up with header column indexes. */
  index: number;
  /** Trimmed, with `""` unescaped in quoted fields. */
  value: string;
  span: Span;
  quoted: boolean;
}

export interface ImpexRow {
  fields: ImpexField[];
  span: Span;
}

export interface ImpexBlock {
  header: ImpexHeader;
  rows: ImpexRow[];
}

export interface ImpexMacro {
  name: string;
  /** Raw value, continuations removed. */
  value: string;
  nameSpan: Span;
  valueSpan: Span;
  span: Span;
}

export interface ImpexMacroUsage {
  /** The name of the macro it stands for: `country` in `$countryProductCatalog` when only `$country` is defined above. */
  name: string;
  /** `$` and the name, without the text after it. */
  span: Span;
  /** The definition in effect at the usage, if any. */
  definition?: ImpexMacro;
  where: 'header' | 'macro' | 'row';
}

export interface ImpexParseError {
  message: string;
  span: Span;
  /** For the quick fix. */
  data?: ProblemData;
}

export type ImpexScriptLanguage = 'beanshell' | 'groovy' | 'javascript';

/** `if:` … `endif:` wraps rows imported only when the condition holds; the others run around every row of the block. */
export type ImpexScriptMarker = 'beforeEach' | 'afterEach' | 'if' | 'beforeEach:end' | 'afterEach:end' | 'endif';

/**
 * A `#%` line, read as ImpEx's ScriptCodeLineFactory reads it (impexserver.jar, 2211): after
 * `#%`, an end marker alone (`endif:`, `beforeEach:end`, `afterEach:end`); else a language and `%`
 * right after `#%` (`groovy`, `beanshell` or `bsh`, `javascript` or `js`; BeanShell without
 * one), then maybe a marker (`beforeEach:`, `afterEach:` or `if:`, in any case), then the code.
 * The line is a cell like any other: unquoted it ends at the first `;`, quoted (`"#%…"`) it may
 * hold `;` and line breaks, with `""` for a quote. That's how ImpEx reads it with
 * `impex.legacy.scripting=false`; with the default `true` (the impex extension's
 * project.properties), ImpExReader runs every line as BeanShell and knows only `beforeEach:`,
 * `if:` and their ends, so a language and `afterEach:` are read here as written, for highlighting.
 */
export interface ImpexDirective extends Span {
  /** Undefined for an end marker, which runs nothing. */
  language?: ImpexScriptLanguage;
  languageSpan?: Span;
  marker?: ImpexScriptMarker;
  markerSpan?: Span;
  quoted: boolean;
  /** The code after the language and the marker: up to the closing quote of a quoted line, or the first `;` of another. */
  code: Span;
}

export interface ImpexDocument {
  text: string;
  lines: LineIndex;
  macros: ImpexMacro[];
  macroUsages: ImpexMacroUsage[];
  blocks: ImpexBlock[];
  /** Data rows with no header above them. */
  orphanRows: ImpexRow[];
  directives: ImpexDirective[];
  comments: Span[];
  userRights: Span[];
  errors: ImpexParseError[];
}

const HEADER = /^(INSERT_UPDATE|INSERT|UPDATE|REMOVE)[ \t]+(?=\S)/i;
const MACRO_DEFINITION = /^\$([A-Za-z_][\w-]*)[ \t]*=/;
const MACRO_USAGE = /\$(config-[\w.-]+|[A-Za-z_][\w-]*)/g;
const MAX_EXPANSION_DEPTH = 8;
/** What follows a comma that starts the next modifier: `key=` or a `$macro` standing for modifiers. */
const NEXT_MODIFIER = /^,[\s\\]*(?:[\w.-]+[ \t]*=|\$[\w-]+[\s\\]*(?:,|\]|$))/;

export function parseImpex(text: string): ImpexDocument {
  const doc: ImpexDocument = {
    text,
    lines: new LineIndex(text),
    macros: [],
    macroUsages: [],
    blocks: [],
    orphanRows: [],
    directives: [],
    comments: [],
    userRights: [],
    errors: [],
  };
  const length = text.length;
  // A byte order mark that came from disk (VS Code's documents have none).
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;

  const lineEnd = (from: number) => {
    const n = text.indexOf('\n', from);
    return n < 0 ? length : n;
  };
  /** End of the line's content, before `\r`. */
  const contentEnd = (from: number) => {
    const end = lineEnd(from);
    return end > from && text[end - 1] === '\r' ? end - 1 : end;
  };
  const nextLine = (from: number) => Math.min(lineEnd(from) + 1, length);
  /** End of a record that continues while lines end with `\`. */
  const continuedEnd = (from: number) => {
    let end = contentEnd(from);
    while (end > from && text[end - 1] === '\\' && lineEnd(from) < length) {
      from = nextLine(from);
      end = contentEnd(from);
    }
    return end;
  };
  /** End of a quoted text starting at `quote`; `""` is an escaped quote. Returns the index after the closing quote. */
  const closeQuote = (quote: number) => {
    for (let i = quote + 1; i < length; i++) {
      if (text[i] !== '"') continue;
      if (text[i + 1] === '"') {
        i++;
        continue;
      }
      return i + 1;
    }
    doc.errors.push({ message: 'Quote is never closed', span: { start: quote, end: quote + 1 } });
    return length;
  };

  while (pos < length) {
    let start = pos;
    while (start < length && (text[start] === ' ' || text[start] === '\t')) start++;
    const end = contentEnd(start);
    const line = text.slice(start, end);

    if (start >= end) {
      pos = nextLine(start);
    } else if (line.startsWith('#%')) {
      doc.directives.push(readDirective(text, start, end, false));
      pos = nextLine(start);
    } else if (line.startsWith('"#%')) {
      const close = closeQuote(start);
      doc.directives.push(readDirective(text, start, close, true));
      pos = nextLine(close - 1 < start ? start : close - 1);
    } else if (line.startsWith('#')) {
      doc.comments.push({ start, end });
      pos = nextLine(start);
    } else if (/^\$START_USERRIGHTS\b/.test(line)) {
      let cursor = nextLine(start);
      let blockEnd = end;
      let ended = false;
      while (cursor < length) {
        const lineStart = skipBlanks(text, cursor);
        const lineText = text.slice(lineStart, contentEnd(lineStart));
        blockEnd = contentEnd(lineStart);
        cursor = nextLine(lineStart);
        if (/^\$END_USERRIGHTS\b/.test(lineText)) {
          ended = true;
          break;
        }
      }
      // SAP's reader imports user rights only at $END_USERRIGHTS, and until then reads every
      // data row as a user rights line, also the rows of later headers.
      if (!ended) {
        doc.errors.push({
          message: '$START_USERRIGHTS has no $END_USERRIGHTS: none of these user rights are imported, and the rows below are read as user rights too',
          span: { start, end: start + '$START_USERRIGHTS'.length },
          data: { missing: '$END_USERRIGHTS' },
        });
      }
      doc.userRights.push({ start, end: blockEnd });
      pos = cursor;
    } else if (MACRO_DEFINITION.test(line)) {
      const m = MACRO_DEFINITION.exec(line)!;
      const recordEnd = continuedEnd(start);
      const valueStart = skipBlanks(text, start + m[0].length);
      const macro: ImpexMacro = {
        name: m[1]!,
        // Spreadsheet exports pad lines with ;;; — those aren't part of the value.
        value: text.slice(valueStart, recordEnd).replace(/\\\r?\n[ \t]*/g, '').replace(/[;\s]+$/, '').trim(),
        nameSpan: { start: start + 1, end: start + 1 + m[1]!.length },
        valueSpan: { start: valueStart, end: recordEnd },
        span: { start, end: recordEnd },
      };
      collectUsages(doc, valueStart, recordEnd, 'macro');
      doc.macros.push(macro);
      pos = nextLine(recordEnd > start ? recordEnd - 1 : start);
    } else if (HEADER.test(line)) {
      const recordEnd = continuedEnd(start);
      const header = parseHeader(doc, start, recordEnd);
      doc.blocks.push({ header, rows: [] });
      pos = nextLine(recordEnd > start ? recordEnd - 1 : start);
    } else {
      const { row, next } = parseRow(doc, start, closeQuote, contentEnd, nextLine);
      pos = next;
      // A row of only separators (;;;;) is a blank line padded by a spreadsheet export.
      if (row.fields.every((f) => !f.value && !f.quoted)) continue;
      const block = doc.blocks.at(-1);
      if (block) block.rows.push(row);
      else doc.orphanRows.push(row);
    }
  }
  // A file of rows only is the data of another file's header, read with
  // impex.includeExternalData; rows above the first header of a file that has headers aren't.
  if (doc.blocks.length > 0 && doc.orphanRows.length > 0) {
    for (const row of doc.orphanRows) doc.errors.push({ message: 'Data row without a header above it', span: row.span });
    doc.errors.sort((a, b) => a.span.start - b.span.start);
  }

  // Each usage stands for a macro defined above it; `$countryProductCatalog` may be `$country` and text.
  for (const usage of doc.macroUsages) {
    const definition = macroDefinitionFor(doc, usage.name, usage.span.start);
    if (!definition) continue;
    usage.definition = definition;
    if (definition.name.length < usage.name.length) {
      usage.name = definition.name;
      usage.span = { start: usage.span.start, end: usage.span.start + 1 + definition.name.length };
    }
  }
  for (const block of doc.blocks) {
    const header = block.header;
    header.typeModifiers = expandModifierMacros(doc, header.typeModifiers, header.span.start);
    for (const column of header.columns) {
      if (!column.attribute) continue;
      expand(doc, column.attribute, 0);
      expandModifiersIn(doc, column.attribute, header.span.start);
    }
  }
  return doc;
}

const END_MARKER = /^\s*(beforeEach:end|afterEach:end|endif:)\s*$/;
const LANGUAGE = /^(groovy|beanshell|bsh|javascript|js)%/;
const MARKER = /^\s*(beforeEach|afterEach|if):/i;
const LANGUAGES: Record<string, ImpexScriptLanguage> = { groovy: 'groovy', beanshell: 'beanshell', bsh: 'beanshell', javascript: 'javascript', js: 'javascript' };
const MARKERS: Record<string, ImpexScriptMarker> = { beforeeach: 'beforeEach', aftereach: 'afterEach', if: 'if' };

/** A `#%` line from `start` (at `#`, or at the quote) to `end` (after the closing quote). */
function readDirective(text: string, start: number, end: number, quoted: boolean): ImpexDirective {
  const contentStart = start + (quoted ? 3 : 2);
  // Without the closing quote (an unclosed one runs to the end); unquoted, up to the first ;.
  const semicolon = quoted ? -1 : text.indexOf(';', contentStart);
  const contentEnd = quoted ? (end > contentStart && text[end - 1] === '"' ? end - 1 : end) : semicolon >= 0 && semicolon < end ? semicolon : end;
  const content = text.slice(contentStart, contentEnd);
  const endMarker = END_MARKER.exec(content);
  if (endMarker) {
    const markerStart = contentStart + content.indexOf(endMarker[1]!);
    const marker = endMarker[1] === 'endif:' ? 'endif' : (endMarker[1] as ImpexScriptMarker);
    return { start, end, quoted, marker, markerSpan: { start: markerStart, end: markerStart + endMarker[1]!.length }, code: { start: contentEnd, end: contentEnd } };
  }
  const directive: ImpexDirective = { start, end, quoted, language: 'beanshell', code: { start: contentStart, end: contentEnd } };
  let at = contentStart;
  const language = LANGUAGE.exec(content);
  if (language) {
    directive.language = LANGUAGES[language[1]!]!;
    directive.languageSpan = { start: at, end: at + language[1]!.length };
    at += language[0].length;
  }
  const marker = MARKER.exec(text.slice(at, contentEnd));
  if (marker) {
    const markerStart = at + marker[0].length - marker[1]!.length - 1;
    directive.marker = MARKERS[marker[1]!.toLowerCase()]!;
    directive.markerSpan = { start: markerStart, end: markerStart + marker[1]!.length + 1 };
    at += marker[0].length;
  }
  directive.code = { start: at, end: contentEnd };
  return directive;
}

/** Replaces `[$u]`, a macro standing for modifiers (`$u=unique=true`), with the modifiers it stands for. */
function expandModifierMacros(doc: ImpexDocument, modifiers: ImpexModifier[], offset: number): ImpexModifier[] {
  if (!modifiers.some((m) => m.key.startsWith('$'))) return modifiers;
  return modifiers.flatMap((modifier) => {
    const name = /^\$([A-Za-z_][\w-]*)$/.exec(modifier.key)?.[1];
    if (!name || modifier.valueSpan.end > modifier.valueSpan.start || name.startsWith('config-')) return [modifier];
    const definition = macroDefinitionFor(doc, name, offset);
    if (!definition) return [modifier];
    const text = macroText(definition, name);
    const value = text.startsWith('[') ? text : `[${text}]`;
    const reader = new DescriptorReader({ ...doc, text: value, errors: [], macroUsages: [] }, value.length);
    return reader.modifierGroups().map((m) => ({ ...m, keySpan: modifier.keySpan, valueSpan: modifier.keySpan, fromMacro: definition.name }));
  });
}

function expandModifiersIn(doc: ImpexDocument, node: ImpexAttribute, offset: number): void {
  node.modifiers = expandModifierMacros(doc, node.modifiers, offset);
  for (const child of node.children) expandModifiersIn(doc, child, offset);
  if (node.expansion) expandModifiersIn(doc, node.expansion, offset);
}

function parseHeader(doc: ImpexDocument, start: number, end: number): ImpexHeader {
  const text = doc.text;
  const modeMatch = HEADER.exec(text.slice(start, end))!;
  const modeText = modeMatch[1]!;
  const modeSpan = { start, end: start + modeText.length };
  let i = skipBlanks(text, start + modeMatch[0].length);
  const typeStart = i;
  while (i < end && /[\w.$-]/.test(text[i]!)) i++;
  const typeSpan = { start: typeStart, end: i };
  const reader = new DescriptorReader(doc, end);
  reader.pos = i;
  const typeModifiers = reader.modifierGroups();
  collectUsages(doc, start, end, 'header');

  const columns: ImpexColumn[] = [];
  // Columns follow the type, separated by ; outside quotes, brackets and parentheses.
  let cursor = indexOfTopLevel(text, ';', reader.pos, end);
  let index = 1;
  while (cursor >= 0 && cursor < end) {
    const columnStart = cursor + 1;
    const next = indexOfTopLevel(text, ';', columnStart, end);
    const columnEnd = next < 0 ? end : next;
    const trimmed = trimSpan(text, columnStart, columnEnd);
    const column: ImpexColumn = { index, text: text.slice(trimmed.start, trimmed.end).replace(/\\\r?\n[ \t]*/g, ''), span: trimmed };
    if (trimmed.end > trimmed.start) {
      const descriptor = new DescriptorReader(doc, trimmed.end);
      descriptor.pos = trimmed.start;
      const attribute = descriptor.descriptor();
      if (attribute) column.attribute = attribute;
      if (descriptor.pos < trimmed.end && !/^[\s\\]*$/.test(text.slice(descriptor.pos, trimmed.end))) {
        doc.errors.push({ message: `Unexpected "${text.slice(descriptor.pos, Math.min(trimmed.end, descriptor.pos + 20))}"`, span: { start: descriptor.pos, end: trimmed.end } });
      }
    }
    columns.push(column);
    index++;
    cursor = next;
  }
  // Trailing ; (spreadsheet exports pad lines with them) leave empty columns; drop them.
  while (columns.length && !columns.at(-1)!.text) columns.pop();
  return {
    mode: modeText.toUpperCase() as ImpexMode,
    modeSpan,
    typeCode: text.slice(typeSpan.start, typeSpan.end),
    typeSpan,
    typeModifiers,
    columns,
    span: { start, end },
  };
}

/** Recursive descent over one column descriptor. */
class DescriptorReader {
  pos = 0;
  constructor(
    private readonly doc: ImpexDocument,
    private readonly end: number,
  ) {}

  private get text() {
    return this.doc.text;
  }

  private skip() {
    while (this.pos < this.end && /[\s\\]/.test(this.text[this.pos]!)) this.pos++;
  }

  private identifier(): Span {
    const start = this.pos;
    while (this.pos < this.end && /[\w-]/.test(this.text[this.pos]!)) this.pos++;
    return { start, end: this.pos };
  }

  descriptor(): ImpexAttribute | undefined {
    this.skip();
    const fullStart = this.pos;
    const c = this.text[this.pos];
    if (c === undefined || this.pos >= this.end) return undefined;
    let attribute: ImpexAttribute;
    if (c === '$') {
      this.pos++;
      const name = this.identifier();
      attribute = this.node(this.text.slice(name.start, name.end), 'macro', { start: name.start - 1, end: name.end }, fullStart);
    } else if (c === '@' || c === '&') {
      this.pos++;
      const name = this.identifier();
      attribute = this.node(this.text.slice(name.start, name.end), c === '@' ? 'special' : 'documentId', { start: name.start - 1, end: name.end }, fullStart);
    } else if (/[\w]/.test(c)) {
      let name = this.identifier();
      let typeQualifier: ImpexAttribute['typeQualifier'];
      let kind: ImpexAttribute['kind'] = 'attribute';
      let span = name;
      if (this.text[this.pos] === '.' && /[\w$]/.test(this.text[this.pos + 1] ?? '')) {
        // Type.qualifier or Type.$macro
        typeQualifier = { name: this.text.slice(name.start, name.end), span: name };
        this.pos++;
        if (this.text[this.pos] === '$') {
          this.pos++;
          kind = 'macro';
        }
        name = this.identifier();
        span = kind === 'macro' ? { start: name.start - 1, end: name.end } : name;
      }
      attribute = this.node(this.text.slice(name.start, name.end), kind, span, fullStart);
      if (typeQualifier) attribute.typeQualifier = typeQualifier;
    } else {
      return undefined;
    }
    // Modifiers may come before the parentheses too: unit[unique=true](code).
    const before = this.modifierGroups();
    this.skip();
    if (this.text[this.pos] === '(') {
      attribute.hasParentheses = true;
      this.pos++;
      for (;;) {
        this.skip();
        if (this.text[this.pos] === ')') {
          this.pos++;
          break;
        }
        const child = this.descriptor();
        if (child) attribute.children.push(child);
        this.skip();
        if (this.text[this.pos] === ',') {
          this.pos++;
          continue;
        }
        if (this.text[this.pos] === ')') {
          this.pos++;
          break;
        }
        this.doc.errors.push({ message: 'Missing ")"', span: { start: Math.min(this.pos, this.end), end: Math.min(this.pos + 1, this.end) } });
        break;
      }
    }
    attribute.modifiers = [...before, ...this.modifierGroups()];
    attribute.fullSpan = { start: fullStart, end: this.pos };
    return attribute;
  }

  /** Any number of `[key=value, …]` groups. */
  modifierGroups(): ImpexModifier[] {
    const modifiers: ImpexModifier[] = [];
    for (;;) {
      this.skip();
      if (this.text[this.pos] !== '[') return modifiers;
      this.pos++;
      for (;;) {
        this.skip();
        if (this.pos >= this.end) {
          this.doc.errors.push({ message: 'Missing "]"', span: { start: this.end - 1, end: this.end } });
          return modifiers;
        }
        if (this.text[this.pos] === ']') {
          this.pos++;
          break;
        }
        const keyStart = this.pos;
        while (this.pos < this.end && !/[=,\]]/.test(this.text[this.pos]!)) this.pos++;
        const keySpan = trimSpan(this.text, keyStart, this.pos);
        let valueSpan = { start: this.pos, end: this.pos };
        let value = '';
        if (this.text[this.pos] === '=') {
          this.pos++;
          this.skip();
          const quote = this.text[this.pos];
          if (quote === '"' || quote === "'") {
            // 'yyyy-MM-dd''T''HH:mm': a doubled quote is a quote.
            let stop = this.pos + 1;
            for (;;) {
              stop = this.text.indexOf(quote, stop);
              if (stop < 0 || stop >= this.end) {
                stop = this.end;
                break;
              }
              if (this.text[stop + 1] !== quote) break;
              stop += 2;
            }
            valueSpan = { start: this.pos + 1, end: stop };
            value = this.text.slice(valueSpan.start, valueSpan.end).replaceAll(quote + quote, quote);
            this.pos = Math.min(stop + 1, this.end);
          } else {
            // A comma ends the value only before the next key=… or $macro: [dateformat=MMM d, yyyy].
            const valueStart = this.pos;
            while (this.pos < this.end && this.text[this.pos] !== ']') {
              if (this.text[this.pos] === ',' && NEXT_MODIFIER.test(this.text.slice(this.pos, Math.min(this.end, this.pos + 200)))) break;
              this.pos++;
            }
            valueSpan = trimSpan(this.text, valueStart, this.pos);
            value = this.text.slice(valueSpan.start, valueSpan.end);
          }
        }
        if (keySpan.end > keySpan.start) {
          modifiers.push({ key: this.text.slice(keySpan.start, keySpan.end), keySpan, value, valueSpan });
        }
        this.skip();
        if (this.text[this.pos] === ',') this.pos++;
      }
    }
  }

  private node(name: string, kind: ImpexAttribute['kind'], span: Span, fullStart: number): ImpexAttribute {
    return { name, kind, span, children: [], hasParentheses: false, modifiers: [], fullSpan: { start: fullStart, end: span.end } };
  }
}

function parseRow(
  doc: ImpexDocument,
  start: number,
  closeQuote: (quote: number) => number,
  contentEnd: (from: number) => number,
  nextLine: (from: number) => number,
): { row: ImpexRow; next: number } {
  const text = doc.text;
  const fields: ImpexField[] = [];
  let pos = start;
  let lineStop = contentEnd(start);
  for (let index = 0; ; index++) {
    // Start of a field: skip blanks, but not past the line.
    let fieldStart = pos;
    while (fieldStart < lineStop && (text[fieldStart] === ' ' || text[fieldStart] === '\t')) fieldStart++;
    if (text[fieldStart] === '"') {
      const close = closeQuote(fieldStart);
      const value = text.slice(fieldStart + 1, Math.max(fieldStart + 1, close - 1)).replaceAll('""', '"');
      fields.push({ index, value, span: { start: fieldStart, end: close }, quoted: true });
      lineStop = contentEnd(close > 0 ? close - 1 : close);
      // Anything up to the next ; is ignored.
      const separator = text.indexOf(';', close);
      if (separator >= 0 && separator < lineStop) {
        pos = separator + 1;
        continue;
      }
      break;
    }
    let cursor = fieldStart;
    let value = '';
    for (;;) {
      const separator = text.indexOf(';', cursor);
      const stop = separator >= 0 && separator < lineStop ? separator : lineStop;
      const piece = text.slice(cursor, stop);
      if (stop === lineStop && piece.endsWith('\\') && lineStop < text.length) {
        // A \ at the end of the line continues the field on the next line.
        value += piece.slice(0, -1);
        cursor = nextLine(lineStop > 0 ? lineStop - 1 : lineStop);
        lineStop = contentEnd(cursor);
        continue;
      }
      value += piece;
      const span = trimSpan(text, fieldStart, stop);
      fields.push({ index, value: value.trim(), span: span.end >= span.start ? span : { start: stop, end: stop }, quoted: false });
      if (stop === lineStop) {
        pos = stop;
        break;
      }
      pos = stop + 1;
      break;
    }
    if (pos >= lineStop && text[pos] !== ';') break;
  }
  const end = lineStop;
  collectUsages(doc, start, end, 'row');
  return { row: { fields, span: { start, end } }, next: nextLine(end > start ? end - 1 : start) };
}

function collectUsages(doc: ImpexDocument, start: number, end: number, where: ImpexMacroUsage['where']): void {
  const slice = doc.text.slice(start, end);
  for (const m of slice.matchAll(MACRO_USAGE)) {
    const usageStart = start + m.index;
    doc.macroUsages.push({ name: m[1]!, span: { start: usageStart, end: usageStart + m[0].length }, where });
  }
}

/**
 * The macro that `$name` at `offset` stands for, as ImpExReader reads it (impexserver.jar, 2211):
 * it keeps the macros defined so far longest name first and replaces each one as plain text, so
 * with only `$country` defined, `$countryProductCatalog` is `$country` followed by
 * `ProductCatalog`. That's the latest definition of the longest defined name that `name` starts
 * with. It replaces the macros in a definition's value before it adds the definition, so only
 * definitions that end before `offset` count: `$a=$a-x` reads the `$a` defined above it.
 * `$config-` names are looked up whole.
 */
export function macroDefinitionFor(doc: ImpexDocument, name: string, offset: number): ImpexMacro | undefined {
  const whole = name.startsWith('config-');
  let found: ImpexMacro | undefined;
  for (const macro of doc.macros) {
    if (macro.span.end > offset) break;
    const fits = whole ? macro.name === name : name.startsWith(macro.name);
    if (fits && (!found || macro.name.length >= found.name.length)) found = macro;
  }
  return found;
}

/** What `$name` reads as: the value of the macro it stands for, then the rest of the name. */
export function macroText(definition: ImpexMacro, name: string): string {
  return definition.value + name.slice(definition.name.length);
}

/** Reads a macro reference's value as a descriptor; spans in the expansion point at the reference. */
function expand(doc: ImpexDocument, attribute: ImpexAttribute, depth: number): void {
  for (const child of attribute.children) expand(doc, child, depth);
  if (attribute.kind !== 'macro' || depth >= MAX_EXPANSION_DEPTH || attribute.name.startsWith('config-')) return;
  const definition = macroDefinitionFor(doc, attribute.name, attribute.span.start);
  if (!definition) return;
  const value = macroText(definition, attribute.name);
  const scratch: ImpexDocument = { ...doc, text: value, errors: [], macroUsages: [] };
  const reader = new DescriptorReader(scratch, value.length);
  const parsed = reader.descriptor();
  if (!parsed) return;
  // Nested macros in the value resolve against definitions above the reference.
  const relocate = (node: ImpexAttribute): ImpexAttribute => ({
    ...node,
    span: attribute.span,
    fullSpan: attribute.span,
    ...(node.typeQualifier ? { typeQualifier: { name: node.typeQualifier.name, span: attribute.span } } : {}),
    children: node.children.map(relocate),
    modifiers: node.modifiers.map((m) => ({ ...m, keySpan: attribute.span, valueSpan: attribute.span })),
  });
  const expansion = relocate(parsed);
  expandNested(doc, expansion, attribute.span.start, depth + 1);
  attribute.expansion = expansion;
}

function expandNested(doc: ImpexDocument, node: ImpexAttribute, offset: number, depth: number): void {
  for (const child of node.children) expandNested(doc, child, offset, depth);
  if (node.kind === 'macro' && depth < MAX_EXPANSION_DEPTH) {
    const synthetic = { ...node, span: { start: offset, end: node.span.end } };
    expand(doc, synthetic, depth);
    if (synthetic.expansion) node.expansion = synthetic.expansion;
  }
}

function skipBlanks(text: string, from: number): number {
  let i = from;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  return i;
}

function trimSpan(text: string, start: number, end: number): Span {
  let s = start;
  let e = end;
  while (s < e && /\s/.test(text[s]!)) s++;
  while (e > s && /\s/.test(text[e - 1]!)) e--;
  return { start: s, end: e };
}

/** The next `char` outside quotes, brackets and parentheses, or -1. */
function indexOfTopLevel(text: string, char: string, from: number, end: number): number {
  let depth = 0;
  let quote: string | undefined;
  for (let i = from; i < end; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = undefined;
      continue;
    }
    if (c === "'" || c === '"') {
      // Quotes only matter inside modifiers.
      if (depth > 0) quote = c;
    } else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth = Math.max(0, depth - 1);
    else if (c === char && depth === 0) return i;
  }
  return -1;
}
