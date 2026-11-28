// Type localization files (`resources/localization/<extension>-locales_<language>.properties`):
// in a key, Go to Definition to the type, attribute or enum value in items.xml, a hover with what
// it names and its value in every language found, Find References to the same key in the other
// files, and completion of types, attributes, enum values and the `name`/`description` field. In
// items.xml, Find References lists the keys and the hover the names. The checks of the
// `localization` kind are published with the project's problems.
import {
  checkLocalizationFile,
  checkMissingNames,
  keyParts,
  parsePropertyEntries,
  resolveTypeKey,
  typeKeyShape,
  type KeyTarget,
  type LocalizationField,
  type LocalizationProblem,
  type LocalizationProblemCode,
  type LocalizedValue,
  type TypeKeyShape,
} from '@vscode-hybris/core';
import { CompletionItemKind, DiagnosticSeverity, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { fileLink, toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import type { FileKind, Here } from './fileKind';
import { closestNames, typeFix, type Fix, type QuickFixes } from './quickFixes';

/** What Find References and the hover in items.xml ask about (the shape of items.xml's targets). */
export type LocalizedTarget = { kind: 'type'; code: string } | { kind: 'attribute'; owner: string; qualifier: string } | { kind: 'enumValue'; enumCode: string; value: string };

/** The key at the cursor of a localization file, with what part of it the cursor is on. */
interface KeyHere {
  key: string;
  shape: TypeKeyShape;
  /** Offsets of the key in the document. */
  start: number;
  end: number;
  part: 'type' | 'member' | 'field';
}

function keyHere(here: Here): KeyHere | undefined {
  const entry = parsePropertyEntries(here.text).find((e) => here.offset >= e.keyStart && here.offset <= e.keyEnd);
  if (!entry || here.text.slice(entry.keyStart, entry.keyEnd) !== entry.key) return undefined;
  const shape = typeKeyShape(entry.key);
  if (!shape) return undefined;
  const parts = keyParts(shape, here.project.types);
  // `type.` counts as the type's part, the dot before the field as the member's (or the type's).
  const at = here.offset - entry.keyStart;
  const part = at <= parts.type.end ? 'type' : parts.member && at <= parts.member.end ? 'member' : 'field';
  return { key: entry.key, shape, start: entry.keyStart, end: entry.keyEnd, part };
}

/** Text of a value in Markdown, its special characters taken literally. */
const plain = (value: string) => value.replace(/[\\`*_[\]<>#|]/g, '\\$&').replace(/\s+/g, ' ');

/** The values of one field in each language, each language a link to its key. */
export function valuesLine(label: string, values: readonly LocalizedValue[]): string | undefined {
  if (!values.length) return undefined;
  return `${label}: ${values.map((v) => `${fileLink(v.language, { file: v.entry.file, range: v.entry.keyRange })} ${plain(v.value)}`).join(' · ')}`;
}

const FIELD_LABEL: Record<LocalizationField, string> = { name: 'Names', description: 'Descriptions' };

/** The values the platform takes for what a key names, in each language found. */
function valuesOf(project: ProjectState, target: KeyTarget, field: LocalizationField): LocalizedValue[] {
  const index = project.localizations.index();
  switch (target.kind) {
    case 'type':
      return index.typeNames(target.type.code, field);
    case 'attribute':
      return index.attributeNames(project.types, target.type.code, target.qualifier, field);
    case 'enumValue':
      return field === 'name' ? index.enumValueNames(target.type.code, target.value.code) : [];
    default:
      return [];
  }
}

function targetMarkdown(target: KeyTarget): string {
  switch (target.kind) {
    case 'type':
      return `**${target.type.code}**: ${target.type.kind === 'item' ? 'item type' : `${target.type.kind} type`}${target.type.creator ? `, created in ${fileLink(target.type.creator.extension, target.type.creator.location)}` : ''}`;
    case 'attribute': {
      const a = target.attribute;
      const on = a.declaredOn.toLowerCase() === target.type.code.toLowerCase() ? '' : `, declared on ${a.declaredOn}`;
      return `**${target.type.code}.${a.attribute.qualifier}**: attribute${on}, in ${fileLink(a.attribute.extension, a.attribute.location)}`;
    }
    case 'enumValue':
      return `**${target.type.code}.${target.value.code}**: enum value, in ${fileLink(target.value.extension, target.value.location)}`;
    case 'unknownType':
      return target.madeFor
        ? `**${target.code}**: the map type the platform makes for the localized relation ${target.madeFor}`
        : `No loaded extension declares the type **${target.code}**: the key names nothing.`;
    case 'unknownMember':
      return target.uncertain
        ? `${target.type.code} has no attribute **${target.member}** in items.xml; it's ${target.uncertain}.`
        : `${target.type.code} and its supertypes and subtypes have no ${target.type.kind === 'enum' ? 'value or attribute' : 'attribute'} **${target.member}**: the key names nothing.`;
    case 'unclear':
      return 'No type of this name: not a key the platform reads for a type.';
  }
}

function hover(here: Here): Hover | null {
  const at = keyHere(here);
  if (!at) return null;
  const target = resolveTypeKey(at.shape, here.project.types);
  const lines = [targetMarkdown(target)];
  const values = valuesLine(FIELD_LABEL[at.shape.field], valuesOf(here.project, target, at.shape.field));
  if (values) lines.push('', values);
  if (target.kind === 'enumValue' && at.shape.field === 'description') lines.push('', 'The platform reads only a name for enum values.');
  const ref = here.project.localizations.refOf(here.file);
  if (ref && !ref.read) lines.push('', `The platform doesn't read this file: its name doesn't start with \`${ref.extension}-locales_\`.`);
  return { contents: { kind: MarkupKind.Markdown, value: lines.join('\n') }, range: here.range({ start: at.start, end: at.end }) };
}

function definition(here: Here): Location[] | null {
  const at = keyHere(here);
  if (!at) return null;
  const types = here.project.types;
  const target = resolveTypeKey(at.shape, types);
  const typeLocation = (code: string) => {
    const info = types.get(code);
    const declaration = info?.creator ?? info?.declarations[0];
    return declaration ? [toLocation(declaration.location)] : [];
  };
  if (at.part === 'type') return typeLocation(keyParts(at.shape, types).type.code);
  switch (target.kind) {
    case 'type':
      return typeLocation(target.type.code);
    case 'attribute':
      return [toLocation(target.attribute.attribute.location)];
    case 'enumValue':
      return [toLocation(target.value.location)];
    default:
      return [];
  }
}

/** The same thing's keys in every file (and with the declaration, its declaration in items.xml). */
function references(here: Here, includeDeclaration: boolean): Location[] | null {
  const at = keyHere(here);
  if (!at) return null;
  const types = here.project.types;
  const target = resolveTypeKey(at.shape, types);
  const asked: LocalizedTarget | undefined =
    target.kind === 'type'
      ? { kind: 'type', code: target.type.code }
      : target.kind === 'attribute'
        ? { kind: 'attribute', owner: target.type.code, qualifier: target.qualifier }
        : target.kind === 'enumValue'
          ? { kind: 'enumValue', enumCode: target.type.code, value: target.value.code }
          : undefined;
  const keys = asked ? localizationReferences(here.project, asked) : here.project.localizations.index().keysOf(at.shape.middle).map((e) => toLocation({ file: e.file, range: e.keyRange }));
  const declarations =
    !includeDeclaration || !asked
      ? []
      : target.kind === 'type'
        ? target.type.declarations.map((d) => toLocation(d.location))
        : target.kind === 'attribute'
          ? [toLocation(target.attribute.attribute.location)]
          : target.kind === 'enumValue'
            ? [toLocation(target.value.location)]
            : [];
  return [...declarations, ...keys];
}

/** Keys of the type, attribute or enum value: for Find References from items.xml and from a key. */
export function localizationReferences(project: ProjectState, target: LocalizedTarget): Location[] {
  return project.localizations
    .index()
    .referencesTo(project.types, target)
    .map((e) => toLocation({ file: e.file, range: e.keyRange }));
}

/** Lines for a type's, attribute's or enum value's hover in items.xml: its names (and descriptions) in the languages found. */
export function localizedNamesMarkdown(project: ProjectState, target: LocalizedTarget): string[] {
  const index = project.localizations.index();
  const types = project.types;
  const of = (field: LocalizationField) =>
    target.kind === 'type'
      ? index.typeNames(target.code, field)
      : target.kind === 'attribute'
        ? index.attributeNames(types, target.owner, target.qualifier, field)
        : field === 'name'
          ? index.enumValueNames(target.enumCode, target.value)
          : [];
  const names = valuesLine(FIELD_LABEL.name, of('name'));
  const descriptions = valuesLine(FIELD_LABEL.description, of('description'));
  return [...(names ? [names] : ['No name in any localization file.']), ...(descriptions ? ['', descriptions] : [])];
}

/** Type codes after `type.`; a type's members and the fields after `type.<code>.`; the fields after a member. */
function completion(here: Here): CompletionItem[] | null {
  const lineStart = here.text.lastIndexOf('\n', here.offset - 1) + 1;
  const before = here.text.slice(lineStart, here.offset);
  const match = /^[ \t]*type\.([^\s=:!#]*)$/i.exec(before);
  if (!match) return null;
  const typed = match[1]!;
  const dot = typed.lastIndexOf('.');
  const start = here.offset - (typed.length - dot - 1);
  const rest = /^[^\s=:.]*/.exec(here.text.slice(here.offset))?.[0].length ?? 0;
  const range = here.range({ start, end: here.offset + rest });
  const types = here.project.types;
  const item = (label: string, kind: CompletionItemKind, detail?: string): CompletionItem => ({ label, kind, ...(detail ? { detail } : {}), textEdit: { range, newText: label } });
  const fields = [item('name', CompletionItemKind.Keyword), item('description', CompletionItemKind.Keyword)];
  if (dot < 0) return types.all().filter((t) => !t.builtIn).map((t) => item(t.code, t.kind === 'enum' ? CompletionItemKind.Enum : CompletionItemKind.Class, `${t.kind} type`));
  const base = typed.slice(0, dot);
  const type = types.get(base);
  if (type) {
    const attributes = types.attributesOf(type.code).map((a) => item(a.attribute.qualifier, CompletionItemKind.Field, `attribute of ${a.declaredOn}`));
    const values = type.kind === 'enum' ? type.enumValues.map((v) => item(v.code, CompletionItemKind.EnumMember, `value of ${type.code}`)) : [];
    return [...fields, ...values, ...attributes];
  }
  const owner = base.lastIndexOf('.');
  return owner > 0 && types.get(base.slice(0, owner)) ? fields : null;
}

/** An unknown attribute: those of the type and its enum values. */
const memberFix: Fix = (here, diagnostic, { owner }) => {
  if (!owner) return [];
  const type = here.project.types.get(owner);
  return closestNames(here, diagnostic, () => [...here.project.types.attributesOf(owner).map((a) => a.attribute.qualifier), ...(type?.enumValues.map((v) => v.code) ?? [])]);
};

export const localizationFixes: QuickFixes<LocalizationProblemCode> = { checks: 'localization', byCode: { 'unknown-type': typeFix, 'unknown-attribute': memberFix } };

/** The type localization files of the loaded extensions (before the configuration properties' kind, which they'd never be anyway). */
export const localizationFile: FileKind = {
  name: 'localization',
  inProject: (project, file) => project.localizations.refOf(file) !== undefined,
  definition,
  hover,
  references,
  completion,
  // Its problems are published with the project's (localizationDiagnosticsByFile).
  quickFixes: localizationFixes,
};

const SEVERITY = { warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information };

/**
 * The problems of the `localization` checks: in the own extensions' localization files (keys twice,
 * keys that name nothing, files the platform doesn't read), and once every file was read, own types
 * and attributes without a name, on their items.xml.
 */
export function localizationDiagnosticsByFile(project: ProjectState, missingNames: boolean): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const localizations = project.localizations;
  const platformInstalled = Boolean(project.layout.platformDir);
  const problems: LocalizationProblem[] = localizations
    .files()
    .filter((ref) => own.has(ref.extension))
    .flatMap((ref) => checkLocalizationFile(localizations.file(ref), project.types, { platformInstalled }));
  if (missingNames && localizations.warmed) problems.push(...checkMissingNames(localizations.index(), project.types, { isOwn: (e) => own.has(e) }));
  const result = new Map<string, Diagnostic[]>();
  for (const p of problems) {
    const diagnostic: Diagnostic = {
      severity: SEVERITY[p.severity],
      range: p.location.range,
      message: p.message,
      source: 'SAP Commerce',
      code: p.code,
      ...(p.owner ? { data: { owner: p.owner } } : {}),
    };
    result.set(p.location.file, [...(result.get(p.location.file) ?? []), diagnostic]);
  }
  return result;
}
