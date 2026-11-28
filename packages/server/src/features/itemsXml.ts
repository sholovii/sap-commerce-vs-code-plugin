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
import type { FileKind } from './fileKind';
import { itemsFixes } from './itemsChecks';
import { impexUsagesOfAttribute, impexUsagesOfType } from './impex';
import { interceptorMappingLocations, interceptorsMarkdown, type InterceptorSource } from './interceptors';
import { localizationReferences, localizedNamesMarkdown } from './localization';
import { modelAccessorLocation, modelClassLocation } from './modelClasses';
import { itemsOutline } from './outline';
import { attributeMarkdown, typeMarkdown } from './typeMarkdown';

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

/** With `interceptors`, a type's hover lists them too. */
export function itemsHover(types: TypeIndex, target: ItemsTarget, interceptors?: InterceptorSource): Hover | undefined {
  const value =
    target.kind === 'type'
      ? withInterceptors(typeMarkdown(types, target.code), interceptors, target.code)
      : target.kind === 'attribute'
        ? attributeMarkdown(types, target.owner, target.qualifier)
        : enumValueMarkdown(types, target.enumCode, target.value);
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

/** A type's hover with its interceptors after it. */
export function withInterceptors(markdown: string | undefined, interceptors: InterceptorSource | undefined, code: string): string | undefined {
  const lines = markdown && interceptors ? interceptorsMarkdown(interceptors, code) : [];
  return lines.length ? `${markdown}\n\n${lines.join('\n')}` : markdown;
}

function enumValueMarkdown(types: TypeIndex, enumCode: string, value: string): string | undefined {
  const values = types.get(enumCode)?.enumValues.filter((v) => v.code === value) ?? [];
  if (!values.length) return undefined;
  return `**${enumCode}.${value}**: enum value, declared in ${values.map((v) => fileLink(v.extension, v.location)).join(', ')}`;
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

function ancestor(element: XmlElement, name: string): XmlElement | undefined {
  for (let current = element.parent; current; current = current.parent) if (current.name === name) return current;
  return undefined;
}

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

/** *-items.xml files. References list the uses in ImpEx files, the interceptor mappings and the localization keys too; the hover the names. */
export const itemsFile: FileKind = {
  name: 'items',
  inProject: (project, file) => project.isItemsFile(file),
  withoutProject: (path) => path.endsWith('-items.xml'),
  definition(here) {
    const target = itemsTargetAt(here.text, here.offset);
    return target ? itemsDefinition(here.project, target, here.file, here.range(target)) : null;
  },
  references(here, includeDeclaration) {
    const target = itemsTargetAt(here.text, here.offset);
    if (!target) return null;
    const inImpex =
      target.kind === 'type'
        ? impexUsagesOfType(here.project, target.code)
        : target.kind === 'attribute'
          ? impexUsagesOfAttribute(here.project, target.owner, target.qualifier)
          : [];
    const mappings = target.kind === 'type' ? interceptorMappingLocations(here.project, target.code) : [];
    return [...itemsReferences(here.project.types, target, includeDeclaration), ...inImpex, ...mappings, ...localizationReferences(here.project, target)];
  },
  hover(here) {
    const target = itemsTargetAt(here.text, here.offset);
    const hover = target && itemsHover(here.project.types, target, here.project);
    if (!hover || !target) return null;
    const value = `${(hover.contents as { value: string }).value}\n\n${localizedNamesMarkdown(here.project, target).join('\n')}`;
    return { contents: { kind: MarkupKind.Markdown, value }, range: here.range(target) };
  },
  codeLenses: (here) => itemsCodeLenses(here.project, here.file),
  typeAt(here) {
    const target = itemsTargetAt(here.text, here.offset);
    return target?.kind === 'type' ? target.code.trim() : undefined;
  },
  symbols: (here) => itemsOutline(here.text),
  // Its problems are published with the project's (itemsDiagnosticsByFile).
  quickFixes: itemsFixes,
};
