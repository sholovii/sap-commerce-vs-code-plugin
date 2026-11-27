// Builds a FlexibleSearch query that finds the item a data row stands for: the row's unique
// columns (all of its columns when none is unique) become conditions, references subqueries.
import type { TypeIndex } from '../typeSystem/typeIndex';
import { effectiveModifiers, headerTypeCode, type ResolvedNode } from './analysis';
import { resolveColumn } from './navigation';
import type { ImpexAttribute, ImpexDocument, ImpexRow } from './parser';

export interface RowQuery {
  query: string;
  /** Code of the type searched. */
  type: string;
  /** 1-based line of the row. */
  line: number;
}

const NUMERIC_TYPES = /^(java\.lang\.)?(int|integer|long|short|byte|double|float)$|^java\.math\.big(decimal|integer)$/i;
const BOOLEAN_TYPES = /^(java\.lang\.)?boolean$/i;

export function rowToFlexibleSearch(doc: ImpexDocument, types: TypeIndex, offset: number, properties?: ReadonlyMap<string, string>): RowQuery | undefined {
  const block = doc.blocks.find((b) => b.rows.some((r) => offset >= r.span.start && offset <= r.span.end));
  const row = block?.rows.find((r) => offset >= r.span.start && offset <= r.span.end);
  if (!block || !row) return undefined;
  const header = block.header;
  const subtype = row.fields[0]?.value;
  const type = subtype || (headerTypeCode(doc, header) ?? header.typeCode);
  const substitute = (value: string) => substituteMacros(doc, value, row.span.start, properties);

  const columns = header.columns.filter((c) => c.attribute && c.attribute.kind !== 'special' && c.attribute.kind !== 'documentId');
  const unique = columns.filter((c) => isUnique(c.attribute!));
  const conditions: string[] = [];
  for (const column of unique.length ? unique : columns) {
    const value = valueOf(row, column.index, column.attribute!, substitute);
    if (value === undefined) continue;
    const condition = conditionFor(types, resolveColumn(doc, types, header, column), value, substitute);
    if (condition) conditions.push(condition);
  }
  const where = conditions.length ? `\nWHERE ${conditions.join('\n  AND ')}` : '';
  return { query: `SELECT {pk} FROM {${type}}${where}`, type, line: doc.lines.positionAt(row.span.start).line + 1 };
}

function isUnique(attribute: ImpexAttribute): boolean {
  return effectiveModifiers(attribute).some((m) => m.key.toLowerCase() === 'unique' && m.value.trim().toLowerCase() === 'true');
}

function modifier(node: ImpexAttribute, key: string): string | undefined {
  return effectiveModifiers(node).find((m) => m.key.toLowerCase() === key)?.value.trim();
}

/** The field's value, or the column's default when it's empty. */
function valueOf(row: ImpexRow, index: number, attribute: ImpexAttribute, substitute: (v: string) => string): string | undefined {
  const field = row.fields.find((f) => f.index === index);
  let value = field?.value ?? '';
  if (!value && !field?.quoted) value = modifier(attribute, 'default') ?? '';
  value = substitute(value);
  return value && value !== '<ignore>' ? value : undefined;
}

function conditionFor(types: TypeIndex, resolved: ResolvedNode, value: string, substitute: (v: string) => string): string | undefined {
  // A macro column is its value's descriptor; the modifiers written on the reference still count.
  if (resolved.node.kind === 'macro') return resolved.expansion && conditionFor(types, resolved.expansion, value, substitute);
  if (resolved.node.kind !== 'attribute') return undefined;
  const node = resolved.node;
  const lang = modifier(node, 'lang');
  const field = `{${node.name}${lang ? `[${substitute(lang)}]` : ''}}`;
  const children = resolved.children.length ? resolved.children : (resolved.expansion?.children ?? []);
  if (!children.length) return `${field} = ${literal(resolved.attribute?.attribute.type, value)}`;

  // A reference: the parts of the value, split by the path delimiter, go to the leaf attributes in order.
  const delimiter = modifier(node, 'path-delimiter') || ':';
  const leaves = children.map(leafCount);
  const total = leaves.reduce((a, b) => a + b, 0);
  const parts = value.split(delimiter);
  if (parts.length > total && total > 0) parts.splice(total - 1, parts.length, parts.slice(total - 1).join(delimiter));
  let at = 0;
  const inner: string[] = [];
  children.forEach((child, i) => {
    const slice = parts.slice(at, at + leaves[i]!);
    at += leaves[i]!;
    // A missing part takes the default of that attribute: version[default='Staged'].
    const part = slice.join(delimiter) || substitute(modifier(child.node, 'default') ?? '');
    if (!part) return;
    const condition = conditionFor(types, child, part, substitute);
    if (condition) inner.push(condition);
  });
  const target = resolved.valueType?.code ?? resolved.attribute?.attribute.type ?? 'Item';
  return `${field} IN ({{ SELECT {pk} FROM {${target}} WHERE ${inner.join(' AND ') || '1=1'} }})`;
}

function leafCount(resolved: ResolvedNode): number {
  const children = resolved.children.length ? resolved.children : (resolved.expansion?.children ?? []);
  return children.length ? children.reduce((n, c) => n + leafCount(c), 0) : 1;
}

function literal(type: string | undefined, value: string): string {
  if (type && BOOLEAN_TYPES.test(type) && /^(true|false)$/i.test(value)) return value.toLowerCase() === 'true' ? '1' : '0';
  if (type && NUMERIC_TYPES.test(type) && /^-?\d+(\.\d+)?$/.test(value)) return value;
  return `'${value.replaceAll("'", "''")}'`;
}

/** Replaces $macros with their values above `offset`, and $config- keys with properties. */
function substituteMacros(doc: ImpexDocument, value: string, offset: number, properties?: ReadonlyMap<string, string>): string {
  let result = value;
  for (let depth = 0; depth < 8 && result.includes('$'); depth++) {
    const next = result.replace(/\$(config-[\w.-]+|[A-Za-z_][\w-]*)/g, (whole, name: string) => {
      if (name.startsWith('config-')) return properties?.get(name.slice('config-'.length)) ?? whole;
      return doc.macros.filter((m) => m.name === name && m.span.start < offset).at(-1)?.value ?? whole;
    });
    if (next === result) break;
    result = next;
  }
  return result;
}
