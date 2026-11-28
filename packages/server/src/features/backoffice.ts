// Backoffice config (*-backoffice-config.xml): go to definition, hover and completion on type
// codes and attribute paths, and the problems of the custom extensions' files.
import { existsSync } from 'node:fs';
import {
  backofficeConfigPath,
  backofficeSlotAt,
  checkBackoffice,
  LineIndex,
  parseBackofficeConfig,
  referencedType,
  type BackofficeFile,
  type BackofficeProblemCode,
  type InheritedAttribute,
  type TypeIndex,
  type TypeInfo,
  readText,
} from '@vscode-hybris/core';
import { DiagnosticSeverity, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import type { FileKind } from './fileKind';
import { backofficeOutline } from './outline';
import { attributeFix, typeFix, type QuickFixes } from './quickFixes';
import { attributeMarkdown, typeMarkdown } from './typeMarkdown';
import { attributeCompletionItems, typeCompletionItems } from './typeItems';

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };

/** What the cursor is on: a type, or an attribute reached through the path before it. */
type Target = { kind: 'type'; type: TypeInfo; start: number; end: number } | { kind: 'attribute'; attribute: InheritedAttribute; start: number; end: number };

/** The type at `index` of a path from `owner`: catalogVersion.catalog.id at 2 is Catalog. */
function ownerAt(types: TypeIndex, owner: string | undefined, segments: string[], index: number): TypeInfo | undefined {
  let type = owner ? types.get(owner) : undefined;
  for (let i = 0; i < index && type; i++) type = referencedType(types, type, segments[i]!);
  return type;
}

function targetAt(project: ProjectState, file: BackofficeFile, text: string, offset: number): Target | undefined {
  const at = backofficeSlotAt(file, text, offset);
  if (!at) return undefined;
  const types = project.types;
  if (at.slot.kind === 'type') {
    const type = types.get(at.segments[0]!);
    return type && { kind: 'type', type, start: at.segmentStart, end: at.segmentEnd };
  }
  const owner = ownerAt(types, at.slot.owner, at.segments, at.index);
  const attribute = owner && types.findAttribute(owner.code, at.segments[at.index]!);
  return attribute && { kind: 'attribute', attribute, start: at.segmentStart, end: at.segmentEnd };
}

export function backofficeDefinition(project: ProjectState, file: BackofficeFile, text: string, offset: number): Location[] | null {
  const target = targetAt(project, file, text, offset);
  if (!target) return null;
  if (target.kind === 'type') {
    const type = target.type;
    return (type.creator ? [type.creator.location] : type.declarations.map((d) => d.location)).map(toLocation);
  }
  const key = target.attribute.attribute.qualifier.toLowerCase();
  return (project.types.get(target.attribute.declaredOn)?.attributes ?? []).filter((a) => a.qualifier.toLowerCase() === key).map((a) => toLocation(a.location));
}

export function backofficeHover(project: ProjectState, file: BackofficeFile, text: string, offset: number): Hover | null {
  const target = targetAt(project, file, text, offset);
  if (!target) return null;
  const value =
    target.kind === 'type'
      ? typeMarkdown(project.types, target.type.code)
      : attributeMarkdown(project.types, target.attribute.declaredOn, target.attribute.attribute.qualifier);
  if (!value) return null;
  return { contents: { kind: MarkupKind.Markdown, value }, range: new LineIndex(text).range({ start: target.start, end: target.end }) };
}

export function backofficeCompletions(project: ProjectState, file: BackofficeFile, text: string, offset: number): CompletionItem[] | null {
  const at = backofficeSlotAt(file, text, offset);
  if (!at) return null;
  const range = new LineIndex(text).range({ start: at.segmentStart, end: at.segmentEnd });
  if (at.slot.kind === 'type') return typeCompletionItems(project.types, range);
  const owner = ownerAt(project.types, at.slot.owner, at.segments, at.index);
  return owner ? attributeCompletionItems(project.types, owner, range) : null;
}

/** Problems of the custom extensions' Backoffice config. */
export function backofficeDiagnosticsByFile(project: ProjectState, openText: (file: string) => string | undefined): Map<string, Diagnostic[]> {
  const own = project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other');
  const files = own.flatMap((e) => {
    const file = backofficeConfigPath(e.dir, e.name);
    const text = openText(file) ?? (existsSync(file) ? readText(file) : undefined);
    return text === undefined ? [] : [parseBackofficeConfig(text, file, e.name)];
  });
  const problems = checkBackoffice(files, project.types, {
    platformInstalled: Boolean(project.layout.platformDir),
    isOwn: () => true,
    extensions: new Set(project.model.extensions.map((e) => e.name)),
  });
  const result = new Map<string, Diagnostic[]>();
  for (const p of problems) {
    const diagnostic: Diagnostic = { severity: SEVERITY[p.severity], range: p.location.range, message: p.message, source: 'SAP Commerce', code: p.code, ...(p.data ? { data: p.data } : {}) };
    result.set(p.location.file, [...(result.get(p.location.file) ?? []), diagnostic]);
  }
  return result;
}

/** The parsed open file; the key of the document cache. */
const parseOpenFile = (text: string, file: string): BackofficeFile => parseBackofficeConfig(text, file, '');

const backofficeFixes: QuickFixes<BackofficeProblemCode> = { checks: 'backoffice', byCode: { 'unknown-type': typeFix, 'unknown-attribute': attributeFix } };

/** *-backoffice-config.xml files. Their problems are published with the project's (backofficeDiagnosticsByFile). */
export const backofficeFile: FileKind = {
  name: 'backoffice',
  inProject: (_project, file) => file.endsWith('-backoffice-config.xml'),
  withoutProject: (path) => path.endsWith('-backoffice-config.xml'),
  definition: (here) => backofficeDefinition(here.project, here.parsed(parseOpenFile), here.text, here.offset),
  hover: (here) => backofficeHover(here.project, here.parsed(parseOpenFile), here.text, here.offset),
  completion: (here) => backofficeCompletions(here.project, here.parsed(parseOpenFile), here.text, here.offset),
  typeAt(here) {
    const target = targetAt(here.project, here.parsed(parseOpenFile), here.text, here.offset);
    return target?.kind === 'type' ? target.type.code : undefined;
  },
  symbols: (here) => backofficeOutline(here.text),
  quickFixes: backofficeFixes,
};
