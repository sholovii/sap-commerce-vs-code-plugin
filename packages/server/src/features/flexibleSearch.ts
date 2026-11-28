// FlexibleSearch and Polyglot Query: diagnostics, go to definition, find references, hover,
// completion and formatting.
import {
  aliasRenameAt,
  aliasRenameEdits,
  aliasUsages,
  FXS_KEYWORD_COMPLETIONS,
  formatFlexibleSearch,
  fxsCompletionAt,
  fxsTargetAt,
  paramUsages,
  parseFlexibleSearch,
  POLYGLOT_KEYWORD_COMPLETIONS,
  validateFlexibleSearch,
  type FxsCompletion,
  type FxsDocument,
  type FxsProblem,
  type FxsProblemCode,
  type FxsTarget,
  type FxsValidationContext,
  type Location as CoreLocation,
  type TypeIndex,
} from '@vscode-hybris/core';
import { CompletionItemKind, DiagnosticSeverity, MarkupKind, ResponseError, type CompletionItem, type Diagnostic, type Hover, type Location, type Range, type TextEdit } from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import type { FileKind } from './fileKind';
import { attributeFix, typeFix, type QuickFixes } from './quickFixes';
import { impexUsagesOfAttribute, impexUsagesOfType } from './impex';
import { attributeMarkdown, typeMarkdown } from './typeMarkdown';
import { attributeCompletionItems, typeCompletionItems } from './typeItems';

export type QueryLanguage = 'flexibleSearch' | 'polyglot';

/** Turns a span of the query text into a place in a document: the query file, or the Java file holding it. */
export type SpanPlacer = (span: { start: number; end: number }) => Location;

export const placeIn = (doc: FxsDocument, uri: string): SpanPlacer => (span) => ({ uri, range: doc.lines.range(span) });

const SEVERITY: Record<FxsProblem['severity'], DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

/** Languages from `lang.packs`, plus English. Undefined when the property isn't set. */
export function projectLanguages(project: ProjectState): Set<string> | undefined {
  const packs = project.propertyMap().get('lang.packs');
  return packs ? new Set(['en', ...packs.split(',').map((l) => l.trim().toLowerCase()).filter(Boolean)]) : undefined;
}

export function fxsContext(project: ProjectState, fileLanguage?: QueryLanguage): FxsValidationContext {
  const languages = projectLanguages(project);
  return {
    types: project.types,
    platformInstalled: Boolean(project.layout.platformDir),
    ...(languages ? { languages } : {}),
    ...(fileLanguage ? { fileLanguage } : {}),
  };
}

export function fxsDiagnostics(project: ProjectState, doc: FxsDocument, fileLanguage: QueryLanguage): Diagnostic[] {
  return validateFlexibleSearch(doc, fxsContext(project, fileLanguage)).map((p) => ({
    severity: SEVERITY[p.severity],
    range: doc.lines.range(p.span),
    message: p.message,
    source: 'SAP Commerce',
    code: p.code,
    ...(p.data ? { data: p.data } : {}),
  }));
}

/** For queries in files and in Java strings alike. */
export const flexibleSearchFixes: QuickFixes<FxsProblemCode> = {
  checks: 'flexibleSearch',
  byCode: { 'unknown-type': typeFix, 'unknown-attribute': attributeFix },
};

export function fxsDefinition(project: ProjectState, target: FxsTarget, place: SpanPlacer): Location[] {
  const types = project.types;
  switch (target.kind) {
    case 'type': {
      const info = types.get(target.ref.code);
      if (!info) return [];
      return (info.creator ? [info.creator.location] : info.declarations.map((d) => d.location)).map(toLocation);
    }
    case 'alias': {
      const alias = target.ref.alias;
      return alias ? [place(alias.span)] : [];
    }
    case 'attribute':
      return attributeLocations(types, target).map(toLocation);
    case 'param':
      return [];
  }
}

function attributeLocations(types: TypeIndex, target: Extract<FxsTarget, { kind: 'attribute' }>): CoreLocation[] {
  const { resolved } = target;
  if (resolved.attribute) {
    const key = resolved.attribute.attribute.qualifier.toLowerCase();
    return (types.get(resolved.attribute.declaredOn)?.attributes ?? []).filter((a) => a.qualifier.toLowerCase() === key).map((a) => a.location);
  }
  const relation = resolved.relationColumn ? resolved.type?.creator?.relation : undefined;
  const name = resolved.column.attribute?.name.toLowerCase();
  if (relation && name === 'source') return [relation.source.location];
  if (relation && name === 'target') return [relation.target.location];
  return [];
}

export function fxsReferences(project: ProjectState, doc: FxsDocument, target: FxsTarget, place: SpanPlacer, includeDeclaration: boolean): Location[] {
  const types = project.types;
  const here = place;
  switch (target.kind) {
    case 'type': {
      const info = types.get(target.ref.code);
      if (!info) return [];
      return [
        ...(includeDeclaration ? info.declarations.map((d) => toLocation(d.location)) : []),
        ...types.referencesTo(info.code).map((r) => toLocation(r.location)),
        ...impexUsagesOfType(project, info.code),
      ];
    }
    case 'alias': {
      const alias = target.ref.alias;
      return [...(includeDeclaration && alias ? [here(alias.span)] : []), ...aliasUsages(target.ref).map(here)];
    }
    case 'attribute': {
      const attribute = target.resolved.attribute;
      if (!attribute) return [];
      return [
        ...(includeDeclaration ? attributeLocations(types, target).map(toLocation) : []),
        ...impexUsagesOfAttribute(project, attribute.declaredOn, attribute.attribute.qualifier),
      ];
    }
    case 'param':
      return paramUsages(doc, target.name).map(here);
  }
}

export function fxsHover(project: ProjectState, target: FxsTarget): Hover | undefined {
  const types = project.types;
  let value: string | undefined;
  switch (target.kind) {
    case 'type':
      value = typeMarkdown(types, target.ref.code);
      break;
    case 'alias': {
      const type = typeMarkdown(types, target.ref.code);
      value = `**${target.ref.alias?.name ?? target.ref.code}**: alias of \`${target.ref.code}\`${target.ref.exact ? ' (without subtypes)' : ''}${type ? `\n\n---\n\n${type}` : ''}`;
      break;
    }
    case 'attribute': {
      const { resolved } = target;
      if (resolved.attribute) value = attributeMarkdown(types, resolved.attribute.declaredOn, resolved.attribute.attribute.qualifier);
      else if (resolved.relationColumn) value = `**${resolved.column.attribute?.name}**: column of the relation \`${resolved.type?.code}\``;
      break;
    }
    case 'param':
      value = `**?${target.name}**: query parameter`;
      break;
  }
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

const SUGGEST_AGAIN = { title: 'Suggest', command: 'editor.action.triggerSuggest' };

export function fxsCompletions(project: ProjectState, doc: FxsDocument, completion: FxsCompletion, range = doc.lines.range(completion.span)): CompletionItem[] {
  const types = project.types;
  switch (completion.kind) {
    case 'type':
      return typeCompletionItems(types, range);
    case 'columnStart': {
      // Write the separator the document already uses.
      const separators = doc.tokens.filter((t) => t.kind === 'punct' && (t.text === '.' || t.text === ':'));
      const colons = separators.filter((t) => t.text === ':').length;
      const separator = colons * 2 > separators.length ? ':' : '.';
      const aliases = completion.aliases.map(
        (ref): CompletionItem => ({
          label: ref.alias!.name,
          kind: CompletionItemKind.Variable,
          detail: `alias of ${ref.code}`,
          sortText: `0${ref.alias!.name}`,
          textEdit: { range, newText: `${ref.alias!.name}${separator}` },
          command: SUGGEST_AGAIN,
        }),
      );
      return [...aliases, ...completion.types.flatMap((t) => attributeCompletionItems(types, t, range))];
    }
    case 'attribute':
      return completion.type ? attributeCompletionItems(types, completion.type, range) : [];
    case 'language':
      return [...(projectLanguages(project) ?? new Set(['en']))].map((code) => ({ label: code, kind: CompletionItemKind.Constant, textEdit: { range, newText: code } }));
    case 'keyword':
      return (completion.polyglot ? POLYGLOT_KEYWORD_COMPLETIONS : FXS_KEYWORD_COMPLETIONS).map((keyword) => ({
        label: keyword,
        kind: CompletionItemKind.Keyword,
        textEdit: { range, newText: keyword },
      }));
  }
}

/** One edit replacing the whole text, or none if formatting changes nothing. */
export function fxsFormatting(doc: FxsDocument): TextEdit[] {
  const formatted = formatFlexibleSearch(doc);
  if (formatted === doc.text) return [];
  return [{ range: doc.lines.range({ start: 0, end: doc.text.length }), newText: formatted }];
}

/** The alias at the cursor for F2: its range and name; null outside every query; refused anywhere else in one. */
export function fxsPrepareRename(doc: FxsDocument, offset: number): { range: Range; placeholder: string } | null {
  const at = aliasRenameAt(doc, offset);
  if (!at) return null;
  if ('refused' in at) throw new ResponseError(0, at.refused);
  return { range: doc.lines.range(at.target.at), placeholder: doc.text.slice(at.target.at.start, at.target.at.end) };
}

export function fxsRename(doc: FxsDocument, offset: number, newName: string): TextEdit[] | null {
  const at = aliasRenameAt(doc, offset);
  if (!at) return null;
  if ('refused' in at) throw new ResponseError(0, at.refused);
  const result = aliasRenameEdits(doc, at.target, newName.trim());
  if ('refused' in result) throw new ResponseError(0, result.refused);
  return result.edits.map((e) => ({ range: doc.lines.range(e.span), newText: e.newText }));
}

/** The parsed query; the key of the document cache. */
const parseDocument = (text: string): FxsDocument => parseFlexibleSearch(text);

/** A query file of one language, known by its language or one of its extensions. */
function queryFile(language: QueryLanguage, languageId: string, extensions: string[]): FileKind {
  const named = (name: string) => extensions.some((extension) => name.toLowerCase().endsWith(extension));
  const isQueryFile = (document: TextDocument) => document.languageId === languageId || named(document.uri);
  return {
    name: language,
    script: isQueryFile,
    definition(here) {
      const doc = here.parsed(parseDocument);
      const target = fxsTargetAt(doc, here.project.types, here.offset);
      return target ? fxsDefinition(here.project, target, placeIn(doc, here.uri)) : null;
    },
    references(here, includeDeclaration) {
      const doc = here.parsed(parseDocument);
      const target = fxsTargetAt(doc, here.project.types, here.offset);
      return target ? fxsReferences(here.project, doc, target, placeIn(doc, here.uri), includeDeclaration) : null;
    },
    hover(here) {
      const target = fxsTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
      const hover = target && fxsHover(here.project, target);
      return hover && target ? { ...hover, range: here.range(target.span) } : null;
    },
    completion(here) {
      const doc = here.parsed(parseDocument);
      const completion = fxsCompletionAt(doc, here.project.types, here.offset);
      return completion ? fxsCompletions(here.project, doc, completion) : null;
    },
    typeAt(here) {
      const target = fxsTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
      return target?.kind === 'type' ? target.ref.code : undefined;
    },
    // A table alias, from the document alone.
    prepareRename: { fromDocument: (here) => fxsPrepareRename(here.parsed(parseDocument), here.offset) },
    rename: { fromDocument: (here, newName) => fxsRename(here.parsed(parseDocument), here.offset, newName) },
    // Always the whole query, whatever the range.
    formatting: (here) => fxsFormatting(here.parsed(parseDocument)),
    problems: {
      checks: 'flexibleSearch',
      whileOpen: isQueryFile,
      open: (here) => fxsDiagnostics(here.project, here.parsed(parseDocument), language),
      saved: { of: named, check: (project, _file, text) => fxsDiagnostics(project, parseFlexibleSearch(text), language) },
    },
    quickFixes: flexibleSearchFixes,
  };
}

export const polyglotFile = queryFile('polyglot', 'polyglotquery', ['.pgq']);
export const flexibleSearchFile = queryFile('flexibleSearch', 'flexiblesearch', ['.fxs', '.flexsearch']);
