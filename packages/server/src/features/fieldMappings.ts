// OCC's field-level mappings in Spring XML: a field of a `levelMapping` value goes to its property in
// beans.xml (or the class that declares it), has a hover and Find References (the mappings that
// name the property), and completes with the fields and levels of the DTO at its depth. A level
// name goes to the mappings that define that level of its class. Find References on a property in
// beans.xml lists the mappings that name it (beansXml.ts asks here).
import {
  parseFieldList,
  parseSpringXml,
  ValueText,
  type FieldMapping,
  type FieldMappingIndex,
  type FieldNode,
  type MappingLevel,
  type ResolvedField,
  type SpringFile,
} from '@vscode-hybris/core';
import { CompletionItemKind, MarkupKind, type CompletionItem, type Hover, type Location, type Position, type Range } from 'vscode-languageserver';
import { contains, fileLink, toLocation } from '../lsp';
import type { Here } from './fileKind';
import { classLocation } from './springBeans';

/** Where the cursor is in a mapping: on a level's key, or in its value (on an element, or between them). */
export interface FieldMappingTarget {
  mapping: FieldMapping;
  level: MappingLevel;
  /** On the entry's key. */
  onKey?: boolean;
  /** The element under the cursor. */
  field?: ResolvedField;
}

const simple = (className: string) => className.slice(className.lastIndexOf('.') + 1);

/** The document's Spring parse, kept while its text doesn't change. */
const parseSpring = (text: string, file: string): SpringFile => parseSpringXml(text, file, '');

/** The deepest element whose name holds the position. */
function elementAt(fields: readonly ResolvedField[], position: Position): ResolvedField | undefined {
  for (const f of fields) {
    if (f.name && contains(f.location.range, position)) return f;
    const inner = f.children && elementAt(f.children, position);
    if (inner) return inner;
  }
  return undefined;
}

/** The mapping at the cursor of a Spring file, as written in the editor. */
export function fieldMappingAt(here: Here): FieldMappingTarget | undefined {
  // Quick: only a file that names levels has mappings.
  if (!here.text.includes('levelMapping')) return undefined;
  const parsed = here.parsed(parseSpring);
  const spring = here.project.spring;
  const contextId = spring.contextFor(here.file);
  for (const bean of parsed.beans) {
    const property = bean.properties?.find((p) => p.name === 'levelMapping');
    const entry = property?.entries?.find((e) => contains(e.location.range, here.position) || (e.value.kind === 'value' && contains(e.value.location.range, here.position)));
    if (!entry) continue;
    const mapping = here.project.fieldMappings().mappingOf(bean, contextId);
    const level = mapping?.levels.find((l) => l.levelLocation === entry.location);
    if (!mapping || !level) return undefined;
    if (contains(entry.location.range, here.position)) return { mapping, level, onKey: true };
    const field = elementAt(level.fields ?? [], here.position);
    return { mapping, level, ...(field ? { field } : {}) };
  }
  return undefined;
}

/** Every place beans.xml declares a property of a class. */
function propertyLocations(here: Here, declaredOn: string, name: string): Location[] {
  return (here.project.beans.get(declaredOn)?.declarations ?? []).flatMap((d) => d.properties.filter((p) => p.name === name).map((p) => toLocation(p.location)));
}

export function fieldMappingDefinition(here: Here, target: FieldMappingTarget): Location[] {
  const index = here.project.fieldMappings();
  const notHere = (l: Location) => !(l.uri === here.uri && contains(l.range, here.position));
  if (target.onKey) return target.mapping.dtoClass ? levelLocations(index, target.mapping.dtoClass, target.level.level).filter(notHere) : [];
  const field = target.field;
  if (!field) return [];
  if (field.resolution === 'field' && field.field) {
    const declared = field.field.compiled ? [] : propertyLocations(here, field.field.declaredOn, field.field.name);
    if (declared.length) return declared;
    const source = classLocation(here.project.java, field.field.declaredOn);
    return source ? [source] : [];
  }
  if (field.resolution === 'level') return levelLocations(index, field.owner, field.name).filter(notHere);
  return [];
}

/** The keys of the mappings that define a level of a class. */
function levelLocations(index: FieldMappingIndex, owner: string | undefined, level: string): Location[] {
  return owner ? index.levelDefinitions(owner, level).map((d) => toLocation(d.location)) : [];
}

export function fieldMappingReferences(here: Here, target: FieldMappingTarget, includeDeclaration: boolean): Location[] {
  const field = target.field?.field;
  if (target.field?.resolution !== 'field' || !field) return [];
  const uses = here.project.fieldMappings().referencesTo(field.declaredOn, field.name).map(toLocation);
  return [...(includeDeclaration && !field.compiled ? propertyLocations(here, field.declaredOn, field.name) : []), ...uses];
}

/** The mappings that name a property of beans.xml (declared on `declaredOn`). */
export function propertyMappingReferences(index: FieldMappingIndex, declaredOn: string, name: string): Location[] {
  return index.referencesTo(declaredOn, name).map(toLocation);
}

export function fieldMappingHover(here: Here, target: FieldMappingTarget): Hover | undefined {
  const index = here.project.fieldMappings();
  const field = target.field;
  let value: string | undefined;
  if (target.onKey) value = target.mapping.dtoClass ? levelMarkdown(index, target.mapping.dtoClass, target.level.level) : undefined;
  else if (field?.resolution === 'level' && field.owner) value = levelMarkdown(index, field.owner, field.name);
  else if (field?.resolution === 'field' && field.field) {
    const f = field.field;
    const lines = [`**${simple(f.declaredOn)}.${f.name}**: \`${f.type}\``, ''];
    lines.push(f.location ? `Declared in ${fileLink(f.extension ?? simple(f.declaredOn), f.location)}.` : `A field of the class file of \`${f.declaredOn}\`.`);
    if (field.owner && field.owner !== f.declaredOn) lines.push('', `A field of \`${simple(field.owner)}\`, inherited from \`${simple(f.declaredOn)}\`.`);
    if (field.childOwner && field.children) lines.push('', `The fields in parentheses are those of \`${simple(field.childOwner)}\`.`);
    const uses = index.referencesTo(f.declaredOn, f.name).length;
    lines.push('', `Named ${uses === 1 ? 'once' : `${uses} times`} in field-level mappings.`);
    value = lines.join('\n');
  } else if (field?.resolution === 'unknown' && field.owner) {
    value = `**${field.name}**: no field of \`${simple(field.owner)}\` or its superclasses. OCC fails a request whose fields reach this level ("Incorrect field:'${field.name}'").`;
  }
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

/** A level of a class: where mappings define it and what they list, or how OCC makes it without one. */
function levelMarkdown(index: FieldMappingIndex, owner: string, level: string): string {
  const lines = [`**Level ${level}** of \`${simple(owner)}\``, ''];
  const definitions = index.levelDefinitions(owner, level);
  if (definitions.length) {
    lines.push(definitions.length > 1 ? 'Defined by these mappings, joined into one list:' : 'Defined by:', '');
    for (const d of definitions.slice(0, 10)) {
      const written = d.mapping.levels.find((l) => l.levelLocation === d.location)?.value.replace(/\s+/g, ' ').trim() ?? '';
      const shown = written.length > 120 ? `${written.slice(0, 117)}…` : written;
      lines.push(`- ${fileLink(d.mapping.bean.id ?? d.mapping.bean.extension, d.location)} (${d.mapping.bean.extension}): \`${shown}\``);
    }
    if (definitions.length > 10) lines.push(`- and ${definitions.length - 10} more`);
  } else if (level === 'FULL') {
    lines.push(`No mapping defines it: OCC takes every field of \`${simple(owner)}\` and its superclasses (not static or final ones).`);
  } else if (level === 'BASIC' || level === 'DEFAULT') {
    lines.push(`No mapping defines it: OCC takes the fields \`${simple(owner)}\` declares itself (not its superclasses', nor static or final ones).`);
  }
  return lines.join('\n');
}

/** The fields and levels of the DTO at the cursor's depth in a level's value. */
export function fieldMappingCompletions(here: Here, target: FieldMappingTarget): CompletionItem[] {
  if (target.onKey) return [];
  const index = here.project.fieldMappings();
  const level = target.level;
  if (!level.fields) return [];
  const value = new ValueText(level.value, level.location.range.start);
  const offset = value.offsetAt(here.position);
  // Down the parentheses the cursor is in, from the mapping's DTO.
  let owner = target.mapping.dtoClass;
  let nodes: FieldNode[] = parseFieldList(level.value);
  let resolved: readonly ResolvedField[] = level.fields;
  for (;;) {
    const i = nodes.findIndex((n) => n.open !== undefined && offset > n.open && (n.close === undefined || offset <= n.close));
    if (i < 0) break;
    owner = resolved[i]?.childOwner;
    resolved = resolved[i]?.children ?? [];
    nodes = nodes[i]!.children ?? [];
    if (!owner) return [];
  }
  if (!owner) return [];
  // The word at the cursor, between the separators.
  let start = offset;
  let end = offset;
  const isWord = (c: string | undefined) => c !== undefined && c > ' ' && c !== ',' && c !== '(' && c !== ')';
  while (start > 0 && isWord(level.value[start - 1])) start--;
  while (end < level.value.length && isWord(level.value[end])) end++;
  const range: Range = { start: value.positionAt(start), end: value.positionAt(end) };
  const fields = index.fieldsOf(owner);
  const items: CompletionItem[] = [...(fields?.fields.values() ?? [])].map((f) => ({
    label: f.name,
    kind: CompletionItemKind.Field,
    detail: f.type,
    ...(f.declaredOn !== owner ? { labelDetails: { description: simple(f.declaredOn) } } : {}),
    textEdit: { range, newText: f.name },
  }));
  for (const name of index.levelsOf(owner)) {
    items.push({ label: name, kind: CompletionItemKind.EnumMember, detail: `Level of ${simple(owner)}`, sortText: `~${name}`, textEdit: { range, newText: name } });
  }
  return items;
}
