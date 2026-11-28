// Spring XML: go to the class or to the bean that wins for a name, references, hover, completion.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  attribute,
  attributeValueAt,
  elementAt,
  INTERCEPTOR_MAPPING_CLASS,
  isInside,
  LineIndex,
  parseSpringXml,
  parseXml,
  type JavaFiles,
  type Location as CoreLocation,
  type PopulatorIndex,
  type ProjectModel,
  type Range,
  type SpringFile,
  type SpringIndex,
  type TypeIndex,
  type XmlElement,
} from '@vscode-hybris/core';
import { CompletionItemKind, MarkupKind, type CompletionItem, type Hover, type Location } from 'vscode-languageserver';
import { beanLocation, fileLink, overlaps, toLocation, toUri } from '../lsp';
import { springHighlights, springLinks } from './documentFeatures';
import type { FileKind } from './fileKind';
import { springFixes } from './springChecks';
import { isSpringXml, springOutline } from './outline';
import { processUsagesOfBean } from './processXml';
import { propertyFeatures } from './properties';
import { classLocation, registrationLocation, resolutionMarkdown, springReferences } from './springBeans';
import { interceptorMappingLocations, type InterceptorSource } from './interceptors';
import { withInterceptors } from './itemsXml';
import { mergeDirectivesMarkdown } from './mergeDirectives';
import { fieldMappingAt, fieldMappingCompletions, fieldMappingDefinition, fieldMappingHover, fieldMappingReferences } from './fieldMappings';
import { typeMarkdown } from './typeMarkdown';

export type SpringTarget =
  | { kind: 'class'; className: string; start: number; end: number }
  /** `dependsOnOf`: for a name in `depends-on`, the start tag of the bean that has it (a merge directive names its bean there). */
  | { kind: 'reference'; name: string; start: number; end: number; dependsOnOf?: Range }
  | { kind: 'definition'; name: string; start: number; end: number }
  | { kind: 'import'; resource: string; start: number; end: number }
  /** An interceptor mapping's typeCode; `parent` when the bean takes its class from a parent, which the index tells. */
  | { kind: 'typeCode'; code: string; parent?: string; start: number; end: number };

const REFERENCE_ATTRIBUTES = new Set(['ref', 'key-ref', 'value-ref', 'factory-bean', 'parent', 'depends-on']);
const ELEMENTS_WITH_BEAN_ATTRIBUTE = new Set(['ref', 'idref', 'lookup-method', 'replaced-method']);

export function springTargetAt(text: string, offset: number, java: JavaFiles): SpringTarget | undefined {
  const element = elementAt(parseXml(text).root, offset);
  const value = element && attributeValueAt(element, offset);
  if (!element || !value?.value) return undefined;
  const span = { start: value.valueRange.start, end: value.valueRange.end };
  const name = value.name;

  if (name === 'class') return { kind: 'class', className: value.value.trim(), ...span };
  const typeCode = typeCodeAt(element, name, value.value, span);
  if (typeCode) return typeCode;
  if (element.name === 'import' && name === 'resource') return { kind: 'import', resource: value.value, ...span };
  if (element.name === 'alias') {
    if (name === 'name') return { kind: 'reference', name: value.value, ...span };
    if (name === 'alias') return { kind: 'definition', name: value.value, ...span };
  }
  if ((name === 'id' || name === 'name') && element.name !== 'property' && element.name !== 'entry') {
    const token = tokenAt(text, value.valueRange.start, value.valueRange.end, offset);
    return token && { kind: 'definition', name: token.text, start: token.start, end: token.end };
  }
  const isReference =
    REFERENCE_ATTRIBUTES.has(name) ||
    (name === 'bean' && ELEMENTS_WITH_BEAN_ATTRIBUTE.has(element.name)) ||
    /^[pc]:.+-ref$/.test(name);
  if (isReference && !value.value.includes('#{') && !value.value.includes('${')) {
    const token = tokenAt(text, value.valueRange.start, value.valueRange.end, offset);
    const dependsOnOf = name === 'depends-on' ? new LineIndex(text).range({ start: element.startTagRange.start, end: element.startTagRange.end }) : undefined;
    return token && { kind: 'reference', name: token.text, start: token.start, end: token.end, ...(dependsOnOf ? { dependsOnOf } : {}) };
  }
  // <property name="targetClass" value="a.b.C"/> and similar.
  if (name === 'value' && /^[a-z_$][\w$]*(\.[\w$]+)+$/.test(value.value) && java.find(value.value)) {
    return { kind: 'class', className: value.value, ...span };
  }
  return undefined;
}

/** `<property name="typeCode" value="…">` or `p:typeCode="…"` of a bean that is (or may be, by its parent) an InterceptorMapping. */
function typeCodeAt(element: XmlElement, name: string, value: string, span: { start: number; end: number }): SpringTarget | undefined {
  const bean = name === 'p:typeCode' ? element : element.name === 'property' && name === 'value' && attribute(element, 'name') === 'typeCode' ? element.parent : undefined;
  if (!bean || bean.name !== 'bean' || /[#$]\{/.test(value)) return undefined;
  const className = attribute(bean, 'class')?.trim();
  const parent = attribute(bean, 'parent');
  if (className === INTERCEPTOR_MAPPING_CLASS) return { kind: 'typeCode', code: value.trim(), ...span };
  return !className && parent ? { kind: 'typeCode', code: value.trim(), parent, ...span } : undefined;
}

/** Whether a typeCode target is an interceptor mapping's: by its class, or its parent's in the file's context. */
function isMapping(spring: SpringIndex, file: string, target: SpringTarget & { kind: 'typeCode' }): boolean {
  if (!target.parent) return true;
  const context = spring.contextFor(file);
  const parent = spring.resolve(context, target.parent)?.bean;
  return parent !== undefined && spring.classOf(parent, context) === INTERCEPTOR_MAPPING_CLASS;
}

export function springDefinition(
  project: { model: ProjectModel; spring: SpringIndex; java: JavaFiles; types?: TypeIndex },
  target: SpringTarget,
  file: string,
  cursor: Range,
  /** For a file that no context lists: its own beans and aliases, which no index holds. */
  looseFile?: SpringFile,
): Location[] {
  const context = project.spring.contextFor(file);
  switch (target.kind) {
    case 'class': {
      const location = classLocation(project.java, target.className);
      return location ? [location] : [];
    }
    case 'reference': {
      const own = looseFile && ownDeclaration(looseFile, target.name);
      if (own) return [toLocation(own)];
      const bean = project.spring.resolve(context, target.name)?.bean;
      const location = bean && beanLocation(bean);
      return location ? [location] : [];
    }
    case 'definition':
      return project.spring
        .registrationsOf(target.name)
        .filter((r) => !r.bean?.compiled)
        .map(registrationLocation)
        .filter((l) => !(l.file === file && overlaps(l.range, cursor)))
        .map(toLocation);
    case 'import': {
      const resolved = resolveImport(project.model, target.resource, file);
      return resolved ? [{ uri: toUri(resolved), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }] : [];
    }
    case 'typeCode': {
      const info = isMapping(project.spring, file, target) ? project.types?.get(target.code) : undefined;
      const declaration = info?.creator ?? info?.declarations[0];
      return declaration ? [toLocation(declaration.location)] : [];
    }
  }
}

export function springHover(
  project: { spring: SpringIndex; java: JavaFiles; populators?(): PopulatorIndex } & Partial<InterceptorSource>,
  target: SpringTarget,
  file: string,
): Hover | undefined {
  const value =
    target.kind === 'reference' || target.kind === 'definition'
      ? directiveMarkdown(project, target, file) + resolutionMarkdown(project.spring, project.spring.contextFor(file), target.name, project.populators?.())
      : target.kind === 'class'
        ? classMarkdown(project, target.className)
        : target.kind === 'typeCode'
          ? typeCodeMarkdown(project, target, file)
          : undefined;
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

/** On a name in a merge directive's `depends-on`: what the directive does, before the bean the name stands for. */
function directiveMarkdown(project: { spring: SpringIndex; populators?(): PopulatorIndex }, target: SpringTarget, file: string): string {
  if (target.kind !== 'reference' || !target.dependsOnOf) return '';
  const merges = project.populators?.().merges;
  const tag = target.dependsOnOf;
  const after = (a: { line: number; character: number }, b: { line: number; character: number }) => a.line > b.line || (a.line === b.line && a.character >= b.character);
  const bean = project.spring.files.get(file)?.beans.find((b) => b.topLevel && after(b.location.range.start, tag.start) && after(tag.end, b.location.range.end));
  const context = project.spring.contextFor(file);
  const directive = bean && merges?.directive(bean, context);
  if (!directive || !merges) return '';
  return `${mergeDirectivesMarkdown(merges, context, bean, false).join('\n')}\n\n---\n\n`;
}

/** A typeCode's type, with its interceptors. */
function typeCodeMarkdown(project: { spring: SpringIndex } & Partial<InterceptorSource>, target: SpringTarget & { kind: 'typeCode' }, file: string): string | undefined {
  if (!project.types || !isMapping(project.spring, file, target)) return undefined;
  const source = project.interceptors && project.interceptorKinds ? (project as InterceptorSource) : undefined;
  return withInterceptors(typeMarkdown(project.types, target.code), source, target.code) ?? `**${target.code}**: no loaded extension declares this type, so this interceptor never runs`;
}

export function springCompletions(spring: SpringIndex, target: SpringTarget, text: string, file: string, types?: TypeIndex): CompletionItem[] {
  const lines = new LineIndex(text);
  const range = lines.range({ start: target.start, end: target.end });
  if (target.kind === 'typeCode') {
    if (!types || !isMapping(spring, file, target)) return [];
    // The types interceptors are mapped to: item types, and enums and relations, which are items too.
    return types
      .all()
      .filter((t) => (t.kind === 'item' || t.kind === 'enum' || t.kind === 'relation') && t.declarations.length)
      .map((t) => ({ label: t.code, kind: CompletionItemKind.Class, detail: t.creator?.extension, textEdit: { range, newText: t.code } }));
  }
  if (target.kind !== 'reference') return [];
  return spring.namesIn(spring.contextFor(file)).map((name) => ({
    label: name,
    kind: CompletionItemKind.Reference,
    textEdit: { range, newText: name },
  }));
}

function classMarkdown(project: { spring: SpringIndex; java: JavaFiles }, className: string): string {
  const location = classLocation(project.java, className);
  const beans = project.spring.beansWithClass(className).filter((b) => b.id);
  const lines = [`**${className}**`, '', location ? `Source in this project` : 'No source in this project (in a jar, or not built yet)'];
  if (beans.length) lines.push('', `Spring beans: ${beans.slice(0, 10).map((b) => `${fileLink(b.id!, b.location)} (${b.extension})`).join(', ')}`);
  return lines.join('\n');
}

function resolveImport(project: ProjectModel, resource: string, file: string): string | undefined {
  const value = resource.trim().replace(/\$\{[^}:]*:?([^}]*)\}/g, '$1');
  if (value.startsWith('classpath')) {
    const relative = value.replace(/^classpath\*?:/, '').replace(/^\/+/, '');
    for (const e of project.extensions) {
      const candidate = path.join(e.dir, 'resources', relative);
      if (existsSync(candidate)) return candidate;
    }
    return undefined;
  }
  const candidate = path.resolve(path.dirname(file), value);
  return existsSync(candidate) ? candidate : undefined;
}

/** The comma/space-separated token of an attribute value under the cursor. */
function tokenAt(text: string, start: number, end: number, offset: number): { text: string; start: number; end: number } | undefined {
  for (const m of text.slice(start, end).matchAll(/[^\s,;]+/g)) {
    const tokenStart = start + m.index;
    const tokenEnd = tokenStart + m[0].length;
    if (offset >= tokenStart && offset <= tokenEnd) return { text: m[0], start: tokenStart, end: tokenEnd };
  }
  return undefined;
}

/** A bean or alias of `name` declared in the file itself. */
function ownDeclaration(file: SpringFile, name: string): CoreLocation | undefined {
  return file.beans.find((b) => b.id === name || b.names.includes(name))?.location ?? file.aliases.find((a) => a.alias === name)?.location;
}

const springProperties = propertyFeatures('springXml');

/**
 * Spring XML files. References list the business process actions that run a bean too; `${…}`
 * placeholders are properties; an interceptor mapping's typeCode goes to its type.
 */
export const springFile: FileKind = {
  name: 'spring',
  inProject: (project, file) => project.isSpringFile(file),
  withoutProject: (_path, text) => isSpringXml(text),
  definition(here) {
    const property = springProperties.definition(here);
    if (property) return property;
    const mapping = fieldMappingAt(here);
    if (mapping) return fieldMappingDefinition(here, mapping);
    const target = springTargetAt(here.text, here.offset, here.project.java);
    if (!target) return null;
    const loose = here.project.isLooseSpringFile(here.file) ? parseSpringXml(here.text, here.file, '') : undefined;
    return springDefinition(here.project, target, here.file, here.range(target), loose);
  },
  references(here, includeDeclaration) {
    const property = springProperties.references(here, includeDeclaration);
    if (property) return property;
    const mapping = fieldMappingAt(here);
    if (mapping) return fieldMappingReferences(here, mapping, includeDeclaration);
    const target = springTargetAt(here.text, here.offset, here.project.java);
    if (!target) return null;
    // Business processes run beans by name too.
    const inProcesses = target.kind === 'reference' || target.kind === 'definition' ? processUsagesOfBean(here.project, target.name) : [];
    // On a typeCode: the mappings of that type.
    const mappings = target.kind === 'typeCode' ? interceptorMappingLocations(here.project, target.code) : [];
    return [...springReferences(here.project.spring, target, includeDeclaration), ...inProcesses, ...mappings];
  },
  hover(here) {
    const property = springProperties.hover(here);
    if (property) return property;
    const mapping = fieldMappingAt(here);
    if (mapping) {
      const hover = fieldMappingHover(here, mapping);
      const range = mapping.onKey ? mapping.level.levelLocation.range : mapping.field?.location.range;
      return hover ? { ...hover, ...(range ? { range } : {}) } : null;
    }
    const target = springTargetAt(here.text, here.offset, here.project.java);
    const hover = target && springHover(here.project, target, here.file);
    return hover && target ? { ...hover, range: here.range(target) } : null;
  },
  completion(here) {
    const mapping = fieldMappingAt(here);
    if (mapping) return fieldMappingCompletions(here, mapping);
    const target = springTargetAt(here.text, here.offset, here.project.java);
    return target ? springCompletions(here.project.spring, target, here.text, here.file, here.project.types) : null;
  },
  highlights: {
    inProject(here) {
      const target = springTargetAt(here.text, here.offset, here.project.java);
      return target?.kind === 'reference' || target?.kind === 'definition' ? springHighlights(here.text, here.file, target.name) : null;
    },
  },
  symbols: (here) => springOutline(here.text),
  links: {
    of: (project, file) => project.isSpringFile(file),
    links(project, file, text) {
      const extension = project.model.extensions.find((e) => isInside(e.dir, file));
      return springLinks(project.springResources, extension, file, text);
    },
  },
  compiledBean(here) {
    const target = springTargetAt(here.text, here.offset, here.project.java);
    return target?.kind === 'reference' ? here.project.spring.resolve(here.project.spring.contextFor(here.file), target.name)?.bean : undefined;
  },
  // Its problems are published with the project's (springDiagnosticsByFile).
  quickFixes: springFixes,
};
