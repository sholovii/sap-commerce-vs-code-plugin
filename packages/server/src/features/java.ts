// Java files: generated Model, enum and DTO classes link back to items.xml and beans.xml;
// classes used by Spring beans link to those beans; @Resource/@Qualifier names go to the bean;
// injected fields and setters have a lens to the bean Spring injects, by name or by type.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  chooseByType,
  FACTORY_BEAN,
  hasPrimaryConflict,
  isInside,
  identifierAt,
  injectedBeanName,
  isClassOf,
  noTypeLookup,
  javaCode,
  LineIndex,
  parseJavaInjections,
  parseJavaOutline,
  qualify,
  type BeanCandidate,
  type BeanIndex,
  type BeanTypeIndex,
  type JavaFiles,
  type JavaInjection,
  type SpringBean,
  type JavaOutline,
  type Location as CoreLocation,
  type Position,
  type Range,
  type ProjectModel,
  type SpringIndex,
  type TypeIndex,
  type TypeInfo,
  type InterceptorIndex,
  type InterceptorKinds,
  type PopulatorIndex,
  readText,
} from '@vscode-hybris/core';
import { MarkupKind, type CodeLens, type Hover, type Location } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { beanLocation, contains, fileLink, toLocation, toUri } from '../lsp';
import type { ProcessIndex, ProcessSummary } from '../processIndex';
import type { JavaHoverLink } from '../protocol';
import { beanMarkdown } from './beansXml';
import { showLocationsCommand } from './commands';
import type { FileKind, Here, LensSettings } from './fileKind';
import { flexibleSearchFixes } from './flexibleSearch';
import type { InterceptorSource } from './interceptors';
import { withInterceptors } from './itemsXml';
import { javaQueriesIn, javaQueryCompletions, javaQueryDefinition, javaQueryDiagnostics, javaQueryHover, javaQueryPrepareRename, javaQueryReferences, javaQueryRename, javaQueryType, type JavaQueryHere } from './javaQueries';
import { modelClassLocation } from './modelClasses';
import { propertyFeatures } from './properties';
import { resolutionMarkdown } from './springBeans';
import { typeMarkdown } from './typeMarkdown';

export interface JavaProject {
  model: ProjectModel;
  types: TypeIndex;
  beans: BeanIndex;
  spring: SpringIndex;
  java: JavaFiles;
  /** For process names in strings. */
  processes?: ProcessIndex;
  /** For the interceptors in a Model class's hover. */
  interceptors?(): InterceptorIndex;
  interceptorKinds?(className: string): InterceptorKinds;
  /** For the populators in a converter's hover. */
  populators?(): PopulatorIndex;
  /** A class's direct supertypes, for whether an @Autowired field's bean is of its type. */
  supertypesOf?(className: string): readonly string[] | undefined;
  /** The beans of each context by type, for the injections no bean name answers; undefined while it isn't built (the lenses go by name then). */
  beanTypes?(): BeanTypeIndex | undefined;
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

/** A generated class a name in Java stands for: a Model class, a generated enum, a DTO bean. */
type GeneratedTarget =
  | { kind: 'type'; type: TypeInfo; location: Location; range: Range }
  | { kind: 'dto'; className: string; location: Location; range: Range };

/**
 * The generated class under the cursor in any Java file, by its simple name: `ProductModel` is
 * item type Product's Model class, `WarrantyType` a generated enum, `ProductData` a DTO bean.
 * A name imported from elsewhere isn't one.
 */
function generatedAt(project: JavaProject, text: string, position: Position, outline: JavaOutline): GeneratedTarget | undefined {
  const lines = new LineIndex(text);
  const word = identifierAt(text, lines.offsetAt(position));
  if (!word || !/^[A-Z]/.test(word.name)) return undefined;
  const range = lines.range({ start: word.start, end: word.end });
  const imported = outline.imports.find((i) => i.endsWith(`.${word.name}`));
  const accepts = (file: string | undefined) => Boolean(file) && (!imported || project.java.qualifiedNameOf(file!) === imported);
  const type = word.name.endsWith('Model') ? project.types.get(word.name.slice(0, -'Model'.length)) : project.types.get(word.name);
  if (type && (type.kind === 'item' ? word.name.endsWith('Model') : type.kind === 'enum')) {
    const location = modelClassLocation(project, type);
    const [file] = type.kind === 'item' ? project.java.findGenerated(word.name) : project.java.findGenerated(word.name).filter((f) => f.includes(`${path.sep}enums${path.sep}`));
    if (location && accepts(file)) return { kind: 'type', type, location, range };
  }
  for (const className of qualify(outline, word.name)) {
    if (!project.beans.get(className)) continue;
    const file = project.java.find(className);
    if (!file) continue;
    const classText = readText(file);
    const match = new RegExp(`\\b(?:class|enum)\\s+(${word.name})\\b`).exec(classText);
    const start = match ? match.index + match[0].length - word.name.length : 0;
    const classLines = new LineIndex(classText);
    return { kind: 'dto', className, location: toLocation({ file, range: classLines.range({ start, end: match ? start + word.name.length : 0 }) }), range };
  }
  return undefined;
}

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

export function javaCodeLenses(project: JavaProject, file: string, text: string, settings: LensSettings = { injectedBeans: true }): CodeLens[] {
  const prepared = javaCode(text);
  const outline = parseJavaOutline(text, prepared);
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
  if (settings.injectedBeans) lenses.push(...injectedBeanLenses(project, file, text, outline, prepared));
  return lenses;
}

/**
 * A lens above each injected field and setter, to the bean Spring injects there, in the context the
 * class runs in (javaInjections.ts and core's beanTypes.ts have the rules):
 * - by name: the bean that wins the name Spring looks up, aliases followed; for @Autowired and
 *   @Inject only when its class may be of the field's type and no other bean of the type is primary;
 * - else by type (once `beanTypes` is built): the one primary bean of the type, else the only one
 *   (`Spring bean: <id>`), else all of them (`Spring beans: N`). Nothing: no lens.
 */
function injectedBeanLenses(project: JavaProject, file: string, text: string, outline: JavaOutline, prepared: ReturnType<typeof javaCode>): CodeLens[] {
  const injections = parseJavaInjections(text, prepared);
  if (!injections.length) return [];
  const context = contextOf(project, file);
  const typeOf = qualifiedTypes(file, outline);
  const lenses: CodeLens[] = [];
  for (const injection of injections) {
    const beans = injectedBeans(project, context, injection, typeOf(injection.type), outline.qualifiedName);
    const located = beans.flatMap((b) => beanLocation(b) ?? []);
    if (!located.length) continue;
    const title = beans.length === 1 ? `Spring bean: ${beans[0]!.id ?? beans[0]!.className ?? injectedBeanName(injection)}` : `Spring beans: ${beans.length}`;
    lenses.push({ range: injection.annotationRange, command: showLocationsCommand(title, { file, range: injection.memberRange }, located) });
  }
  return lenses;
}

/** The bean (or the beans Spring can't choose between) an injection gets; none when it can't be told. */
function injectedBeans(project: JavaProject, context: string, injection: JavaInjection, type: string | undefined, ownClass?: string): SpringBean[] {
  const name = injectedBeanName(injection);
  // A placeholder (`${…}`) is resolved by Spring from the properties: not followed here.
  if (!name || name.includes('${')) return [];
  const resolved = project.spring.resolve(context, name)?.bean;
  const byName = resolved && !resolved.abstract ? resolved : undefined;
  const lookup = noTypeLookup(injection, type);
  // @Resource takes the bean of its name whatever its type; by type only when its default name has none.
  if (injection.annotation === 'Resource' && (resolved || lookup)) return byName ? [byName] : [];
  const index = lookup ? undefined : project.beanTypes?.();
  const candidates = index && type ? index.candidates(context, type) : undefined;
  if (injection.annotation !== 'Resource') {
    const named = byName && mayBeOfType(project, context, injection, byName, type) ? byName : undefined;
    if (named && !(candidates && hasPrimaryConflict(candidates, named))) return [named];
  }
  if (!candidates) return [];
  // A bean of the class being injected counts only when no other does (a self reference).
  const self = (c: BeanCandidate) => Boolean(ownClass) && c.className === ownClass;
  return chooseByType(candidates, self)?.beans.map((c) => c.bean) ?? [];
}

/** Whether a bean may be of an @Autowired field's type: false only when its class is known not to be (and is no FactoryBean, whose bean its class doesn't tell). */
function mayBeOfType(project: JavaProject, context: string, injection: JavaInjection, bean: SpringBean, type: string | undefined): boolean {
  if (injection.array || !project.supertypesOf || !type) return true;
  const beanClass = project.spring.classOf(bean, context);
  if (!beanClass) return true;
  const supertypes = (c: string) => project.supertypesOf!(c);
  return isClassOf(beanClass, FACTORY_BEAN, supertypes) !== false || isClassOf(beanClass, type, supertypes) !== false;
}

/**
 * The qualified name of a type as written in the file: written qualified, imported, or a class of
 * the same package next to the file. Undefined when that can't be told (a wildcard import, a
 * java.lang class, a primitive), and then the type isn't checked.
 */
export function qualifiedTypes(file: string, outline: JavaOutline): (type: string) => string | undefined {
  const known = new Map<string, string | undefined>();
  return (type) => {
    if (known.has(type)) return known.get(type);
    let qualified: string | undefined;
    // Written qualified: a nested class (`a.b.Outer.Inner`) is left unchecked.
    if (/^[a-z_$][\w$]*\./.test(type)) qualified = type.split('.').filter((s) => /^[A-Z]/.test(s)).length === 1 ? type : undefined;
    else if (/^[A-Z]/.test(type)) {
      const [outer, ...inner] = type.split('.');
      const imported = outline.imports.find((i) => i.endsWith(`.${outer}`));
      const samePackage = !imported && existsSync(path.join(path.dirname(file), `${outer}.java`)) ? (outline.packageName ? `${outline.packageName}.${outer}` : outer) : undefined;
      const base = imported ?? samePackage;
      qualified = base && [base, ...inner].join('$');
    }
    known.set(type, qualified);
    return qualified;
  };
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
    if (attribute) return [toLocation(attribute.attribute.location)];
  }
  if (role.kind === 'dto') {
    const property = accessorProperty(outline, position);
    const found = property ? project.beans.propertiesOf(role.className).find((p) => p.property.name.toLowerCase() === property.toLowerCase()) : undefined;
    if (found) return [toLocation(found.property.location)];
  }
  // Another generated class used by name, in any Java file: its generated source.
  const generated = generatedAt(project, text, position, outline);
  return generated ? [generated.location] : [];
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
  if (!beanName) return generatedHover(project, text, position, outline);
  return {
    contents: { kind: MarkupKind.Markdown, value: resolutionMarkdown(project.spring, contextOf(project, file), beanName.name, project.populators?.()) },
    range: beanName.valueRange,
  };
}

/** A generated class's item type or DTO bean, with a link to the class; for when Red Hat Java gives no hover. */
function generatedHover(project: JavaProject, text: string, position: Position, outline: JavaOutline): Hover | undefined {
  const generated = generatedAt(project, text, position, outline);
  if (!generated) return undefined;
  const summary = generated.kind === 'type' ? withInterceptors(typeMarkdown(project.types, generated.type.code), interceptorSourceOf(project), generated.type.code) : beanMarkdown(project.beans, generated.className);
  if (!summary) return undefined;
  const classFile = URI.parse(generated.location.uri).fsPath;
  const link = `[${path.basename(classFile)}](${generated.location.uri}#L${generated.location.range.start.line + 1})`;
  return { contents: { kind: MarkupKind.Markdown, value: `${summary}\n\nGenerated class: ${link}` }, range: generated.range };
}

/** The project as a source of interceptors, when it is one. */
function interceptorSourceOf(project: JavaProject): InterceptorSource | undefined {
  const { interceptors, interceptorKinds } = project;
  return interceptors && interceptorKinds ? { types: project.types, interceptors: () => interceptors.call(project), interceptorKinds: (c) => interceptorKinds.call(project, c) } : undefined;
}

/**
 * The type for the Type Hierarchy view: a Model class (or generated enum) named at the cursor,
 * else the one this generated class is.
 */
export function javaModelType(project: JavaProject, file: string, text: string, position: Position): string | undefined {
  const outline = parseJavaOutline(text);
  const generated = generatedAt(project, text, position, outline);
  if (generated?.kind === 'type') return generated.type.code;
  const role = javaRole(project, file, outline);
  return role.kind === 'model' || role.kind === 'enum' ? role.type.code : undefined;
}

/**
 * Links for the class name under the cursor in any Java file, for the Java extension's hover:
 * a Model class to items.xml, a DTO to beans.xml, a class to its Spring beans.
 */
export function javaHoverLinks(project: JavaProject, file: string, text: string, position: Position): JavaHoverLink[] {
  const lines = new LineIndex(text);
  const word = identifierAt(text, lines.offsetAt(position));
  if (!word || !/^[A-Z]/.test(word.name)) return [];
  const outline = parseJavaOutline(text);
  const at: CoreLocation = { file, range: lines.range({ start: word.start, end: word.end }) };
  const commands: JavaHoverLink[] = [];

  const type = word.name.endsWith('Model') ? project.types.get(word.name.slice(0, -'Model'.length)) : project.types.get(word.name);
  if (type && (type.kind === 'item' ? word.name.endsWith('Model') : type.kind === 'enum')) {
    const declarations = type.declarations.filter((d) => !d.generatedBy);
    if (declarations.length) commands.push({ ...showLocationsCommand('Open in items.xml', at, declarations.map((d) => toLocation(d.location))), opens: 'itemsXml' });
  }
  for (const className of qualify(outline, word.name)) {
    const bean = project.beans.get(className);
    if (bean) commands.push({ ...showLocationsCommand('Open in beans.xml', at, bean.declarations.map((d) => toLocation(d.location))), opens: 'beansXml' });
    const springBeans = project.spring.beansWithClass(className).filter((b) => b.topLevel);
    if (springBeans.length) commands.push({ ...showLocationsCommand(`Show Spring beans (${springBeans.length})`, at, springBeans.map((b) => toLocation(b.location))), opens: 'springBeans' });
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
export function contextOf(project: JavaProject, file: string): string {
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
  // A Backoffice extension's code (widget controllers, actions) gets its fields from the
  // Backoffice's context, which holds the modules' beans.
  if (isInside(path.join(extension.dir, 'backoffice'), file)) {
    const backoffice = project.spring.context('web:backoffice')?.backofficeModules ? 'web:backoffice' : project.spring.contexts.find((c) => c.backofficeModules)?.id;
    if (backoffice) return backoffice;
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

/** The queries in the Java strings of the document (with the ones still being typed, for completion). */
function queriesHere(here: Here, partial = false): JavaQueryHere {
  return { project: here.project, uri: here.uri, text: here.text, offset: here.offset, queries: here.parsed(javaQueriesIn).of(here.project.types, partial) };
}

const javaProperties = propertyFeatures('java');

/** Java files: configuration properties and the queries in their strings answer first, then the rest of the Java features. */
export const javaFile: FileKind = {
  name: 'java',
  inProject: (_project, file) => file.endsWith('.java'),
  definition(here) {
    const property = javaProperties.definition(here);
    if (property) return property;
    const inQuery = javaQueryDefinition(queriesHere(here));
    return inQuery?.length ? inQuery : javaDefinition(here.project, here.file, here.text, here.position);
  },
  references: (here, includeDeclaration) => javaProperties.references(here, includeDeclaration) ?? javaQueryReferences(queriesHere(here), includeDeclaration) ?? null,
  hover: (here) => javaProperties.hover(here) ?? javaQueryHover(queriesHere(here)) ?? javaHover(here.project, here.file, here.text, here.position) ?? null,
  // In a Java string that holds a query, or is starting to.
  completion: (here) => javaQueryCompletions(queriesHere(here, true), { start: here.position, end: here.position }) ?? null,
  codeLenses: (here, settings) => javaCodeLenses(here.project, here.file, here.text, settings),
  compiledBean: (here) => javaBeanAt(here.project, here.file, here.text, here.position),
  hoverLinks: (here) => javaHoverLinks(here.project, here.file, here.text, here.position),
  // Asked by Show Item Type Hierarchy only: the view's provider isn't registered for Java, where Red Hat Java has its own.
  typeAt: (here) => javaQueryType(queriesHere(here)) ?? javaModelType(here.project, here.file, here.text, here.position),
  // F2 on a table alias in a query string; elsewhere nothing of ours, so Red Hat Java's rename is asked.
  prepareRename: { inProject: (here) => javaQueryPrepareRename(queriesHere(here)) },
  rename: { inProject: (here, newName) => javaQueryRename(queriesHere(here), newName) },
  problems: {
    checks: 'flexibleSearch',
    whileOpen: (document) => document.languageId === 'java' || document.uri.endsWith('.java'),
    open: (here) => javaQueryDiagnostics(here.project, queriesHere(here).queries, here.text),
  },
  // The same as in a query file.
  quickFixes: flexibleSearchFixes,
};
