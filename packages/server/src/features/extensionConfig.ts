// localextensions.xml and extensioninfo.xml: go to extension, completion, hover, diagnostics.
import path from 'node:path';
import {
  attributeValueAt,
  elementAt,
  LineIndex,
  parseXml,
  resolveDir,
  type ExtensionInfo,
  type ProjectModel,
} from '@vscode-hybris/core';
import { CompletionItemKind, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { toDiagnostic, toUri } from '../lsp';
import type { FileKind } from './fileKind';
import { extensionConfigOutline } from './outline';

export type ConfigFileKind = 'localextensions' | 'extensioninfo';

export function configFileKind(file: string): ConfigFileKind | undefined {
  const name = path.basename(file);
  return name === 'localextensions.xml' ? 'localextensions' : name === 'extensioninfo.xml' ? 'extensioninfo' : undefined;
}

/** An extension name or folder under the cursor; offsets of the attribute value. */
export interface ExtensionTarget {
  attribute: 'name' | 'dir';
  value: string;
  start: number;
  end: number;
}

export function extensionTargetAt(text: string, offset: number, kind: ConfigFileKind): ExtensionTarget | undefined {
  const element = elementAt(parseXml(text).root, offset);
  const value = element && attributeValueAt(element, offset);
  if (!element || !value) return undefined;
  const span = { value: value.value, start: value.valueRange.start, end: value.valueRange.end };
  if (kind === 'localextensions' && element.name === 'extension' && (value.name === 'name' || value.name === 'dir')) {
    return { attribute: value.name, ...span };
  }
  if (kind === 'extensioninfo' && element.name === 'requires-extension' && value.name === 'name') {
    return { attribute: 'name', ...span };
  }
  return undefined;
}

export function findExtension(project: ProjectModel, target: ExtensionTarget, file: string): ExtensionInfo | undefined {
  if (target.attribute === 'name') return project.available.find((e) => e.name === target.value);
  const dir = resolveDir(target.value, project.layout, file, emptyRange, []);
  return dir ? project.available.find((e) => e.dir === dir) : undefined;
}

export function extensionDefinition(project: ProjectModel, target: ExtensionTarget, file: string): Location[] {
  const extension = findExtension(project, target, file);
  return extension ? [{ uri: toUri(extension.file), range: extension.nameRange }] : [];
}

export function extensionHover(project: ProjectModel, target: ExtensionTarget, file: string): Hover | undefined {
  const extension = findExtension(project, target, file);
  if (!extension) return undefined;
  const loaded = project.extensions.find((e) => e.name === extension.name);
  const status = loaded
    ? `loaded (${loaded.reason}${loaded.requiredBy ? ` by \`${loaded.requiredBy}\`` : ''})`
    : 'not loaded';
  const lines = [
    `**${extension.name}**: ${extension.area} extension, ${status}`,
    '',
    `\`${path.relative(project.layout.binDir, extension.dir)}\``,
  ];
  if (extension.requires.length) lines.push('', `Requires ${extension.requires.map((r) => `\`${r}\``).join(', ')}`);
  return { contents: { kind: MarkupKind.Markdown, value: lines.join('\n') } };
}

export function extensionCompletions(project: ProjectModel, target: ExtensionTarget, text: string): CompletionItem[] {
  if (target.attribute !== 'name') return [];
  const lines = new LineIndex(text);
  const range = lines.range({ start: target.start, end: target.end });
  const loaded = new Set(project.extensions.map((e) => e.name));
  return project.available.map((e) => ({
    label: e.name,
    kind: CompletionItemKind.Module,
    detail: `${e.area}${loaded.has(e.name) ? ', loaded' : ''}`,
    documentation: path.relative(project.layout.binDir, e.dir),
    // Loaded extensions first, then the rest; both alphabetical.
    sortText: `${loaded.has(e.name) ? 0 : 1}${e.name}`,
    textEdit: { range, newText: e.name },
  }));
}

/** Discovery problems as diagnostics, by file. */
export function diagnosticsByFile(project: ProjectModel): Map<string, Diagnostic[]> {
  const byFile = new Map<string, Diagnostic[]>();
  for (const problem of project.problems) {
    if (!problem.file) continue;
    byFile.set(problem.file, [...(byFile.get(problem.file) ?? []), toDiagnostic(problem)]);
  }
  return byFile;
}

const emptyRange = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

/** localextensions.xml or extensioninfo.xml. */
function extensionConfigFile(kind: ConfigFileKind): FileKind {
  return {
    name: kind,
    inProject: (_project, file) => configFileKind(file) === kind,
    withoutProject: (path) => path.endsWith(`/${kind}.xml`),
    definition(here) {
      const target = extensionTargetAt(here.text, here.offset, kind);
      return target ? extensionDefinition(here.project.model, target, here.file) : null;
    },
    hover(here) {
      const target = extensionTargetAt(here.text, here.offset, kind);
      const hover = target && extensionHover(here.project.model, target, here.file);
      return hover && target ? { ...hover, range: here.range(target) } : null;
    },
    completion(here) {
      const target = extensionTargetAt(here.text, here.offset, kind);
      return target ? extensionCompletions(here.project.model, target, here.text) : null;
    },
    symbols: (here) => extensionConfigOutline(here.text),
  };
}

export const localExtensionsFile = extensionConfigFile('localextensions');
export const extensionInfoFile = extensionConfigFile('extensioninfo');
