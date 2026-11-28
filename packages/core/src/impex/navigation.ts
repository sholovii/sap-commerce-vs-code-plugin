// What the cursor is on in an ImpEx file, and where an ImpEx file uses types and attributes.
import type { TypeIndex } from '../typeSystem/typeIndex';
import { documentIdAt, type DocumentIdTarget } from './documentIds';
import type { ImpexDocument, ImpexHeader, ImpexMacro, ImpexModifier, Span } from './parser';
import { impexClassReferences, impexValueReferences } from './references';
import { headerTypeCode, resolveColumn, type ResolvedNode } from './resolve';

export { headerType, resolveColumn } from './resolve';

export type ImpexTarget =
  | { kind: 'mode'; header: ImpexHeader; span: Span }
  | { kind: 'type'; code: string; span: Span }
  | { kind: 'attribute'; resolved: ResolvedNode; qualifier: string; owner?: string; declaredOn?: string; span: Span }
  | { kind: 'modifier'; modifier: ImpexModifier; level: 'header' | 'attribute'; span: Span }
  /** `$name` where it's used or defined. `definition` is the one in effect there. */
  | { kind: 'macro'; name: string; definition?: ImpexMacro; isDefinition: boolean; span: Span }
  | { kind: 'config'; key: string; span: Span }
  /** `&name` in a header, or a row's value that defines or uses an id. */
  | DocumentIdTarget
  /** The class of a translator, cell decorator or processor. */
  | { kind: 'class'; className: string; span: Span }
  /** A ServicelayerJob's springId: a bean of the core context. */
  | { kind: 'bean'; name: string; span: Span }
  /** A Trigger's cronExpression. */
  | { kind: 'cron'; expression: string; span: Span };

const inside = (span: Span, offset: number) => offset >= span.start && offset <= span.end;

export function impexTargetAt(doc: ImpexDocument, types: TypeIndex, offset: number): ImpexTarget | undefined {
  for (const macro of doc.macros) {
    const span = { start: macro.nameSpan.start - 1, end: macro.nameSpan.end };
    if (inside(span, offset)) return { kind: 'macro', name: macro.name, definition: macro, isDefinition: true, span };
  }
  for (const usage of doc.macroUsages) {
    if (!inside(usage.span, offset)) continue;
    if (usage.name.startsWith('config-')) return { kind: 'config', key: usage.name.slice('config-'.length), span: usage.span };
    return { kind: 'macro', name: usage.name, ...(usage.definition ? { definition: usage.definition } : {}), isDefinition: false, span: usage.span };
  }
  const id = documentIdAt(doc, offset, types);
  if (id) return id;
  const header = doc.blocks.find((b) => inside(b.header.span, offset))?.header;
  if (!header) {
    // In a row: a bean name or a cron expression.
    const value = impexValueReferences(doc, types).find((r) => !r.viaMacro && inside(r.span, offset));
    if (!value) return undefined;
    return value.kind === 'bean' ? { kind: 'bean', name: value.value, span: value.span } : { kind: 'cron', expression: value.value, span: value.span };
  }
  const classReference = impexClassReferences(doc).find((r) => !r.viaMacro && inside(r.span, offset));
  if (classReference) return { kind: 'class', className: classReference.className, span: classReference.span };
  // A bean name or cron expression given as a column's default.
  const fallback = impexValueReferences(doc, types).find((r) => !r.viaMacro && inside(r.span, offset));
  if (fallback) return fallback.kind === 'bean' ? { kind: 'bean', name: fallback.value, span: fallback.span } : { kind: 'cron', expression: fallback.value, span: fallback.span };
  if (inside(header.modeSpan, offset)) return { kind: 'mode', header, span: header.modeSpan };
  if (inside(header.typeSpan, offset)) return { kind: 'type', code: header.typeCode, span: header.typeSpan };
  const typeModifier = header.typeModifiers.find((m) => !m.fromMacro && inside(m.keySpan, offset));
  if (typeModifier) return { kind: 'modifier', modifier: typeModifier, level: 'header', span: typeModifier.keySpan };
  const column = header.columns.find((c) => c.attribute && inside(c.span, offset));
  return column ? nodeTarget(resolveColumn(doc, types, header, column), offset) : undefined;
}

function nodeTarget(resolved: ResolvedNode, offset: number): ImpexTarget | undefined {
  const { node } = resolved;
  if (node.typeQualifier && inside(node.typeQualifier.span, offset)) return { kind: 'type', code: node.typeQualifier.name, span: node.typeQualifier.span };
  if (node.kind === 'attribute' && inside(node.span, offset)) {
    return {
      kind: 'attribute',
      resolved,
      qualifier: node.name,
      ...(resolved.owner ? { owner: resolved.owner.code } : {}),
      ...(resolved.attribute ? { declaredOn: resolved.attribute.declaredOn } : {}),
      span: node.span,
    };
  }
  const modifier = node.modifiers.find((m) => !m.fromMacro && inside(m.keySpan, offset));
  if (modifier) return { kind: 'modifier', modifier, level: 'attribute', span: modifier.keySpan };
  for (const child of resolved.children) {
    const target = nodeTarget(child, offset);
    if (target) return target;
  }
  return undefined;
}

// --- Usages ----------------------------------------------------------------------------

export interface ImpexUsage {
  kind: 'type' | 'attribute';
  /** Lower-case type code, or `declaredon.qualifier` (see attributeKey). */
  key: string;
  span: Span;
}

export const attributeKey = (declaredOn: string, qualifier: string): string => `${declaredOn}.${qualifier}`.toLowerCase();

/**
 * Types and attributes the headers use. Attributes are keyed by the type that declares them, so
 * `INSERT_UPDATE ShopProduct;code` counts as a use of Product.code. What a macro brings in is
 * reported at the macro reference.
 */
export function impexUsages(doc: ImpexDocument, types: TypeIndex): ImpexUsage[] {
  const usages: ImpexUsage[] = [];
  const seen = new Set<string>();
  const add = (kind: ImpexUsage['kind'], key: string, span: Span) => {
    const id = `${kind}:${key}:${span.start}`;
    if (seen.has(id)) return;
    seen.add(id);
    usages.push({ kind, key, span });
  };
  const walk = (resolved: ResolvedNode) => {
    const { node } = resolved;
    if (node.typeQualifier) add('type', node.typeQualifier.name.toLowerCase(), node.typeQualifier.span);
    if (resolved.attribute && node.kind !== 'macro') add('attribute', attributeKey(resolved.attribute.declaredOn, resolved.attribute.attribute.qualifier), node.span);
    if (resolved.expansion) walk(resolved.expansion);
    resolved.children.forEach(walk);
  };
  for (const { header } of doc.blocks) {
    const code = headerTypeCode(doc, header);
    if (code) add('type', code.toLowerCase(), header.typeSpan);
    for (const column of header.columns) if (column.attribute) walk(resolveColumn(doc, types, header, column));
  }
  return usages;
}

/** Usages of a macro definition in its document: references that see this definition. */
export function macroUsagesOf(doc: ImpexDocument, macro: ImpexMacro): Span[] {
  return doc.macroUsages.filter((u) => u.definition === macro).map((u) => u.span);
}
