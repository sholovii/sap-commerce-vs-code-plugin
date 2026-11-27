// Configuration properties: from where Java, Spring XML and ImpEx read a key to the definition
// that wins, a hover with the value and the chain of files that define the key, and in the
// properties files themselves the same hover, Find References and, in local.properties and the
// optional config folder, completion of the keys the other files define. The checks of the
// `properties` kind (keys defined twice in one file, keys read that no file defines) are
// published with the project's problems.
import path from 'node:path';
import {
  checkPropertyFiles,
  checkPropertyReads,
  javaPropertyConstants,
  javaPropertyUses,
  parsePropertyEntries,
  setByPlatform,
  springPropertyUses,
  type PropertyDefinition,
  type PropertyIndex,
  type PropertyUse,
  type Range,
} from '@vscode-hybris/core';
import { CompletionItemKind, DiagnosticSeverity, InsertTextFormat, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { fileLink, toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import { propertiesLinks } from './documentFeatures';
import type { FileKind, Here } from './fileKind';

/** Where a definition comes from, for the hover's list. */
function sourceLabel(d: PropertyDefinition): string {
  const name = path.basename(d.file);
  switch (d.kind) {
    case 'build':
      return `build number, ${name}`;
    case 'advanced':
    case 'platform':
      return `platform, ${name}`;
    case 'extension':
    case 'production':
      return `${d.extension}, ${name}`;
    case 'local':
      return name;
    case 'optional':
      return `optional config folder, ${name}`;
  }
}

const code = (value: string) => (value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``);

/** The value of a key that wins, and every file that defines it, in the order they're read. */
export function propertyMarkdown(index: PropertyIndex, key: string): string {
  const definitions = index.definitions(key);
  const winner = definitions.at(-1);
  if (!winner) {
    const why = setByPlatform(key)
      ? 'The platform sets it at startup.'
      : "It may come from an environment variable (`y_…`), HYBRIS_RUNTIME_PROPERTIES or the cloud's configuration.";
    return `**${key}** isn't defined in any properties file the platform reads. ${why}`;
  }
  const lines = [`**${key}** = ${code(winner.value)}`];
  const expanded = index.expanded(key);
  if (expanded !== undefined && expanded !== winner.value) lines.push('', `Expands to ${code(expanded)}`);
  if (definitions.length === 1) lines.push('', `Defined in ${fileLink(sourceLabel(winner), { file: winner.file, range: winner.keyRange })}`);
  else {
    lines.push('', `Defined ${definitions.length} times, the last one wins:`, '');
    definitions.forEach((d, i) => lines.push(`${i + 1}. ${fileLink(sourceLabel(d), { file: d.file, range: d.keyRange })} ${code(d.value)}${i === definitions.length - 1 ? ' (wins)' : ''}`));
  }
  return lines.join('\n');
}

export function propertyHover(project: ProjectState, key: string, range: Range): Hover {
  return { contents: { kind: MarkupKind.Markdown, value: propertyMarkdown(project.propertyIndex(), key) }, range };
}

/** The definition that wins. */
export function propertyDefinition(project: ProjectState, key: string): Location[] {
  const winner = project.propertyIndex().winner(key);
  return winner ? [toLocation({ file: winner.file, range: winner.keyRange })] : [];
}

/** Where the key is read (Java, Spring XML, ImpEx), and with the declaration, where it's defined. */
export function propertyReferences(project: ProjectState, key: string, includeDeclaration: boolean): Location[] {
  const definitions = includeDeclaration ? project.propertyIndex().definitions(key).map((d) => toLocation({ file: d.file, range: d.keyRange })) : [];
  return [...definitions, ...project.propertyUses.usesOf(key).map((u) => toLocation(u))];
}

/** The property read at the cursor in Java (with the declaration of a constant it's read through), or Spring XML. */
export function propertyUseAt(kind: 'java' | 'springXml', here: Here): { key: string; range: Range } | undefined {
  const uses: PropertyUse[] = kind === 'java' ? [...javaPropertyUses(here.text), ...javaPropertyConstants(here.text)] : springPropertyUses(here.text);
  const use = uses.find((u) => here.offset >= u.span.start && here.offset <= u.span.end);
  return use && { key: use.key, range: here.range(use.span) };
}

/** Definition, hover and references for a property read at the cursor, or null to let the file's other features answer. */
export function propertyFeatures(kind: 'java' | 'springXml') {
  return {
    definition: (here: Here) => {
      const use = propertyUseAt(kind, here);
      return use ? propertyDefinition(here.project, use.key) : undefined;
    },
    hover: (here: Here) => {
      const use = propertyUseAt(kind, here);
      return use ? propertyHover(here.project, use.key, use.range) : undefined;
    },
    references: (here: Here, includeDeclaration: boolean) => {
      const use = propertyUseAt(kind, here);
      return use ? propertyReferences(here.project, use.key, includeDeclaration) : undefined;
    },
  };
}

/** The key of the properties line at the cursor. */
function keyAt(here: Here): { key: string; range: Range } | undefined {
  const entry = parsePropertyEntries(here.text).find((e) => here.offset >= e.keyStart && here.offset <= e.keyEnd);
  return entry && { key: entry.key, range: here.range({ start: entry.keyStart, end: entry.keyEnd }) };
}

/** local.properties and the optional config folder's files: where a project sets its own values. */
function isLocalConfig(project: ProjectState, file: string): boolean {
  const source = project.propertyIndex().sources.find((s) => s.file === file);
  return source ? source.kind === 'local' || source.kind === 'optional' : path.basename(file) === 'local.properties';
}

/** Snippet text: `$`, `}` and `\` taken literally. */
const snippetText = (text: string) => text.replace(/[$}\\]/g, '\\$&');

/** Keys the other files define, on a line that has no value yet: the key, `=`, and its value to change. */
function keyCompletions(here: Here): CompletionItem[] | null {
  if (!isLocalConfig(here.project, here.file)) return null;
  const lineStart = here.text.lastIndexOf('\n', here.offset - 1) + 1;
  const before = here.text.slice(lineStart, here.offset);
  if (!/^[ \t]*[^\s#!=:]*$/.test(before)) return null;
  const typed = before.trimStart();
  const start = here.offset - typed.length;
  const lineEnd = here.text.indexOf('\n', here.offset);
  const rest = here.text.slice(here.offset, lineEnd < 0 ? undefined : lineEnd).replace(/\r$/, '');
  // Only the key is replaced when the line has more after it.
  const keyEnd = here.offset + (/^[^\s=:]*/.exec(rest)?.[0].length ?? 0);
  const keyOnly = here.text.slice(keyEnd, lineEnd < 0 ? undefined : lineEnd).trim().length > 0;
  const range = here.range({ start, end: keyEnd });
  const index = here.project.propertyIndex();
  const own = new Set(index.definitionsIn(here.file).map((d) => d.key));
  const items: CompletionItem[] = [];
  for (const key of index.keys()) {
    const elsewhere = index.definitions(key).filter((d) => d.file !== here.file);
    const winner = elsewhere.at(-1);
    if (!winner || own.has(key)) continue;
    items.push({
      label: key,
      kind: CompletionItemKind.Property,
      detail: winner.value,
      documentation: { kind: MarkupKind.Markdown, value: propertyMarkdown(index, key) },
      textEdit: { range, newText: keyOnly ? key : `${key}=\${1:${snippetText(winner.value)}}` },
      insertTextFormat: keyOnly ? InsertTextFormat.PlainText : InsertTextFormat.Snippet,
    });
  }
  return items;
}

/** The properties files the platform reads: links on the Spring files they list, and the property features. */
export const propertiesFile: FileKind = {
  name: 'properties',
  inProject: (project, file) => file.endsWith('.properties') && project.isPropertiesFile(file),
  definition(here) {
    const at = keyAt(here);
    if (!at) return null;
    // The other definitions of the key, in the order they're read.
    return here.project
      .propertyIndex()
      .definitions(at.key)
      .filter((d) => !(d.file === here.file && d.keyRange.start.line === at.range.start.line))
      .map((d) => toLocation({ file: d.file, range: d.keyRange }));
  },
  hover(here) {
    const at = keyAt(here);
    return at ? propertyHover(here.project, at.key, at.range) : null;
  },
  references(here, includeDeclaration) {
    const at = keyAt(here);
    return at ? propertyReferences(here.project, at.key, includeDeclaration) : null;
  },
  completion: keyCompletions,
  links: {
    of: (project, file) => ['project.properties', 'local.properties'].includes(path.basename(file)) || (file.endsWith('.properties') && project.isPropertiesFile(file)),
    links: (project, _file, text) => propertiesLinks(project.springResources, project.model.extensions, text),
  },
};

const SEVERITY = { warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information };

/**
 * The problems of the `properties` checks: keys defined twice in local.properties, the optional
 * config folder and the own extensions' files; keys read without a default that no file defines,
 * in the own extensions' Java (not their tests) and Spring XML, once every file was read.
 */
export function propertiesDiagnosticsByFile(project: ProjectState): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const index = project.propertyIndex();
  const problems = checkPropertyFiles(index, (s) => s.kind === 'local' || s.kind === 'optional' || Boolean(s.extension && own.has(s.extension)));
  if (project.propertyUses.warmed) {
    const reads = project.propertyUses
      .all()
      .filter(({ file }) => file.kind !== 'impex' && !file.inTests && file.extension !== undefined && own.has(file.extension))
      .flatMap(({ uses }) => uses);
    problems.push(...checkPropertyReads(index, reads, Boolean(project.layout.platformDir)));
  }
  const result = new Map<string, Diagnostic[]>();
  for (const p of problems) {
    const diagnostic: Diagnostic = { severity: SEVERITY[p.severity], range: p.location.range, message: p.message, source: 'SAP Commerce', code: p.code };
    result.set(p.location.file, [...(result.get(p.location.file) ?? []), diagnostic]);
  }
  return result;
}
