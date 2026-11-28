// What the parts of an ImpEx header mean in the type system, and what's wrong with them.
import type { ProblemData } from '../checks';
import type { InheritedAttribute, TypeIndex, TypeInfo } from '../typeSystem/typeIndex';
import { documentIds, type DocumentIdValue } from './documentIds';
import type { ImpexBlock, ImpexDocument, ImpexField, ImpexHeader, ImpexModifier, ImpexRow, Span } from './parser';
import { impexClassReferences, impexValueReferences } from './references';
import { effectiveModifiers, headerTypeCode, resolveAttribute, type ResolvedNode } from './resolve';

export { effectiveModifiers, headerTypeCode, referencedType, resolveAttribute, type ResolvedNode } from './resolve';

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
  | 'unknown-enum-value'
  | 'unknown-document-id'
  | 'duplicate-document-id'
  | 'unknown-class'
  | 'unknown-bean';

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
  /** Whether a class is in a jar, a class folder or a source folder; undefined skips the class check. */
  classExists?: (name: string) => boolean;
  /** Classes of a simple name, for the quick fix of an unknown class. */
  classesNamed?: (simpleName: string) => string[];
  /** Whether the core context has a bean or alias of the name; undefined skips the springId check. */
  beanExists?: (name: string) => boolean;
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
  checkDocumentIds(problems, doc, types);
  if (context.classExists) {
    for (const ref of impexClassReferences(doc)) {
      if (context.classExists(ref.className)) continue;
      const from = ref.viaMacro ? ' (from the macro)' : '';
      const simple = ref.className.slice(ref.className.lastIndexOf('.') + 1);
      const replacements = ref.viaMacro ? [] : (context.classesNamed?.(simple) ?? []).filter((c) => c !== ref.className);
      problems.push({
        severity: 'error',
        code: 'unknown-class',
        message: `${ref.modifier} class ${ref.className}${from} is in no source folder, jar or class folder of the project`,
        span: ref.span,
        ...(replacements.length ? { data: { replacements } } : {}),
      });
    }
  }
  if (context.beanExists) {
    for (const ref of impexValueReferences(doc, types)) {
      if (ref.kind !== 'bean' || ref.unusedDefault || ref.removed || context.beanExists(ref.value)) continue;
      const from = ref.viaMacro ? ' (from the macro)' : '';
      problems.push({ severity: 'error', code: 'unknown-bean', message: `"${ref.value}"${from}: no bean or alias with this name in the core context; the job fails when it runs`, span: ref.span, data: { context: 'core' } });
    }
  }
  return problems;
}

// --- Document ids ----------------------------------------------------------------------

/**
 * An id that no row of the file defines, and one defined for two items. A use defined further down
 * isn't reported: ImpEx imports that row in a later pass. Not in a file that includes data with
 * a `#%` line, whose rows may define it.
 */
function checkDocumentIds(problems: ImpexProblem[], doc: ImpexDocument, types: TypeIndex): void {
  const ids = documentIds(doc, types);
  if (!ids.columns.length) return;
  const key = (v: DocumentIdValue) => `${v.qualifier}\u0000${v.value}`;
  const defined = new Map<string, DocumentIdValue[]>();
  for (const d of ids.definitions) defined.set(key(d), [...(defined.get(key(d)) ?? []), d]);
  const includes = doc.directives.some((d) => /includeExternalData/.test(doc.text.slice(d.start, d.end)));
  if (!includes) {
    const columns = new Set(ids.columns.filter((c) => c.role === 'definition').map((c) => c.qualifier));
    for (const use of ids.uses) {
      if (defined.has(key(use))) continue;
      const message = columns.has(use.qualifier)
        ? `No row of this file gives &${use.qualifier} the id "${use.value}": this row can't be imported`
        : `No column of this file defines &${use.qualifier} ids: this row can't be imported`;
      problems.push({ severity: 'warning', code: 'unknown-document-id', message, span: use.span });
    }
  }
  for (const { first, second } of documentIdRepeats(doc, types, defined.values())) {
    if (second.verdict !== 'different') continue;
    const line = doc.lines.positionAt(first.span.start).line + 1;
    problems.push({
      severity: 'warning',
      code: 'duplicate-document-id',
      message: `&${first.qualifier} "${first.value}" is already the id of another item, on line ${line}: ImpEx fails this row`,
      span: second.value.span,
    });
  }
}

/**
 * What a second row with an id already given is: surely another item (`different`), the same one
 * written again (`same`: same type and unique values), under another `#% if:` line, so maybe
 * not imported with the first (`alternative`), or not to be told from the files (`unknown`).
 */
export type DocumentIdRepeat = 'different' | 'same' | 'alternative' | 'unknown';

/** Each id defined in more than one row, with what the later rows are; against the first row that is another item, else the first. */
export function documentIdRepeats(
  doc: ImpexDocument,
  types: TypeIndex,
  groups?: Iterable<DocumentIdValue[]>,
): { first: DocumentIdValue; second: { value: DocumentIdValue; verdict: DocumentIdRepeat } }[] {
  if (!groups) {
    const defined = new Map<string, DocumentIdValue[]>();
    for (const d of documentIds(doc, types).definitions) {
      const key = `${d.qualifier}\u0000${d.value}`;
      defined.set(key, [...(defined.get(key) ?? []), d]);
    }
    groups = defined.values();
  }
  let rowsOf: Map<ImpexRow, ImpexBlock> | undefined;
  const result: ReturnType<typeof documentIdRepeats> = [];
  for (const list of groups) {
    if (list.length < 2) continue;
    if (!rowsOf) {
      rowsOf = new Map();
      for (const block of doc.blocks) for (const row of block.rows) rowsOf.set(row, block);
    }
    for (let i = 1; i < list.length; i++) {
      const second = list[i]!;
      if (list.slice(0, i).some((d) => d.row === second.row)) continue;
      const verdicts = list.slice(0, i).map((d) => ({ d, verdict: repeatOf(doc, types, rowsOf!, d, second) }));
      const different = verdicts.find((v) => v.verdict === 'different');
      const shown = different ?? verdicts[0]!;
      // Against each earlier row: the strongest finding.
      const verdict = different ? 'different' : verdicts.every((v) => v.verdict === 'same') ? 'same' : verdicts.some((v) => v.verdict === 'alternative') ? 'alternative' : verdicts.some((v) => v.verdict === 'unknown') ? 'unknown' : 'same';
      result.push({ first: shown.d, second: { value: second, verdict } });
    }
  }
  return result;
}

function repeatOf(doc: ImpexDocument, types: TypeIndex, rowsOf: Map<ImpexRow, ImpexBlock>, a: DocumentIdValue, b: DocumentIdValue): DocumentIdRepeat {
  const between = doc.directives.some((d) => d.start > a.span.start && d.start < b.span.start && /^"?#%\s*if\s*:/.test(doc.text.slice(d.start, d.end)));
  if (between) return 'alternative';
  const blockA = rowsOf.get(a.row);
  const blockB = rowsOf.get(b.row);
  if (!blockA || !blockB) return 'unknown';
  const typeOf = (block: ImpexBlock, row: ImpexRow) => row.fields.find((f) => f.index === 0)?.value.trim() || headerTypeCode(doc, block.header);
  const typeA = typeOf(blockA, a.row);
  const typeB = typeOf(blockB, b.row);
  if (!typeA || !typeB || typeA.includes('$') || typeB.includes('$')) return 'unknown';
  if (typeA.toLowerCase() !== typeB.toLowerCase()) {
    const infoA = types.get(typeA);
    const infoB = types.get(typeB);
    if (!infoA?.creator || !infoB?.creator) return 'unknown';
    const related = (x: TypeInfo, y: TypeInfo) => types.superTypes(x.code).some((t) => t.code === y.code);
    return related(infoA, infoB) || related(infoB, infoA) ? 'unknown' : 'different';
  }
  const uniqueA = uniqueValues(doc, blockA, a.row);
  const uniqueB = uniqueValues(doc, blockB, b.row);
  if (!uniqueA || !uniqueB || uniqueA.size === 0 || uniqueA.size !== uniqueB.size) return 'unknown';
  for (const column of uniqueA.keys()) if (!uniqueB.has(column)) return 'unknown';
  for (const [column, value] of uniqueA) if (uniqueB.get(column) !== value) return 'different';
  return 'same';
}

/** The values of a row's unique columns, by the column as written (blanks left out), macros replaced; undefined when one can't be read. */
function uniqueValues(doc: ImpexDocument, block: ImpexBlock, row: ImpexRow): Map<string, string> | undefined {
  const values = new Map<string, string>();
  for (const column of block.header.columns) {
    if (!column.attribute) continue;
    const modifiers = effectiveModifiers(column.attribute);
    if (!modifiers.some((m) => m.key.toLowerCase() === 'unique' && m.value.trim().toLowerCase() === 'true')) continue;
    const field = row.fields.find((f) => f.index === column.index);
    const written = field ? expandedValue(doc, field) : '';
    if (written === undefined) return undefined;
    const fallback = modifiers.find((m) => m.key.toLowerCase() === 'default')?.value.trim() ?? '';
    // A default given by a macro: the macro's value above the header.
    const value = written || (fallback.includes('$') ? expandedText(doc, fallback, block.header.span.start) : fallback);
    if (value === undefined) return undefined;
    values.set(column.text.replace(/\s+/g, ''), value);
  }
  return values;
}

/** A field's value with the macros of the row replaced by their values; undefined for one that isn't defined. */
function expandedValue(doc: ImpexDocument, field: ImpexField): string | undefined {
  return field.value.includes('$') ? expandedText(doc, field.value, field.span.start) : field.value.trim();
}

function expandedText(doc: ImpexDocument, text: string, offset: number): string | undefined {
  let missing = false;
  const value = text.replace(/\$(config-[\w.-]+|[A-Za-z_][\w-]*)/g, (whole, name: string) => {
    const definition = name.startsWith('config-') ? undefined : doc.macros.filter((m) => m.name === name && m.span.start < offset).at(-1);
    if (!definition) missing = true;
    return definition?.value ?? whole;
  });
  return missing ? undefined : value.trim();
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
