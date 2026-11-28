// Document ids: `&name` columns give the items of their rows an id, and `&name` inside a
// reference column (`owner(&customer)`, `defaultPaymentAddress(&payAddress)`) refers to an item
// by it. What SAP's ImpEx does with them (DocumentIDRegistry, ImpExImportReader, Importer of
// impexserver.jar, 2211): each import has one registry, keyed by the name after `&` and then by
// the value, both case-sensitive; it lasts for all passes of the import, so a row that uses an id
// defined further down is put aside and imported in a later pass; data that a `#%` line includes
// is read into the same import. Another file imported on its own starts with an empty registry.
// The same id given to a second item fails that row ("already used for item with pk"); a value
// of `<ignore>` registers nothing.
import type { TypeIndex } from '../typeSystem/typeIndex';
import type { ImpexAttribute, ImpexColumn, ImpexDocument, ImpexField, ImpexHeader, ImpexRow, Span } from './parser';
import { effectiveModifiers, resolveColumn } from './resolve';

export interface DocumentIdColumn {
  qualifier: string;
  /** `&name` in the header. */
  span: Span;
  /** A column of its own defines ids; inside a reference it uses them. */
  role: 'definition' | 'use';
  header: ImpexHeader;
}

/** A value of a row that defines or uses an id. */
export interface DocumentIdValue {
  qualifier: string;
  value: string;
  span: Span;
  /** True when the span holds exactly the value, so it can be replaced (not quoted with `""`, not continued on the next line). */
  exact: boolean;
  role: 'definition' | 'use';
  row: ImpexRow;
}

export interface DocumentIds {
  columns: DocumentIdColumn[];
  definitions: DocumentIdValue[];
  uses: DocumentIdValue[];
}

const cache = new WeakMap<ImpexDocument, { types: TypeIndex | undefined; ids: DocumentIds }>();

/**
 * The document ids of a file. With the type index, a reference to a single item isn't split at
 * commas; without it, or when the attribute isn't known, it is, as for a collection.
 */
export function documentIds(doc: ImpexDocument, types?: TypeIndex): DocumentIds {
  const known = cache.get(doc);
  if (known && known.types === types) return known.ids;
  const ids: DocumentIds = { columns: [], definitions: [], uses: [] };
  // Most files have none: no & in any header or macro.
  const any = doc.macros.some((m) => m.value.includes('&')) || doc.blocks.some((b) => doc.text.slice(b.header.span.start, b.header.span.end).includes('&'));
  const blocks = any ? doc.blocks : [];
  for (const block of blocks) {
    const readers: { index: number; read: (field: ImpexField, row: ImpexRow) => void }[] = [];
    for (const column of block.header.columns) {
      const attribute = column.attribute;
      if (!attribute) continue;
      const top = attribute.kind === 'macro' ? attribute.expansion : attribute;
      if (top?.kind === 'documentId') {
        ids.columns.push({ qualifier: top.name, span: top.span, role: 'definition', header: block.header });
        readers.push({
          index: column.index,
          read: (field, row) => {
            const part = parts(doc, field, [field.value]).at(0);
            if (part && isId(part.value)) ids.definitions.push({ qualifier: top.name, ...part, role: 'definition', row });
          },
        });
        continue;
      }
      const leaves = leavesOf(attribute);
      const uses = leaves.map((leaf, i) => ({ leaf, i })).filter(({ leaf }) => leaf.kind === 'documentId');
      if (!uses.length) continue;
      for (const { leaf } of uses) ids.columns.push({ qualifier: leaf.name, span: leaf.span, role: 'use', header: block.header });
      const modifiers = effectiveModifiers(attribute);
      const modifier = (key: string) => modifiers.find((m) => m.key.toLowerCase() === key)?.value || undefined;
      const split = !types || isCollection(doc, types, block.header, column) !== false;
      const collectionDelimiter = modifier('collection-delimiter') ?? ',';
      const pathDelimiter = modifier('path-delimiter') ?? ':';
      readers.push({
        index: column.index,
        read: (field, row) => {
          const items = split ? field.value.split(collectionDelimiter) : [field.value];
          // Several attributes in the reference: the value holds one part for each, in order.
          const values = leaves.length > 1 ? items.flatMap((item) => {
            const pieces = item.split(pathDelimiter);
            return pieces.length === leaves.length ? uses.map(({ i }) => pieces[i]!) : [];
          }) : items;
          for (const part of parts(doc, field, values)) {
            if (isId(part.value)) ids.uses.push({ qualifier: uses[0]!.leaf.name, ...part, role: 'use', row });
          }
        },
      });
      // Two ids in one reference (rare): only the first is read.
    }
    if (!readers.length) continue;
    for (const row of block.rows) {
      for (const { index, read } of readers) {
        const field = row.fields.find((f) => f.index === index);
        if (field?.value) read(field, row);
      }
    }
  }
  cache.set(doc, { types, ids });
  return ids;
}

/** `<ignore>`, a macro or an empty part are no ids. */
const isId = (value: string) => value !== '' && value !== '<ignore>' && !value.includes('$');

/** The attributes at the ends of a reference, in the order its value lists them; through macros. */
function leavesOf(node: ImpexAttribute): ImpexAttribute[] {
  if (node.kind === 'macro') return node.expansion ? leavesOf(node.expansion) : [node];
  if (!node.children.length) return [node];
  return node.children.flatMap(leavesOf);
}

/** Whether the column's attribute holds several items; undefined when it isn't known. */
function isCollection(doc: ImpexDocument, types: TypeIndex, header: ImpexHeader, column: ImpexColumn): boolean | undefined {
  const resolved = resolveColumn(doc, types, header, column);
  const attribute = resolved.attribute;
  if (!attribute) return undefined;
  if (attribute.attribute.many) return true;
  const type = types.get(attribute.attribute.type);
  if (!type) return attribute.attribute.type.includes('Collection') || undefined;
  return type.kind === 'collection';
}

/**
 * Where the given parts of a field's value are, in order. Exact positions when the field's text
 * is its value (not quoted with doubled quotes, not continued); else the field's span.
 */
function parts(doc: ImpexDocument, field: ImpexField, values: string[]): Omit<DocumentIdValue, 'qualifier' | 'role' | 'row'>[] {
  const raw = doc.text.slice(field.span.start, field.span.end);
  const inner = field.quoted ? raw.slice(1, raw.endsWith('"') && raw.length > 1 ? -1 : undefined) : raw;
  const base = field.span.start + (field.quoted ? 1 : 0);
  const exact = inner.trim() === field.value;
  const lead = inner.length - inner.trimStart().length;
  let from = 0;
  return values.map((piece) => {
    const value = piece.trim();
    if (!exact) return { value, span: field.span, exact: false };
    const at = field.value.indexOf(value, from);
    if (at < 0) return { value, span: field.span, exact: false };
    from = at + value.length;
    const start = base + lead + at;
    return { value, span: { start, end: start + value.length }, exact: true };
  });
}

/** The values that define an id. */
export function definitionsOf(ids: DocumentIds, qualifier: string, value: string): DocumentIdValue[] {
  return ids.definitions.filter((d) => d.qualifier === qualifier && d.value === value);
}

/** The values that use an id. */
export function usesOf(ids: DocumentIds, qualifier: string, value: string): DocumentIdValue[] {
  return ids.uses.filter((u) => u.qualifier === qualifier && u.value === value);
}

export type DocumentIdTarget =
  | { kind: 'documentIdColumn'; qualifier: string; span: Span }
  | { kind: 'documentId'; qualifier: string; value: string; role: 'definition' | 'use'; exact: boolean; span: Span };

const covers = (span: Span, offset: number) => offset >= span.start && offset <= span.end;

/** The `&name` of a header, or a row's value that defines or uses an id, at an offset. */
export function documentIdAt(doc: ImpexDocument, offset: number, types?: TypeIndex): DocumentIdTarget | undefined {
  const ids = documentIds(doc, types);
  const column = ids.columns.find((c) => covers(c.span, offset));
  if (column) return { kind: 'documentIdColumn', qualifier: column.qualifier, span: column.span };
  const value = [...ids.definitions, ...ids.uses].find((v) => covers(v.span, offset));
  return value && { kind: 'documentId', qualifier: value.qualifier, value: value.value, role: value.role, exact: value.exact, span: value.span };
}
