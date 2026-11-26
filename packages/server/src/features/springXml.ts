// Spring XML: go to the class or to the bean that wins for a name, references, hover, completion.
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  attributeValueAt,
  elementAt,
  LineIndex,
  parseJavaOutline,
  parseXml,
  type JavaFiles,
  type Location as CoreLocation,
  type ProjectModel,
  type Range,
  type Registration,
  type SpringFile,
  type SpringIndex,
  readText,
} from '@vscode-hybris/core';
import { CompletionItemKind, MarkupKind, type CompletionItem, type Hover, type Location } from 'vscode-languageserver';
import { beanLocation, fileLink, overlaps, toLocation, toUri } from '../lsp';

export type SpringTarget =
  | { kind: 'class'; className: string; start: number; end: number }
  | { kind: 'reference'; name: string; start: number; end: number }
  | { kind: 'definition'; name: string; start: number; end: number }
  | { kind: 'import'; resource: string; start: number; end: number };

const REFERENCE_ATTRIBUTES = new Set(['ref', 'key-ref', 'value-ref', 'factory-bean', 'parent', 'depends-on']);
const ELEMENTS_WITH_BEAN_ATTRIBUTE = new Set(['ref', 'idref', 'lookup-method', 'replaced-method']);

export function springTargetAt(text: string, offset: number, java: JavaFiles): SpringTarget | undefined {
  const element = elementAt(parseXml(text).root, offset);
  const value = element && attributeValueAt(element, offset);
  if (!element || !value?.value) return undefined;
  const span = { start: value.valueRange.start, end: value.valueRange.end };
  const name = value.name;

  if (name === 'class') return { kind: 'class', className: value.value.trim(), ...span };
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
    return token && { kind: 'reference', name: token.text, start: token.start, end: token.end };
  }
  // <property name="targetClass" value="a.b.C"/> and similar.
  if (name === 'value' && /^[a-z_$][\w$]*(\.[\w$]+)+$/.test(value.value) && java.find(value.value)) {
    return { kind: 'class', className: value.value, ...span };
  }
  return undefined;
}

export function springDefinition(
  project: { model: ProjectModel; spring: SpringIndex; java: JavaFiles },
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
  }
}

export function springReferences(spring: SpringIndex, target: SpringTarget, includeDeclaration: boolean): Location[] {
  if (target.kind !== 'reference' && target.kind !== 'definition') return [];
  const declarations = includeDeclaration ? spring.registrationsOf(target.name).map(registrationLocation) : [];
  return [...declarations, ...spring.referencesTo(target.name).map((r) => r.location)].map(toLocation);
}

export function springHover(project: { spring: SpringIndex; java: JavaFiles }, target: SpringTarget, file: string): Hover | undefined {
  const value =
    target.kind === 'reference' || target.kind === 'definition'
      ? resolutionMarkdown(project.spring, project.spring.contextFor(file), target.name)
      : target.kind === 'class'
        ? classMarkdown(project, target.className)
        : undefined;
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

export function springCompletions(spring: SpringIndex, target: SpringTarget, text: string, file: string): CompletionItem[] {
  if (target.kind !== 'reference') return [];
  const lines = new LineIndex(text);
  const range = lines.range({ start: target.start, end: target.end });
  return spring.namesIn(spring.contextFor(file)).map((name) => ({
    label: name,
    kind: CompletionItemKind.Reference,
    textEdit: { range, newText: name },
  }));
}

/** Hover text explaining which bean a name resolves to; shared with Java @Resource names. */
export function resolutionMarkdown(spring: SpringIndex, contextId: string, name: string): string {
  const contextLabel = spring.context(contextId)?.label ?? contextId;
  const resolution = spring.resolve(contextId, name);
  if (!resolution) return `**${name}**: no bean or alias with this name in the ${contextLabel}`;
  const bean = resolution.bean;
  const lines = [
    `**${name}**${bean?.id && bean.id !== name ? ` → \`${bean.id}\`` : ''}${bean?.className ? ` (\`${bean.className}\`)` : ''}`,
    '',
    resolution.steps.map((s) => `${registrationKind(s)} in ${where(s)}`).join(' → '),
  ];
  if (bean?.parent) lines.push('', `Parent: \`${bean.parent}\``);
  if (resolution.replaced.length) {
    lines.push('', `Replaces ${resolution.replaced.map((r) => `${registrationKind(r)} in ${where(r)}`).join(', ')}`);
  }
  if (resolution.uncertain.length) {
    const winner = resolution.steps[0]!.extension;
    const others = [...new Set(resolution.uncertain.map((r) => `\`${r.extension}\``))].join(', ');
    lines.push(
      '',
      `**Not certain:** \`${winner}\` doesn't require ${others}, so the order the platform happens to load them in decides which one is used.`,
    );
  }
  lines.push('', `_${contextLabel}_`);
  return lines.join('\n');
}

function classMarkdown(project: { spring: SpringIndex; java: JavaFiles }, className: string): string {
  const location = classLocation(project.java, className);
  const beans = project.spring.beansWithClass(className).filter((b) => b.id);
  const lines = [`**${className}**`, '', location ? `Source in this project` : 'No source in this project (in a jar, or not built yet)'];
  if (beans.length) lines.push('', `Spring beans: ${beans.slice(0, 10).map((b) => `${fileLink(b.id!, b.location)} (${b.extension})`).join(', ')}`);
  return lines.join('\n');
}

/** The class declaration in its source file, or the file's start. */
export function classLocation(java: JavaFiles, className: string): Location | undefined {
  const file = java.find(className);
  if (!file) return undefined;
  const simple = className.slice(className.lastIndexOf('.') + 1).replace(/^.*\$/, '');
  let range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  try {
    const outline = parseJavaOutline(readText(file));
    range = (outline.types.find((t) => t.name === simple) ?? outline.types[0])?.nameRange ?? range;
  } catch {
    // Keep the file start.
  }
  return { uri: toUri(file), range };
}

/** bean, alias, `@Controller` class (found by a component scan) or `@Bean` method `WebConfig.x`. */
function registrationKind(r: Registration): string {
  if (r.bean?.beanMethod) return `\`@Bean\` method \`${r.bean.beanMethod}\``;
  return r.bean?.scanned ? `\`${r.bean.element}\` class` : r.kind;
}

/** A link to where a registration is written; for a compiled class, its jar or class folder. */
function where(r: Registration): string {
  const compiled = r.bean?.compiled;
  return compiled ? `\`${path.basename(compiled)}\` of ${r.extension} (compiled, no source)` : fileLink(r.extension, registrationLocation(r));
}

function registrationLocation(r: Registration): CoreLocation {
  return (r.kind === 'alias' ? r.alias?.location : r.bean?.location) ?? { file: '', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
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
