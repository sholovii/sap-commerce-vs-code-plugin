// beans.xml: navigation between bean declarations, their classes and generated DTOs; hover.
import {
  attributeValueAt,
  elementAt,
  parseXml,
  type BeanIndex,
  type JavaFiles,
  type Location as CoreLocation,
  type Range,
} from '@vscode-hybris/core';
import { MarkupKind, type CodeLens, type Hover, type Location } from 'vscode-languageserver';
import { fileLink, overlaps, toLocation } from '../lsp';
import { showLocationsCommand } from './commands';
import type { FileKind } from './fileKind';
import { beansOutline } from './outline';
import { classLocation } from './springBeans';
import { propertyMappingReferences } from './fieldMappings';

export type BeansTarget =
  | { kind: 'bean'; className: string; start: number; end: number }
  | { kind: 'class'; className: string; start: number; end: number }
  | { kind: 'property'; owner: string; name: string; start: number; end: number };

const BEAN_ELEMENTS = new Set(['bean', 'enum', 'event']);

export function beansTargetAt(text: string, offset: number): BeansTarget | undefined {
  const element = elementAt(parseXml(text).root, offset);
  const value = element && attributeValueAt(element, offset);
  if (!element || !value?.value) return undefined;
  if (BEAN_ELEMENTS.has(element.name) && value.name === 'class') {
    return { kind: 'bean', className: value.value, start: value.valueRange.start, end: value.valueRange.end };
  }
  if (BEAN_ELEMENTS.has(element.name) && value.name === 'extends') {
    return { kind: 'class', className: value.value, start: value.valueRange.start, end: value.valueRange.end };
  }
  if (element.name === 'property' && value.name === 'type') {
    // The qualified class name under the cursor inside a type such as java.util.List<a.B>.
    const raw = text.slice(value.valueRange.start, value.valueRange.end).replaceAll('&lt;', '<   ').replaceAll('&gt;', '>   ');
    for (const m of raw.matchAll(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/g)) {
      const start = value.valueRange.start + m.index;
      if (offset >= start && offset <= start + m[0].length) return { kind: 'class', className: m[0], start, end: start + m[0].length };
    }
  }
  if (element.name === 'property' && value.name === 'name') {
    const owner = element.parent && BEAN_ELEMENTS.has(element.parent.name) ? element.parent.attributes.find((a) => a.name === 'class')?.value : undefined;
    if (owner) return { kind: 'property', owner, name: value.value, start: value.valueRange.start, end: value.valueRange.end };
  }
  return undefined;
}

export function beansDefinition(project: { beans: BeanIndex; java: JavaFiles }, target: BeansTarget, file: string, cursor: Range): Location[] {
  const notHere = (l: CoreLocation) => !(l.file === file && overlaps(l.range, cursor));
  if (target.kind === 'bean') {
    const others = project.beans.get(target.className)?.declarations.map((d) => d.location).filter(notHere).map(toLocation) ?? [];
    const generated = classLocation(project.java, target.className);
    return [...others, ...(generated ? [generated] : [])];
  }
  if (target.kind === 'class') {
    const bean = project.beans.get(target.className);
    if (bean) return [toLocation(bean.declarations[0]!.location)];
    const source = classLocation(project.java, target.className);
    return source ? [source] : [];
  }
  const declarations = (project.beans.get(target.owner)?.declarations ?? [])
    .flatMap((d) => d.properties.filter((p) => p.name === target.name).map((p) => p.location))
    .filter(notHere);
  return declarations.map(toLocation);
}

export function beansReferences(beans: BeanIndex, target: BeansTarget, includeDeclaration: boolean): Location[] {
  const className = target.kind === 'property' ? undefined : target.className;
  if (!className) return [];
  const declarations = includeDeclaration ? (beans.get(className)?.declarations.map((d) => d.location) ?? []) : [];
  return [...declarations, ...beans.referencesTo(className).map((r) => r.location)].map(toLocation);
}

export function beansHover(beans: BeanIndex, target: BeansTarget): Hover | undefined {
  const value = target.kind === 'property' ? propertyMarkdown(beans, target.owner, target.name) : beanMarkdown(beans, target.className);
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

export function beanMarkdown(beans: BeanIndex, className: string): string | undefined {
  const bean = beans.get(className);
  if (!bean) return undefined;
  const [first, ...rest] = bean.declarations;
  const lines = [`**${bean.simpleName}**: ${bean.kind === 'bean' ? 'DTO bean' : bean.kind} \`${bean.className}\``, ''];
  lines.push(`Declared in ${fileLink(first!.extension, first!.location)}${rest.length ? `; extended in ${rest.map((d) => fileLink(d.extension, d.location)).join(', ')}` : ''}.`, '');
  const description = bean.declarations.find((d) => d.description)?.description;
  if (description) lines.push(description, '');
  if (bean.extends) lines.push(`Extends \`${bean.extends}\``, '');
  if (bean.kind === 'enum') {
    lines.push(`Values: ${bean.values.map((v) => `\`${v.name}\``).join(', ')}`);
  } else if (bean.properties.length) {
    lines.push('| Property | Type | Extension |', '|---|---|---|');
    for (const p of bean.properties.slice(0, 25)) lines.push(`| \`${p.name}\` | \`${p.type}\` | ${p.extension} |`);
    if (bean.properties.length > 25) lines.push(`| _and ${bean.properties.length - 25} more_ | | |`);
  }
  return lines.join('\n');
}

function propertyMarkdown(beans: BeanIndex, owner: string, name: string): string | undefined {
  const found = beans.propertiesOf(owner).find((p) => p.property.name === name);
  if (!found) return undefined;
  const p = found.property;
  const lines = [`**${found.declaredOn.slice(found.declaredOn.lastIndexOf('.') + 1)}.${p.name}**: \`${p.type}\``, '', `Declared in ${fileLink(p.extension, p.location)}.`];
  if (p.description) lines.push('', p.description);
  return lines.join('\n');
}

/** "Go to the generated class" above each bean declaration in a beans.xml. */
export function beansCodeLenses(project: { beans: BeanIndex; java: JavaFiles }, file: string): CodeLens[] {
  const parsed = project.beans.files.find((f) => f.file === file);
  return (parsed?.beans ?? []).flatMap((declaration) => {
    const generated = classLocation(project.java, declaration.className);
    if (!generated) return [];
    const simple = declaration.className.slice(declaration.className.lastIndexOf('.') + 1);
    return [{ range: declaration.location.range, command: showLocationsCommand(`${simple}.java`, declaration.location, [generated]) }];
  });
}

/** *-beans.xml files. */
export const beansFile: FileKind = {
  name: 'beans',
  inProject: (project, file) => project.isBeansFile(file),
  withoutProject: (path) => path.endsWith('-beans.xml'),
  definition(here) {
    const target = beansTargetAt(here.text, here.offset);
    return target ? beansDefinition(here.project, target, here.file, here.range(target)) : null;
  },
  references(here, includeDeclaration) {
    const target = beansTargetAt(here.text, here.offset);
    if (!target) return null;
    // A property: the field-level mappings that name it, and its declarations.
    if (target.kind === 'property') {
      const declarations = includeDeclaration ? beansDefinition(here.project, target, '', here.range(target)) : [];
      return [...declarations, ...propertyMappingReferences(here.project.fieldMappings(), target.owner, target.name)];
    }
    return beansReferences(here.project.beans, target, includeDeclaration);
  },
  hover(here) {
    const target = beansTargetAt(here.text, here.offset);
    const hover = target && beansHover(here.project.beans, target);
    return hover && target ? { ...hover, range: here.range(target) } : null;
  },
  codeLenses: (here) => beansCodeLenses(here.project, here.file),
  symbols: (here) => beansOutline(here.text),
};
