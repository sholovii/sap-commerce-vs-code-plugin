// What Spring XML shares with the files that name beans and classes (business processes, Java,
// beans.xml): where a class is, which bean a name resolves to, and the uses of a name.
import path from 'node:path';
import { parseJavaOutline, readText, type JavaFiles, type Location as CoreLocation, type PopulatorIndex, type Registration, type SpringIndex } from '@vscode-hybris/core';
import type { Location } from 'vscode-languageserver';
import { fileLink, toLocation, toUri } from '../lsp';
import { mergeDirectivesMarkdown } from './mergeDirectives';
import { populatorsMarkdown } from './populators';
import type { SpringTarget } from './springXml';

export function springReferences(spring: SpringIndex, target: SpringTarget, includeDeclaration: boolean): Location[] {
  if (target.kind !== 'reference' && target.kind !== 'definition') return [];
  const declarations = includeDeclaration ? spring.registrationsOf(target.name).map(registrationLocation) : [];
  return [...declarations, ...spring.referencesTo(target.name).map((r) => r.location)].map(toLocation);
}

/**
 * Hover text explaining which bean a name resolves to; shared with Java @Resource names. With
 * `populators`, a converter's populators too, the converters a populator is in, and what list
 * and map merge directives add to the bean (or, on a directive, what it adds where).
 */
export function resolutionMarkdown(spring: SpringIndex, contextId: string, name: string, populators?: PopulatorIndex): string {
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
  const assembled = populators ? populatorsMarkdown(populators, contextId, name) : [];
  if (assembled.length) lines.push('', ...assembled);
  const merged = populators?.merges && bean ? mergeDirectivesMarkdown(populators.merges, contextId, bean, populators.forName(contextId, name)?.kind === 'list') : [];
  if (merged.length) lines.push('', ...merged);
  lines.push('', `_${contextLabel}_`);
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

export function registrationLocation(r: Registration): CoreLocation {
  return (r.kind === 'alias' ? r.alias?.location : r.bean?.location) ?? { file: '', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } };
}
