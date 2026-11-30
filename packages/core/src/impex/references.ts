// What ImpEx files name beyond types and attributes: classes (the `translator` and
// `cellDecorator` of a column, the `processor` of a header), Spring beans (the `springId` of a
// ServicelayerJob and its subtypes, which the job looks up in the core context when it runs:
// `Registry.getApplicationContext().getBean(springId)` in ServicelayerJob of processingserver.jar)
// and a Trigger's `cronExpression`. Values given by a macro are read from the macro; an empty
// value takes the column's `default=`.
import type { TypeIndex } from '../typeSystem/typeIndex';
import { macroDefinitionFor, macroText, type ImpexColumn, type ImpexDocument, type ImpexHeader, type ImpexModifier, type Span } from './parser';
import { effectiveModifiers, headerTypeCode } from './resolve';

export interface ImpexClassReference {
  className: string;
  /** The value; for a value given by a macro (or a macro standing for modifiers), the macro's reference. */
  span: Span;
  /** `translator`, `cellDecorator` or `processor`, as written. */
  modifier: string;
  /** Set when the name comes from a macro: then only checked, not a target. */
  viaMacro?: boolean;
}

export interface ImpexValueReference {
  kind: 'bean' | 'cron';
  value: string;
  span: Span;
  /** Set when the value comes from a macro, written elsewhere. */
  viaMacro?: boolean;
  /** A column's default that no row takes: not checked. */
  unusedDefault?: boolean;
  /** In a REMOVE header, where the value only finds the item: not checked. */
  removed?: boolean;
}

const CLASS_MODIFIERS = new Set(['translator', 'celldecorator']);
const JAVA_CLASS = /^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/;

const classCache = new WeakMap<ImpexDocument, ImpexClassReference[]>();
const valueCache = new WeakMap<ImpexDocument, { types: TypeIndex; refs: ImpexValueReference[] }>();

/** The value of a modifier, or what the macro it consists of reads as (`[translator=$translator]`). */
function modifierValue(doc: ImpexDocument, modifier: ImpexModifier, offset: number): { value: string; viaMacro: boolean } {
  const value = modifier.value.trim();
  const name = /^\$([A-Za-z_][\w-]*)$/.exec(value)?.[1];
  if (!name || name.startsWith('config-')) return { value, viaMacro: Boolean(modifier.fromMacro) };
  const definition = macroDefinitionFor(doc, name, offset);
  return { value: definition ? macroText(definition, name).trim() : value, viaMacro: true };
}

export function impexClassReferences(doc: ImpexDocument): ImpexClassReference[] {
  const known = classCache.get(doc);
  if (known) return known;
  const refs: ImpexClassReference[] = [];
  const add = (modifier: ImpexModifier, offset: number) => {
    const { value, viaMacro } = modifierValue(doc, modifier, offset);
    if (!JAVA_CLASS.test(value)) return;
    refs.push({ className: value, span: modifier.valueSpan.end > modifier.valueSpan.start ? modifier.valueSpan : modifier.keySpan, modifier: modifier.key, ...(viaMacro ? { viaMacro } : {}) });
  };
  for (const { header } of doc.blocks) {
    for (const modifier of header.typeModifiers) if (modifier.key.toLowerCase() === 'processor') add(modifier, header.span.start);
    for (const column of header.columns) {
      if (!column.attribute) continue;
      // The column's own modifiers, those of its macro, and those inside the reference.
      const walk = (node: NonNullable<ImpexColumn['attribute']>) => {
        for (const modifier of node.modifiers) if (CLASS_MODIFIERS.has(modifier.key.toLowerCase())) add(modifier, header.span.start);
        if (node.expansion) walk(node.expansion);
        node.children.forEach(walk);
      };
      walk(column.attribute);
    }
  }
  classCache.set(doc, refs);
  return refs;
}

/** Whether the header's type is `code` or a subtype of it; without the type in the index, by its name. */
function isOfType(types: TypeIndex, typeCode: string, code: string): boolean | undefined {
  const type = types.get(typeCode);
  if (!type) return undefined;
  if (type.code.toLowerCase() === code.toLowerCase()) return true;
  return types.superTypes(type.code).some((t) => t.code.toLowerCase() === code.toLowerCase());
}

function columnNamed(doc: ImpexDocument, header: ImpexHeader, name: string): ImpexColumn | undefined {
  return header.columns.find((c) => {
    const node = c.attribute?.kind === 'macro' ? c.attribute.expansion : c.attribute;
    return node?.kind === 'attribute' && !node.typeQualifier && !node.hasParentheses && node.name.toLowerCase() === name.toLowerCase();
  });
}

/**
 * The bean names of `springId` columns of ServicelayerJob headers (and its subtypes), and the
 * cron expressions of Trigger headers. A header whose type the index doesn't know is read by the
 * column's name alone.
 */
export function impexValueReferences(doc: ImpexDocument, types: TypeIndex): ImpexValueReference[] {
  const known = valueCache.get(doc);
  if (known && known.types === types) return known.refs;
  const refs: ImpexValueReference[] = [];
  for (const block of doc.blocks) {
    const typeCode = headerTypeCode(doc, block.header);
    if (!typeCode) continue;
    for (const [kind, type, attribute] of [
      ['bean', 'ServicelayerJob', 'springId'],
      ['cron', 'Trigger', 'cronExpression'],
    ] as const) {
      if (isOfType(types, typeCode, type) === false) continue;
      const column = columnNamed(doc, block.header, attribute);
      if (!column?.attribute) continue;
      const fallback = effectiveModifiers(column.attribute).find((m) => m.key.toLowerCase() === 'default');
      let defaultUsed = false;
      const removed = block.header.mode === 'REMOVE' ? { removed: true } : {};
      for (const row of block.rows) {
        const field = row.fields.find((f) => f.index === column.index);
        const written = field?.value.trim() ?? '';
        if (!written) {
          defaultUsed = true;
          continue;
        }
        if (written === '<ignore>') continue;
        const name = /^\$([A-Za-z_][\w-]*)$/.exec(written)?.[1];
        if (name && !name.startsWith('config-')) {
          const definition = doc.macros.filter((m) => m.name === name && m.span.start < row.span.start).at(-1);
          if (definition) refs.push({ kind, value: definition.value.trim(), span: field!.span, viaMacro: true, ...removed });
          continue;
        }
        if (written.includes('$')) continue;
        // A quoted value's span has its quotes; the value is inside.
        const span = field!.quoted ? { start: field!.span.start + 1, end: Math.max(field!.span.start + 1, field!.span.end - 1) } : field!.span;
        refs.push({ kind, value: written, span, ...removed });
      }
      // The default, where it's written, once for the rows that take it.
      if (fallback && !fallback.fromMacro) {
        const { value, viaMacro } = modifierValue(doc, fallback, block.header.span.start);
        if (value && !value.includes('$')) refs.push({ kind, value, span: fallback.valueSpan, ...(viaMacro ? { viaMacro } : {}), ...(defaultUsed ? {} : { unusedDefault: true }), ...removed });
      }
    }
  }
  valueCache.set(doc, { types, refs });
  return refs;
}
