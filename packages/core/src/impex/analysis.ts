// What the parts of an ImpEx header mean in the type system, and what's wrong with them.
import type { ProblemData } from '../checks';
import type { InheritedAttribute, TypeIndex, TypeInfo } from '../typeSystem/typeIndex';
import type { ImpexAttribute, ImpexBlock, ImpexDocument, ImpexHeader, ImpexModifier, Span } from './parser';

export interface ResolvedNode {
  node: ImpexAttribute;
  /** The type the attribute is looked up on. */
  owner?: TypeInfo;
  attribute?: InheritedAttribute;
  /** The type a reference points to, for its sub-attributes: element type of a collection, a relation end, … */
  valueType?: TypeInfo;
  children: ResolvedNode[];
  /** For a macro reference: its value, resolved. */
  expansion?: ResolvedNode;
}

/**
 * Resolves a header column's descriptor tree (macros expanded) against the header's type. A
 * column of the header itself may name an attribute that only subtypes have: SAP's ImpEx
 * enables it for the rows of those subtypes.
 */
export function resolveAttribute(types: TypeIndex, node: ImpexAttribute, owner: TypeInfo | undefined, headerColumn = false): ResolvedNode {
  if (node.kind === 'macro') {
    const scope = node.typeQualifier ? types.get(node.typeQualifier.name) : owner;
    if (!node.expansion) return { node, ...(scope ? { owner: scope } : {}), children: [] };
    const expansion = resolveAttribute(types, node.expansion, scope, headerColumn && !node.typeQualifier);
    return {
      node,
      ...(scope ? { owner: scope } : {}),
      ...(expansion.attribute ? { attribute: expansion.attribute } : {}),
      ...(expansion.valueType ? { valueType: expansion.valueType } : {}),
      expansion,
      children: node.children.map((c) => resolveAttribute(types, c, expansion.valueType)),
    };
  }
  if (node.kind !== 'attribute') return { node, children: [] };
  const scope = node.typeQualifier ? types.get(node.typeQualifier.name) : owner;
  let attribute = scope ? types.findAttribute(scope.code, node.name) : undefined;
  let declaringType = scope;
  if (!attribute && scope && headerColumn && !node.typeQualifier) {
    const inSubtype = types.findAttributeInSubtypes(scope.code, node.name);
    if (inSubtype) ({ attribute, type: declaringType } = inSubtype);
  }
  const valueType = declaringType ? valueTypeOf(types, declaringType, node.name, attribute) : undefined;
  return {
    node,
    ...(scope ? { owner: scope } : {}),
    ...(attribute ? { attribute } : {}),
    ...(valueType ? { valueType } : {}),
    children: node.children.map((c) => resolveAttribute(types, c, valueType)),
  };
}

/** The type whose attributes `qualifier(…)` looks up: the item an attribute refers to, a collection's element, a relation end. */
export function referencedType(types: TypeIndex, owner: TypeInfo, qualifier: string): TypeInfo | undefined {
  return valueTypeOf(types, owner, qualifier, types.findAttribute(owner.code, qualifier));
}

function valueTypeOf(types: TypeIndex, owner: TypeInfo, qualifier: string, found: InheritedAttribute | undefined): TypeInfo | undefined {
  // source and target of a relation point to its ends, not to Item.
  const relation = owner.creator?.relation;
  if (relation && ['source', 'target'].includes(qualifier.toLowerCase())) return types.get(qualifier.toLowerCase() === 'source' ? relation.source.type : relation.target.type);
  if (!found) return undefined;
  let type = types.get(found.attribute.type);
  for (let i = 0; i < 3 && type?.kind === 'collection' && type.creator?.elementType; i++) type = types.get(type.creator.elementType);
  // Maps (key,value) and atomic values have no attributes to look up.
  return type && (type.kind === 'map' || type.kind === 'atomic') ? undefined : type;
}

/** True when the type and all its supertypes are declared, so a missing attribute is really missing. */
export function isFullyKnown(types: TypeIndex, type: TypeInfo): boolean {
  if (!type.creator) return false;
  let last: TypeInfo = type;
  for (const supertype of types.superTypes(type.code)) {
    if (!supertype.creator) return false;
    last = supertype;
  }
  // The chain must end at Item: an enum or relation whose EnumerationValue or Link isn't indexed isn't known.
  return !last.extends && last.kind === 'item';
}

export function isLocalized(types: TypeIndex, attribute: InheritedAttribute | undefined): boolean {
  if (!attribute) return false;
  if (attribute.attribute.type.startsWith('localized:')) return true;
  const type = types.get(attribute.attribute.type);
  return type?.kind === 'map' && type.creator?.argumentType?.toLowerCase() === 'language';
}

// --- Validation ------------------------------------------------------------------------

export type ImpexProblemCode =
  | 'syntax'
  | 'unknown-type'
  | 'type-case'
  | 'unknown-attribute'
  | 'attribute-case'
  | 'unknown-macro'
  | 'unused-macro'
  | 'unknown-modifier'
  | 'invalid-modifier-value'
  | 'lang-not-localized'
  | 'unknown-config-property'
  | 'too-many-values'
  | 'missing-unique'
  | 'unknown-enum-value';

export interface ImpexProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: ImpexProblemCode;
  message: string;
  span: Span;
  /** Shown faded, like unused code. */
  unnecessary?: boolean;
  /** For the quick fix: the type of an unknown attribute, the enum of a value, what's missing. */
  data?: ProblemData;
}

export interface ValidationContext {
  types: TypeIndex;
  /** Property keys from project.properties and local.properties; undefined skips the $config- check. */
  propertyKeys?: ReadonlySet<string>;
  /** Without the platform, platform types are unknown; don't report them. */
  platformInstalled: boolean;
}

const BOOLEAN_MODIFIERS = new Set(['unique', 'allownull', 'forcewrite', 'ignorenull', 'ignorekeycase', 'virtual', 'batchmode', 'cacheunique', 'impex.legacy.mode', 'sld.enabled', 'parallel']);
// From ImpExConstants.Syntax.Modifier (impexserver.jar, 2211) and the interceptor switches of the
// header. sourceSystemId and pkFromExternalImportKey are accepted on both levels.
export const ATTRIBUTE_MODIFIERS = [
  'alias', 'allownull', 'cellDecorator', 'collection-delimiter', 'dateformat', 'default', 'forceWrite', 'ignoreKeyCase', 'ignorenull',
  'key2value-delimiter', 'lang', 'map-delimiter', 'mode', 'numberformat', 'path-delimiter', 'pkFromExternalImportKey', 'pos',
  'query-chunk-size', 'sourceSystemId', 'translator', 'unique', 'unlessExisting', 'virtual',
];
export const TYPE_MODIFIERS = [
  'batchmode', 'cacheUnique', 'processor', 'impex.legacy.mode', 'parallel', 'pkFromExternalImportKey', 'sld.enabled', 'sourceSystemId',
  'disable.interceptor.beans', 'disable.interceptor.types', 'disable.UniqueAttributesValidator.for.types',
];
export const MODE_VALUES = ['append', 'remove', 'replace', 'merge'];
const ATTRIBUTE_MODIFIER_SET = new Set(ATTRIBUTE_MODIFIERS.map((m) => m.toLowerCase()));
const TYPE_MODIFIER_SET = new Set(TYPE_MODIFIERS.map((m) => m.toLowerCase()));

export function validateImpex(doc: ImpexDocument, context: ValidationContext): ImpexProblem[] {
  const problems: ImpexProblem[] = doc.errors.map((e) => ({ severity: 'error', code: 'syntax', message: e.message, span: e.span, ...(e.data ? { data: e.data } : {}) }));
  const { types } = context;
  const unknownSeverity = context.platformInstalled ? 'error' : 'info';

  for (const block of doc.blocks) {
    const header = block.header;
    const typeCode = headerTypeCode(doc, header);
    const type = typeCode ? types.get(typeCode) : undefined;
    if (!typeCode) {
      // INSERT_UPDATE $type with $type undefined: reported as an unknown macro.
    } else if (!type || (!type.creator && type.declarations.length === 0)) {
      if (context.platformInstalled) problems.push({ severity: 'error', code: 'unknown-type', message: `Unknown type "${typeCode}"`, span: header.typeSpan });
    } else if (type.code !== typeCode) {
      problems.push({ severity: 'hint', code: 'type-case', message: `Type is declared as "${type.code}"`, span: header.typeSpan });
    }
    checkModifiers(problems, header.typeModifiers, TYPE_MODIFIER_SET, 'header');

    let hasUnique = false;
    let uncertainUnique = false;
    const enumColumns: { index: number; check: EnumColumn }[] = [];
    for (const column of header.columns) {
      if (!column.attribute) continue;
      const resolved = resolveAttribute(types, column.attribute, type, true);
      checkNode(problems, resolved, context, unknownSeverity);
      const check = enumColumn(types, resolved);
      if (check) enumColumns.push({ index: column.index, check });
      const modifiers = effectiveModifiers(column.attribute);
      if (modifiers.some((m) => m.key.toLowerCase() === 'unique' && m.value.toLowerCase() === 'true')) hasUnique = true;
      // $col or [$u] that isn't defined here may well be unique.
      if ((column.attribute.kind === 'macro' && !column.attribute.expansion) || modifiers.some((m) => m.key.startsWith('$'))) uncertainUnique = true;
    }
    if (header.mode !== 'INSERT' && !hasUnique && !uncertainUnique && header.columns.length > 0 && !header.typeModifiers.some((m) => m.key.toLowerCase() === 'processor')) {
      problems.push({
        severity: header.mode === 'INSERT_UPDATE' ? 'info' : 'warning',
        code: 'missing-unique',
        message: `No column has [unique=true], so ${header.mode} can't match existing items`,
        span: header.modeSpan,
      });
    }
    checkRows(problems, block);
    checkEnumValues(problems, block, enumColumns);
  }

  // Macros: unknown ones in headers and macro values, unused definitions.
  const used = new Set<string>();
  for (const usage of doc.macroUsages) {
    if (usage.definition) used.add(usage.definition.name);
    if (usage.name.startsWith('config-')) {
      const key = usage.name.slice('config-'.length);
      if (context.propertyKeys && !context.propertyKeys.has(key)) {
        problems.push({ severity: 'info', code: 'unknown-config-property', message: `"${key}" isn't in any project.properties or local.properties`, span: usage.span });
      }
    } else if (!usage.definition && usage.where !== 'row') {
      problems.push({ severity: 'warning', code: 'unknown-macro', message: `Macro $${usage.name} isn't defined above in this file`, span: usage.span });
    }
  }
  for (const macro of doc.macros) {
    const later = doc.macros.some((m) => m !== macro && m.name === macro.name && m.span.start > macro.span.start);
    if (!used.has(macro.name) && !later) {
      problems.push({ severity: 'hint', code: 'unused-macro', message: `Macro $${macro.name} is never used`, span: macro.nameSpan, unnecessary: true });
    }
  }
  return problems;
}

function checkNode(
  problems: ImpexProblem[],
  resolved: ResolvedNode,
  context: ValidationContext,
  unknownSeverity: ImpexProblem['severity'],
  inExpansion = false,
): void {
  const { node } = resolved;
  if (node.kind === 'attribute') {
    const virtual = node.modifiers.some((m) => m.key.toLowerCase() === 'virtual' && m.value.toLowerCase() === 'true');
    const owner = resolved.owner;
    if (!resolved.attribute && owner && !virtual && isFullyKnown(context.types, owner) && !isRelationEnd(owner, node.name)) {
      const where = inExpansion ? ' (from the macro)' : '';
      problems.push({ severity: unknownSeverity, code: 'unknown-attribute', message: `"${node.name}" isn't an attribute of ${owner.code} or its supertypes${where}`, span: node.span, data: { owner: owner.code } });
    } else if (!inExpansion && resolved.attribute && resolved.attribute.attribute.qualifier !== node.name && node.name.toLowerCase() === resolved.attribute.attribute.qualifier.toLowerCase()) {
      problems.push({ severity: 'hint', code: 'attribute-case', message: `Attribute is declared as "${resolved.attribute.attribute.qualifier}"`, span: node.span });
    }
    if (!inExpansion && node.typeQualifier && context.platformInstalled && !context.types.get(node.typeQualifier.name)) {
      problems.push({ severity: 'error', code: 'unknown-type', message: `Unknown type "${node.typeQualifier.name}"`, span: node.typeQualifier.span });
    }
    const lang = node.modifiers.find((m) => m.key.toLowerCase() === 'lang');
    if (!inExpansion && lang && resolved.attribute && !isLocalized(context.types, resolved.attribute)) {
      problems.push({ severity: 'warning', code: 'lang-not-localized', message: `${resolved.attribute.declaredOn}.${resolved.attribute.attribute.qualifier} isn't localized`, span: lang.keySpan });
    }
  }
  // Modifiers are checked where they're written: in this file, not inside a macro's value. @columns
  // and columns with a translator or cell decorator also take that class's own modifiers.
  const anyKey = node.kind === 'special' || node.modifiers.some((m) => ['translator', 'celldecorator'].includes(m.key.toLowerCase()));
  if (!inExpansion) checkModifiers(problems, node.modifiers, ATTRIBUTE_MODIFIER_SET, 'attribute', anyKey);
  if (resolved.expansion) checkNode(problems, resolved.expansion, context, unknownSeverity, true);
  for (const child of resolved.children) checkNode(problems, child, context, unknownSeverity, inExpansion);
}

function isRelationEnd(owner: TypeInfo, name: string): boolean {
  return Boolean(owner.creator?.relation) && ['source', 'target', 'language', 'qualifier', 'sequencenumber', 'reversesequencenumber'].includes(name.toLowerCase());
}

function checkModifiers(problems: ImpexProblem[], modifiers: ImpexModifier[], known: Set<string>, level: 'header' | 'attribute', anyKey = false): void {
  for (const modifier of modifiers) {
    const key = modifier.key.toLowerCase();
    // [$u] with $u undefined is reported as an unknown macro; modifiers from a macro aren't written here.
    if (key.startsWith('$') || modifier.fromMacro) continue;
    if (!known.has(key)) {
      if (anyKey) continue;
      const other = level === 'attribute' ? TYPE_MODIFIER_SET : ATTRIBUTE_MODIFIER_SET;
      const hint = other.has(key) ? ` (it's a ${level === 'attribute' ? 'header' : 'column'} modifier)` : '';
      problems.push({ severity: 'warning', code: 'unknown-modifier', message: `Unknown ${level === 'header' ? 'header' : 'column'} modifier "${modifier.key}"${hint}`, span: modifier.keySpan });
      continue;
    }
    const value = modifier.value.trim();
    if (value.includes('$')) continue;
    if (BOOLEAN_MODIFIERS.has(key) && !/^(true|false)$/i.test(value)) {
      problems.push({ severity: 'warning', code: 'invalid-modifier-value', message: `${modifier.key} is true or false, not "${value}"`, span: modifier.valueSpan });
    } else if (key === 'mode' && !MODE_VALUES.includes(value.toLowerCase())) {
      problems.push({ severity: 'warning', code: 'invalid-modifier-value', message: `mode is ${MODE_VALUES.join(', ')}, not "${value}"`, span: modifier.valueSpan });
    }
  }
}

function checkRows(problems: ImpexProblem[], block: ImpexBlock): void {
  const columns = block.header.columns.length;
  for (const row of block.rows) {
    // Count up to the last non-empty value: trailing ; are harmless.
    let last = row.fields.length - 1;
    while (last > 0 && !row.fields[last]!.value && !row.fields[last]!.quoted) last--;
    if (last > columns) {
      const extra = row.fields[columns + 1]!;
      problems.push({
        severity: 'warning',
        code: 'too-many-values',
        message: `${last} values for ${columns} column${columns === 1 ? '' : 's'}; the extra ones are ignored`,
        span: { start: extra.span.start, end: row.fields[last]!.span.end },
      });
    }
  }
}

/** Modifiers of a column, including those in a macro's value it refers to. */
export function effectiveModifiers(node: ImpexAttribute): ImpexModifier[] {
  return [...node.modifiers, ...(node.expansion ? effectiveModifiers(node.expansion) : [])];
}

/** The header's type code, read from the macro if the header names one (INSERT_UPDATE $type). */
export function headerTypeCode(doc: ImpexDocument, header: ImpexHeader): string | undefined {
  if (!header.typeCode.startsWith('$')) return header.typeCode;
  const name = header.typeCode.slice(1);
  const definition = doc.macros.filter((m) => m.name === name && m.span.start < header.span.start).at(-1);
  return definition?.value.trim() || undefined;
}

export function headerOf(doc: ImpexDocument, offset: number): ImpexHeader | undefined {
  return doc.blocks.find((b) => offset >= b.header.span.start && offset <= b.header.span.end)?.header;
}

interface EnumColumn {
  type: TypeInfo;
  /** Lower-case codes of the enum's values. */
  values: Set<string>;
  /** Set for a collection of enum values. */
  collectionDelimiter?: string;
  /** Set when the column reads code and more, as in `(code, itemtype(code))`. */
  pathDelimiter?: string;
}

/**
 * A column holding values of a fixed enum: `status`, `status(code)`, `status(code,
 * itemtype(code))`, or a collection of them. Dynamic enums are left out, since their values
 * can be created by ImpEx itself; so are columns with a translator.
 */
function enumColumn(types: TypeIndex, resolved: ResolvedNode): EnumColumn | undefined {
  const node = resolved.node.kind === 'macro' ? resolved.expansion : resolved;
  const attribute = node?.attribute;
  if (!node || !attribute || node.node.kind !== 'attribute') return undefined;
  const modifiers = effectiveModifiers(resolved.node);
  const modifier = (key: string) => modifiers.find((m) => m.key.toLowerCase() === key)?.value;
  if (modifier('translator') || modifier('virtual')?.toLowerCase() === 'true') return undefined;
  const children = node.node.children;
  if (children.length && children[0]!.name.toLowerCase() !== 'code') return undefined;
  let type = types.get(attribute.attribute.type);
  let collection = Boolean(attribute.attribute.many);
  if (type?.kind === 'collection' && type.creator?.elementType) {
    type = types.get(type.creator.elementType);
    collection = true;
  }
  if (type?.kind !== 'enum' || !type.creator || type.creator.dynamic) return undefined;
  return {
    type,
    values: new Set(type.enumValues.map((v) => v.code.toLowerCase())),
    ...(collection ? { collectionDelimiter: modifier('collection-delimiter') || ',' } : {}),
    ...(children.length > 1 ? { pathDelimiter: modifier('path-delimiter') || ':' } : {}),
  };
}

function checkEnumValues(problems: ImpexProblem[], block: ImpexBlock, columns: { index: number; check: EnumColumn }[]): void {
  if (!columns.length) return;
  for (const row of block.rows) {
    for (const { index, check } of columns) {
      const field = row.fields.find((f) => f.index === index);
      const value = field?.value.trim();
      if (!field || !value || value.includes('$') || value === '<ignore>') continue;
      const parts = check.collectionDelimiter ? value.split(check.collectionDelimiter) : [value];
      for (const part of parts) {
        const code = (check.pathDelimiter ? part.split(check.pathDelimiter)[0]! : part).trim();
        if (!code || check.values.has(code.toLowerCase())) continue;
        problems.push({ severity: 'error', code: 'unknown-enum-value', message: `"${code}" isn't a value of ${check.type.code}`, span: field.span, data: { enumType: check.type.code } });
      }
    }
  }
}
