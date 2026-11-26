// Java files: generated Model, enum and DTO classes link back to items.xml and beans.xml;
// classes used by Spring beans link to those beans; @Resource/@Qualifier names go to the bean.
import path from 'node:path';
import {
  isInside,
  identifierAt,
  LineIndex,
  parseJavaOutline,
  qualify,
  type BeanIndex,
  type JavaFiles,
  type JavaOutline,
  type Location as CoreLocation,
  type Position,
  type Range,
  type ProjectModel,
  type SpringIndex,
  type TypeIndex,
  type TypeInfo,
  readText,
} from '@vscode-hybris/core';
import { MarkupKind, type CodeLens, type Command, type Hover, type Location } from 'vscode-languageserver';
import { beanLocation, contains, fileLink, toLocation, toUri } from '../lsp';
import type { ProcessIndex, ProcessSummary } from '../processIndex';
import { showLocationsCommand } from './commands';
import { resolutionMarkdown } from './springXml';

export interface JavaProject {
  model: ProjectModel;
  types: TypeIndex;
  beans: BeanIndex;
  spring: SpringIndex;
  java: JavaFiles;
  /** For process names in strings. */
  processes?: ProcessIndex;
}

/** A string literal at the position that names a loaded business process (`createProcess(code, "order-process")`). */
function processAt(project: JavaProject, text: string, position: Position): { process: ProcessSummary; range: Range } | undefined {
  if (!project.processes) return undefined;
  const lines = new LineIndex(text);
  const offset = lines.offsetAt(position);
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const lineEnd = text.indexOf('\n', offset);
  const line = text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
  for (const m of line.matchAll(/"((?:[^"\\\n]|\\.)+)"/g)) {
    const start = lineStart + m.index + 1;
    const end = start + m[1]!.length;
    if (offset < start || offset > end) continue;
    const process = project.processes.byName(project.spring, m[1]!);
    return process && { process, range: lines.range({ start, end }) };
  }
  return undefined;
}

/** What a Java file is to us. */
type JavaRole =
  | { kind: 'model'; type: TypeInfo }
  | { kind: 'enum'; type: TypeInfo }
  | { kind: 'dto'; className: string }
  | { kind: 'source' };

export function javaRole(project: JavaProject, file: string, outline: JavaOutline): JavaRole {
  if (project.java.isGenerated(file)) {
    const typecode = outline.constants.find((c) => c.name === '_TYPECODE')?.value;
    const type = typecode ? project.types.get(typecode) : undefined;
    if (type?.kind === 'item') return { kind: 'model', type };
    if (type?.kind === 'enum') return { kind: 'enum', type };
    if (outline.qualifiedName && project.beans.get(outline.qualifiedName)) return { kind: 'dto', className: outline.qualifiedName };
  }
  return { kind: 'source' };
}

export function javaCodeLenses(project: JavaProject, file: string, text: string): CodeLens[] {
  const outline = parseJavaOutline(text);
  const declaration = outline.types[0];
  if (!declaration) return [];
  const at: CoreLocation = { file, range: declaration.nameRange };
  const lenses: CodeLens[] = [];
  const role = javaRole(project, file, outline);

  if (role.kind === 'model' || role.kind === 'enum') {
    const declarations = role.type.declarations.filter((d) => !d.generatedBy);
    lenses.push({ range: declaration.nameRange, command: showLocationsCommand(`items.xml: ${extensionList(declarations.map((d) => d.extension))}`, at, declarations.map((d) => toLocation(d.location))) });
  } else if (role.kind === 'dto') {
    const declarations = project.beans.get(role.className)!.declarations;
    lenses.push({ range: declaration.nameRange, command: showLocationsCommand(`beans.xml: ${extensionList(declarations.map((d) => d.extension))}`, at, declarations.map((d) => toLocation(d.location))) });
  }
  const beans = outline.qualifiedName ? project.spring.beansWithClass(outline.qualifiedName).filter((b) => b.topLevel) : [];
  if (beans.length) {
    const title = beans.length === 1 && beans[0]!.id ? `Spring bean: ${beans[0]!.id}` : `Spring beans: ${beans.length}`;
    lenses.push({ range: declaration.nameRange, command: showLocationsCommand(title, at, beans.map((b) => toLocation(b.location))) });
  }
  return lenses;
}

/** The bean a @Resource or @Qualifier name at the position resolves to. */
export function javaBeanAt(project: JavaProject, file: string, text: string, position: Position) {
  const beanName = parseJavaOutline(text).beanNames.find((b) => contains(b.valueRange, position));
  return beanName && project.spring.resolve(contextOf(project, file), beanName.name)?.bean;
}

export function javaDefinition(project: JavaProject, file: string, text: string, position: Position): Location[] {
  const named = processAt(project, text, position);
  if (named) return [{ uri: toUri(named.process.file), range: named.process.name?.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }];
  const outline = parseJavaOutline(text);
  const beanName = outline.beanNames.find((b) => contains(b.valueRange, position));
  if (beanName) {
    const bean = project.spring.resolve(contextOf(project, file), beanName.name)?.bean;
    const location = bean && beanLocation(bean);
    return location ? [location] : [];
  }

  const role = javaRole(project, file, outline);
  if (role.kind === 'model' || role.kind === 'enum') {
    if (outline.types[0] && contains(outline.types[0].nameRange, position)) return role.type.declarations.filter((d) => !d.generatedBy).map((d) => toLocation(d.location));
    const constant = outline.constants.find((c) => contains(c.nameRange, position) || contains(c.valueRange, position));
    if (constant?.name === '_TYPECODE') return role.type.declarations.filter((d) => !d.generatedBy).map((d) => toLocation(d.location));
    const qualifier = constant?.value ?? accessorProperty(outline, position);
    const attribute = qualifier && role.kind === 'model' ? project.types.findAttribute(role.type.code, qualifier) : undefined;
    return attribute ? [toLocation(attribute.attribute.location)] : [];
  }
  if (role.kind === 'dto') {
    const property = accessorProperty(outline, position);
    const found = property ? project.beans.propertiesOf(role.className).find((p) => p.property.name.toLowerCase() === property.toLowerCase()) : undefined;
    return found ? [toLocation(found.property.location)] : [];
  }
  return [];
}

export function javaHover(project: JavaProject, file: string, text: string, position: Position): Hover | undefined {
  const named = processAt(project, text, position);
  if (named) {
    const { process } = named;
    const where = process.name ? fileLink(path.basename(process.file), { file: process.file, range: process.name.range }) : process.file;
    const value = [
      `**${process.name?.value}**: business process${process.start ? `, starts at \`${process.start}\`` : ''}`,
      '',
      `${process.beans.length} actions; ${where}`,
    ].join('\n');
    return { contents: { kind: MarkupKind.Markdown, value }, range: named.range };
  }
  const outline = parseJavaOutline(text);
  const beanName = outline.beanNames.find((b) => contains(b.valueRange, position));
  if (!beanName) return undefined;
  return {
    contents: { kind: MarkupKind.Markdown, value: resolutionMarkdown(project.spring, contextOf(project, file), beanName.name) },
    range: beanName.valueRange,
  };
}

/**
 * Links for the class name under the cursor in any Java file, for the Java extension's hover:
 * a Model class to items.xml, a DTO to beans.xml, a class to its Spring beans.
 */
export function javaHoverLinks(project: JavaProject, file: string, text: string, position: Position): Command[] {
  const lines = new LineIndex(text);
  const word = identifierAt(text, lines.offsetAt(position));
  if (!word || !/^[A-Z]/.test(word.name)) return [];
  const outline = parseJavaOutline(text);
  const at: CoreLocation = { file, range: lines.range({ start: word.start, end: word.end }) };
  const commands: Command[] = [];

  const type = word.name.endsWith('Model') ? project.types.get(word.name.slice(0, -'Model'.length)) : project.types.get(word.name);
  if (type && (type.kind === 'item' ? word.name.endsWith('Model') : type.kind === 'enum')) {
    const declarations = type.declarations.filter((d) => !d.generatedBy);
    if (declarations.length) commands.push(showLocationsCommand('Open in items.xml', at, declarations.map((d) => toLocation(d.location))));
  }
  for (const className of qualify(outline, word.name)) {
    const bean = project.beans.get(className);
    if (bean) commands.push(showLocationsCommand('Open in beans.xml', at, bean.declarations.map((d) => toLocation(d.location))));
    const springBeans = project.spring.beansWithClass(className).filter((b) => b.topLevel);
    if (springBeans.length) commands.push(showLocationsCommand(`Show Spring beans (${springBeans.length})`, at, springBeans.map((b) => toLocation(b.location))));
  }
  return commands;
}

/**
 * The Spring context Java code runs in: a web module's web context for its web/src; for an
 * addon's acceleratoraddon/web/src, the web context of a storefront it's installed in (ant
 * addoninstall makes the storefront require it; or the context reads the addon's files); for
 * a class that only a web context has as a bean or scans (controllers of an OCC extension's
 * src), that web context; else core.
 */
function contextOf(project: JavaProject, file: string): string {
  const name = project.java.extensionOf(file);
  const extension = name ? project.model.extensions.find((e) => e.name === name) : undefined;
  if (!extension) return 'core';
  const className = project.java.qualifiedNameOf(file);
  const contexts = className ? project.spring.contextsOfClass(className) : [];
  const web = contexts.find((c) => c.startsWith('web:'));
  if (web && !contexts.some((c) => c === 'core' || c === 'global')) return web;
  if (extension.webModule && isInside(path.join(extension.dir, 'web'), file)) return project.spring.contextFor(file, extension.name);
  if (isInside(path.join(extension.dir, 'acceleratoraddon', 'web'), file)) {
    const storefront = project.model.extensions.find((e) => e.webModule && e.requires.includes(extension.name));
    if (storefront && project.spring.context(`web:${storefront.name}`)) return `web:${storefront.name}`;
    const reading = project.spring.contexts.find((c) => c.kind === 'web' && c.files.some((f) => isInside(extension.dir, f)));
    if (reading) return reading.id;
  }
  return 'core';
}

/** The property behind a getter/setter declared at the cursor: getWarrantyYears → warrantyYears. */
function accessorProperty(outline: JavaOutline, position: Position): string | undefined {
  const method = outline.methods.find((m) => contains(m.nameRange, position));
  const match = method && /^(?:get|set|is)([A-Z].*)$/.exec(method.name);
  return match ? match[1]!.charAt(0).toLowerCase() + match[1]!.slice(1) : undefined;
}

function extensionList(extensions: string[]): string {
  const unique = [...new Set(extensions)];
  return unique.length > 3 ? `${unique.slice(0, 3).join(', ')} +${unique.length - 3}` : unique.join(', ');
}

/** Where the getter of an attribute is in its generated Model class. */
export function modelAccessorLocation(project: { java: JavaFiles }, typeCode: string, qualifier: string): Location | undefined {
  const [file] = project.java.findGenerated(`${typeCode}Model`);
  if (!file) return undefined;
  const outline = parseJavaOutline(readText(file));
  const capitalized = qualifier.charAt(0).toUpperCase() + qualifier.slice(1);
  const method = outline.methods.find((m) => m.name === `get${capitalized}` || m.name === `is${capitalized}`);
  return method ? toLocation({ file, range: method.nameRange }) : undefined;
}

/** The generated class of an item type (`<code>Model`) or an enum type (`<code>` in an `enums` package). */
export function modelClassLocation(project: { java: JavaFiles }, type: TypeInfo): Location | undefined {
  const name = type.kind === 'item' ? `${type.code}Model` : type.code;
  const candidates =
    type.kind === 'item'
      ? project.java.findGenerated(name)
      : type.kind === 'enum'
        ? project.java.findGenerated(name).filter((f) => f.includes(`${path.sep}enums${path.sep}`))
        : [];
  const [file] = candidates;
  if (!file) return undefined;
  // Cheaper than an outline: code lenses ask for many of these at once.
  const text = readText(file);
  const match = new RegExp(`\\b(?:class|enum)\\s+(${name})\\b`).exec(text);
  const lines = new LineIndex(text);
  const start = match ? match.index + match[0].length - name.length : 0;
  return toLocation({ file, range: lines.range({ start, end: match ? start + name.length : 0 }) });
}
