// What can be completed at a cursor position in an ImpEx file.
import type { TypeIndex, TypeInfo } from '../typeSystem/typeIndex';
import { referencedType, type ResolvedNode } from './analysis';
import { headerType, resolveColumn } from './navigation';
import type { ImpexColumn, ImpexDocument, ImpexHeader, ImpexMacro, Span } from './parser';

export type ImpexCompletion =
  | { kind: 'mode'; span: Span }
  | { kind: 'type'; span: Span }
  /** `owner` is undefined when the type around the cursor isn't known. */
  | { kind: 'attribute'; owner?: TypeInfo; span: Span }
  | { kind: 'modifier'; level: 'header' | 'attribute'; span: Span }
  | { kind: 'modifierValue'; key: string; span: Span }
  /** `macros`: the definitions in effect at the cursor, one per name. */
  | { kind: 'macro'; macros: ImpexMacro[]; span: Span }
  | { kind: 'config'; span: Span }
  | { kind: 'value'; header: ImpexHeader; column: ImpexColumn; resolved: ResolvedNode; span: Span };

const WORD = /[\w.-]/;

export function impexCompletionAt(doc: ImpexDocument, types: TypeIndex, offset: number): ImpexCompletion | undefined {
  const text = doc.text;
  const lineStart = doc.lines.offsetAt({ line: doc.lines.positionAt(offset).line, character: 0 });
  const before = text.slice(lineStart, offset);
  if (/^\s*#/.test(before)) return undefined;

  const macro = /\$([\w.-]*)$/.exec(before);
  if (macro) {
    const span = { start: offset - macro[0].length, end: offset };
    if (macro[1]!.startsWith('config-')) return { kind: 'config', span };
    return { kind: 'macro', macros: macrosAt(doc, offset), span };
  }

  // "INSERT_UPDATE " isn't a header yet for the parser.
  const typeWord = /^\s*(?:INSERT_UPDATE|INSERT|UPDATE|REMOVE)[ \t]+([\w.]*)$/i.exec(before);
  if (typeWord) return { kind: 'type', span: { start: offset - typeWord[1]!.length, end: offset } };
  const header = doc.blocks.find((b) => offset >= b.header.span.start && offset <= b.header.span.end)?.header;
  if (header) return headerCompletion(doc, types, header, offset);
  if (/^[A-Za-z_]*$/.test(before)) return { kind: 'mode', span: { start: lineStart, end: offset } };
  return valueCompletion(doc, types, offset);
}

/** The latest definition of each macro above `offset`. */
export function macrosAt(doc: ImpexDocument, offset: number): ImpexMacro[] {
  const byName = new Map<string, ImpexMacro>();
  for (const macro of doc.macros) if (macro.span.end < offset) byName.set(macro.name, macro);
  return [...byName.values()];
}

function headerCompletion(doc: ImpexDocument, types: TypeIndex, header: ImpexHeader, offset: number): ImpexCompletion | undefined {
  const text = doc.text;
  const typed = text.slice(header.span.start, offset);
  if (/^[A-Za-z_]*$/.test(typed)) return { kind: 'mode', span: { start: header.span.start, end: offset } };

  // Walk the header from the type to the cursor: which column, which parentheses are open,
  // and whether the cursor is in a [modifier] key or value.
  let column = 0;
  let path: string[] = [];
  let word = '';
  let bracket: { keyStart: number; valueStart?: number; key?: string } | undefined;
  for (let i = header.typeSpan.end; i < offset; i++) {
    const c = text[i]!;
    if (bracket) {
      if (c === "'" || c === '"') {
        const close = text.indexOf(c, i + 1);
        if (close < 0 || close >= offset) return undefined;
        i = close;
      } else if (c === ']') bracket = undefined;
      else if (c === ',') bracket = { keyStart: i + 1 };
      else if (c === '=' && bracket.key === undefined) bracket = { ...bracket, key: text.slice(bracket.keyStart, i).trim(), valueStart: i + 1 };
      continue;
    }
    if (c === '[') bracket = { keyStart: i + 1 };
    else if (c === '(') {
      path.push(word);
      word = '';
    } else if (c === ')') {
      path.pop();
      word = '';
    } else if (c === ';') {
      column++;
      path = [];
      word = '';
    } else if (c === ',') word = '';
    else if (WORD.test(c) || c === '$' || c === '@' || c === '&') word = WORD.test(text[i - 1] ?? '') || /[$@&]/.test(text[i - 1] ?? '') ? word + c : c;
  }
  if (bracket) {
    const level = column === 0 ? 'header' : 'attribute';
    if (bracket.key !== undefined) return { kind: 'modifierValue', key: bracket.key, span: { start: skipBlanks(text, bracket.valueStart!, offset), end: offset } };
    return { kind: 'modifier', level, span: { start: skipBlanks(text, bracket.keyStart, offset), end: offset } };
  }
  if (column === 0) return undefined;
  const partial = /[\w.@&]*$/.exec(text.slice(header.typeSpan.end, offset))![0];
  if (/^[@&]/.test(partial)) return undefined;

  let owner = headerType(doc, types, header);
  for (const name of path) owner = owner && stepInto(types, owner, name);
  const dot = partial.lastIndexOf('.');
  if (dot >= 0) owner = types.get(partial.slice(0, dot));
  return { kind: 'attribute', ...(owner ? { owner } : {}), span: { start: offset - (partial.length - dot - 1), end: offset } };
}

/** The type `name(…)` looks up attributes on; `Type.qualifier` names the type first. */
function stepInto(types: TypeIndex, owner: TypeInfo, name: string): TypeInfo | undefined {
  if (name.startsWith('$') || name.startsWith('@') || !name) return undefined;
  const dot = name.lastIndexOf('.');
  const scope = dot >= 0 ? types.get(name.slice(0, dot)) : owner;
  return scope && referencedType(types, scope, name.slice(dot + 1));
}

function valueCompletion(doc: ImpexDocument, types: TypeIndex, offset: number): ImpexCompletion | undefined {
  const block = doc.blocks.filter((b) => b.header.span.end < offset).at(-1);
  const row = block?.rows.find((r) => offset >= r.span.start && offset <= r.span.end);
  if (!block || !row) return undefined;
  // Field index: separators outside quotes between the row start and the cursor.
  let index = 0;
  let fieldStart = row.span.start;
  let quoted = false;
  for (let i = row.span.start; i < offset; i++) {
    const c = doc.text[i];
    if (c === '"' && (quoted || doc.text.slice(fieldStart, i).trim() === '')) quoted = !quoted;
    else if (c === ';' && !quoted) {
      index++;
      fieldStart = i + 1;
    }
  }
  if (quoted) return undefined;
  const column = block.header.columns.find((c) => c.index === index);
  if (!column?.attribute) return undefined;
  return {
    kind: 'value',
    header: block.header,
    column,
    resolved: resolveColumn(doc, types, block.header, column),
    span: { start: skipBlanks(doc.text, fieldStart, offset), end: offset },
  };
}

function skipBlanks(text: string, from: number, limit: number): number {
  let i = from;
  while (i < limit && /\s/.test(text[i]!)) i++;
  return i;
}

// --- Reference text for completion and hover ---------------------------------------------

export const MODE_DOCS: Record<string, string> = {
  INSERT: 'Creates an item for every row. Fails on rows that match an existing item.',
  UPDATE: 'Changes existing items, found by the `[unique=true]` columns. Fails on rows that match nothing.',
  INSERT_UPDATE: 'Changes the item the `[unique=true]` columns match, or creates it.',
  REMOVE: 'Removes the items the `[unique=true]` columns match.',
};

export const MODIFIER_DOCS: Record<string, string> = {
  alias: 'Name of the column in exports.',
  allownull: 'Allows an empty value even for a mandatory attribute.',
  celldecorator: 'Class implementing `CSVCellDecorator` that rewrites the value before it is read.',
  'collection-delimiter': 'Separator between collection elements. Default `,`.',
  dateformat: 'Date pattern of the values, as in `java.text.SimpleDateFormat`.',
  default: 'Value used when the field is empty.',
  forcewrite: 'Writes the attribute even if it is read-only (initial only).',
  ignorekeycase: 'Matches unique values case-insensitively.',
  ignorenull: 'Skips empty values in collections instead of failing.',
  'key2value-delimiter': 'Separator between key and value of a map entry. Default `->`.',
  lang: 'Language of a localized attribute, as an ISO code.',
  'map-delimiter': 'Separator between map entries. Default `;`.',
  mode: 'For collections: `append` adds, `remove` removes, `replace` (default) replaces the elements; `merge` for maps.',
  numberformat: 'Number pattern of the values, as in `java.text.DecimalFormat`.',
  'path-delimiter': 'Separator inside a composite value of a reference. Default `:`.',
  pkfromexternalimportkey: 'Takes the item PK from the external import key.',
  pos: 'Position of the value in the data row, if it differs from the column position.',
  'query-chunk-size': 'Number of values resolved per query when resolving collection references.',
  sourcesystemid: 'Source system the external keys come from.',
  translator: 'Class implementing `AbstractValueTranslator` (or a special translator) that reads the value.',
  unique: 'The column is part of the key that finds existing items.',
  unlessexisting: 'Keeps the existing value.',
  virtual: 'The column is not an attribute; use it with `default` to pass a constant to a translator.',
  batchmode: 'UPDATE and REMOVE apply to every item the unique columns match, not just one.',
  cacheunique: 'Caches the unique-key lookups of this header.',
  processor: 'Class implementing `ImportProcessor` that processes the rows.',
  'impex.legacy.mode': 'Writes through the Jalo layer instead of the service layer.',
  parallel: 'Imports the rows of this header in parallel.',
  'sld.enabled': 'Writes through the service layer direct persistence.',
  'disable.interceptor.beans': 'Interceptor beans to skip, comma-separated.',
  'disable.interceptor.types': 'Interceptor kinds to skip, such as `validate`.',
  'disable.uniqueattributesvalidator.for.types': 'Types for which the unique attributes check is skipped.',
};
