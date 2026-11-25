// Go to definition, find references and hover in *-items.xml files.
import {
  attribute,
  attributeValueAt,
  elementAt,
  parseXml,
  type AttributeDeclaration,
  type JavaFiles,
  type Location as CoreLocation,
  type Range,
  type TypeIndex,
  type TypeInfo,
  type XmlElement,
} from '@vscode-hybris/core';
import { MarkupKind, type CodeLens, type Hover, type Location } from 'vscode-languageserver';
import { fileLink, overlaps, toLocation } from '../lsp';
import { showLocationsCommand } from './commands';
import { modelAccessorLocation, modelClassLocation } from './java';

/** What the cursor is on. `range` is the attribute value, in offsets of the document. */
export type ItemsTarget =
  | { kind: 'type'; code: string; start: number; end: number }
  | { kind: 'attribute'; owner: string; qualifier: string; start: number; end: number }
  | { kind: 'enumValue'; enumCode: string; value: string; start: number; end: number };

/** Element name → attributes whose value is a type code. */
const TYPE_ATTRIBUTES: Record<string, string[]> = {
  itemtype: ['code', 'extends'],
  enumtype: ['code'],
  relation: ['code'],
  collectiontype: ['code', 'elementtype'],
  maptype: ['code', 'argumenttype', 'returntype'],
  atomictype: ['class', 'extends'],
  attribute: ['type'],
  sourceElement: ['type'],
  targetElement: ['type'],
};

export function itemsTargetAt(text: string, offset: number): ItemsTarget | undefined {
  const element = elementAt(parseXml(text).root, offset);
  const value = element && attributeValueAt(element, offset);
  if (!element || !value || !value.value) return undefined;
  const span = { start: value.valueRange.start, end: value.valueRange.end };

  if (TYPE_ATTRIBUTES[element.name]?.includes(value.name)) return { kind: 'type', code: value.value, ...span };

  if (element.name === 'attribute' && value.name === 'qualifier') {
    const owner = ancestor(element, 'itemtype');
    const code = owner && attribute(owner, 'code');
    if (code) return { kind: 'attribute', owner: code, qualifier: value.value, ...span };
  }
  if ((element.name === 'sourceElement' || element.name === 'targetElement') && value.name === 'qualifier') {
    // The qualifier names an attribute on the type at the other end.
    const other = element.parent?.children.find((c) => c.name === (element.name === 'sourceElement' ? 'targetElement' : 'sourceElement'));
    const owner = other && attribute(other, 'type');
    if (owner) return { kind: 'attribute', owner, qualifier: value.value, ...span };
  }
  if (element.name === 'value' && value.name === 'code') {
    const enumType = ancestor(element, 'enumtype');
    const enumCode = enumType && attribute(enumType, 'code');
    if (enumCode) return { kind: 'enumValue', enumCode, value: value.value, ...span };
  }
  return undefined;
}

export function itemsDefinition(project: { types: TypeIndex; java: JavaFiles }, target: ItemsTarget, file: string, cursor: Range): Location[] {
  const types = project.types;
  const notHere = (l: CoreLocation) => !(l.file === file && overlaps(l.range, cursor));
  switch (target.kind) {
    case 'type': {
      const info = types.get(target.code);
      if (!info) return [];
      if (info.creator && notHere(info.creator.location)) return [toLocation(info.creator.location)];
      // On the creating declaration, or none exists: offer the other declarations.
      const others = info.declarations.map((d) => d.location).filter(notHere);
      return others.map(toLocation);
    }
    case 'attribute': {
      const declarations = attributeDeclarations(types, target.owner, target.qualifier);
      const others = declarations.map((a) => a.location).filter(notHere).map(toLocation);
      const declaredOn = types.findAttribute(target.owner, target.qualifier)?.declaredOn ?? target.owner;
      const accessor = modelAccessorLocation(project, declaredOn, target.qualifier);
      return [...others, ...(accessor ? [accessor] : [])];
    }
    case 'enumValue': {
      const values = types.get(target.enumCode)?.enumValues.filter((v) => v.code === target.value) ?? [];
      return values.map((v) => v.location).filter(notHere).map(toLocation);
    }
  }
}

export function itemsReferences(types: TypeIndex, target: ItemsTarget, includeDeclaration: boolean): Location[] {
  if (target.kind === 'type') {
    const info = types.get(target.code);
    const declarations = includeDeclaration ? (info?.declarations.map((d) => d.location) ?? []) : [];
    return [...declarations, ...types.referencesTo(target.code).map((r) => r.location)].map(toLocation);
  }
  if (target.kind === 'attribute') {
    return attributeDeclarations(types, target.owner, target.qualifier).map((a) => toLocation(a.location));
  }
  return (types.get(target.enumCode)?.enumValues.filter((v) => v.code === target.value) ?? []).map((v) => toLocation(v.location));
}

export function itemsHover(types: TypeIndex, target: ItemsTarget): Hover | undefined {
  const value =
    target.kind === 'type'
      ? typeMarkdown(types, target.code)
      : target.kind === 'attribute'
        ? attributeMarkdown(types, target.owner, target.qualifier)
        : enumValueMarkdown(types, target.enumCode, target.value);
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

/** Hover text for a type; also used by ImpEx and FlexibleSearch later. */
export function typeMarkdown(types: TypeIndex, code: string): string | undefined {
  const info = types.get(code);
  if (!info) return undefined;
  if (info.builtIn) return `**${info.code}**: Java primitive type`;
  const lines = [`**${info.code}**: ${describeKind(info)}${info.creator?.abstract ? ', abstract' : ''}`, ''];

  const created = info.creator ? `Created in ${fileLink(info.creator.extension, info.creator.location)}` : 'Not created by any loaded extension';
  const additions = info.declarations.filter((d) => d !== info.creator && !d.generatedBy);
  const extended = additions.length ? `; extended in ${additions.map((d) => fileLink(d.extension, d.location)).join(', ')}` : '';
  lines.push(`${created}${extended}.`, '');

  if (info.creator?.description) lines.push(info.creator.description, '');

  if (info.kind === 'item') {
    const chain = [info.code, ...types.superTypes(info.code).map((t) => t.code)];
    if (chain.length > 1) lines.push(chain.map((c) => `\`${c}\``).join(' → '), '');
    if (info.creator?.deployment) lines.push(`Table \`${info.creator.deployment.table}\`, typecode ${info.creator.deployment.typecode}`, '');
    const all = types.attributesOf(info.code);
    const inherited = all.length - info.attributes.length;
    if (info.attributes.length) lines.push(...attributeTable(info.attributes, 25));
    lines.push(`_${info.attributes.length} attributes on this type, ${Math.max(0, inherited)} inherited._`);
  } else if (info.kind === 'enum') {
    const shown = info.enumValues.slice(0, 30).map((v) => `\`${v.code}\` (${v.extension})`);
    lines.push(`Values: ${shown.join(', ')}${info.enumValues.length > 30 ? `, and ${info.enumValues.length - 30} more` : ''}`);
    if (info.creator?.dynamic) lines.push('', 'Dynamic: values can be added at runtime.');
  } else if (info.kind === 'collection') {
    const c = info.creator;
    if (c) lines.push(`${capitalize(c.collectionType ?? 'collection')} of \`${c.elementType ?? '?'}\`${c.generatedBy ? `, generated for relation \`${c.generatedBy}\`` : ''}`);
  } else if (info.kind === 'map') {
    const c = info.creator;
    if (c) lines.push(`Map from \`${c.argumentType ?? '?'}\` to \`${c.returnType ?? '?'}\``);
  } else if (info.kind === 'relation') {
    const r = info.creator?.relation;
    if (r) {
      const end = (e: typeof r.source) => `\`${e.type}\` (${e.many ? 'many' : 'one'}${e.qualifier ? `, as \`${e.qualifier}\`` : ''})`;
      lines.push(`${end(r.source)} ↔ ${end(r.target)}${r.localized ? ', localized' : ''}`);
    }
  }
  return lines.join('\n');
}

export function attributeMarkdown(types: TypeIndex, owner: string, qualifier: string): string | undefined {
  const found = types.findAttribute(owner, qualifier);
  if (!found) return undefined;
  const a = found.attribute;
  const lines = [`**${found.declaredOn}.${a.qualifier}**: \`${formatType(a)}\``, '', `Declared in ${fileLink(a.extension, a.location)}${a.relation ? ` by relation \`${a.relation}\`` : ''}.`];
  if (a.description) lines.push('', a.description);
  const details = [
    a.persistence && `persistence \`${a.persistence}\``,
    ...Object.entries(a.modifiers).map(([k, v]) => `${k}=${v}`),
    a.defaultValue && `default \`${a.defaultValue}\``,
  ].filter(Boolean);
  if (details.length) lines.push('', details.join(' · '));
  return lines.join('\n');
}

function enumValueMarkdown(types: TypeIndex, enumCode: string, value: string): string | undefined {
  const values = types.get(enumCode)?.enumValues.filter((v) => v.code === value) ?? [];
  if (!values.length) return undefined;
  return `**${enumCode}.${value}**: enum value, declared in ${values.map((v) => fileLink(v.extension, v.location)).join(', ')}`;
}

function attributeTable(attributes: readonly AttributeDeclaration[], limit: number): string[] {
  const rows = attributes.slice(0, limit).map((a) => `| \`${a.qualifier}\` | \`${formatType(a)}\` | ${a.extension} |`);
  const more = attributes.length > limit ? [`| _and ${attributes.length - limit} more_ | | |`] : [];
  return ['| Attribute | Type | Extension |', '|---|---|---|', ...rows, ...more, ''];
}

export function formatType(a: AttributeDeclaration): string {
  return a.many ? `${capitalize(a.collectionType ?? 'collection')}<${a.type}>` : a.type;
}

/** The attribute declarations with this qualifier on the type, its supertypes and its subtypes. */
function attributeDeclarations(types: TypeIndex, owner: string, qualifier: string): AttributeDeclaration[] {
  const key = qualifier.toLowerCase();
  const related: TypeInfo[] = [];
  const add = (t: TypeInfo | undefined) => t && !related.includes(t) && related.push(t);
  add(types.get(owner));
  types.superTypes(owner).forEach(add);
  const pending = [...types.subTypes(owner)];
  for (let t = pending.shift(); t; t = pending.shift()) {
    add(t);
    pending.push(...types.subTypes(t.code));
  }
  return related.flatMap((t) => t.attributes.filter((a) => a.qualifier.toLowerCase() === key));
}

function describeKind(info: TypeInfo): string {
  return { item: 'item type', enum: 'enum type', relation: 'relation', collection: 'collection type', map: 'map type', atomic: 'atomic type' }[info.kind];
}

function ancestor(element: XmlElement, name: string): XmlElement | undefined {
  for (let current = element.parent; current; current = current.parent) if (current.name === name) return current;
  return undefined;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Go to the generated class" above each item and enum type declaration. */
export function itemsCodeLenses(project: { types: TypeIndex; java: JavaFiles }, file: string): CodeLens[] {
  const parsed = project.types.files.find((f) => f.file === file);
  return (parsed?.types ?? []).flatMap((declaration) => {
    if (declaration.kind !== 'item' && declaration.kind !== 'enum') return [];
    const info = project.types.get(declaration.code);
    const location = info && modelClassLocation(project, info);
    if (!info || !location) return [];
    const name = info.kind === 'item' ? `${info.code}Model` : info.code;
    return [{ range: declaration.location.range, command: showLocationsCommand(`${name}.java`, declaration.location, [location]) }];
  });
}
