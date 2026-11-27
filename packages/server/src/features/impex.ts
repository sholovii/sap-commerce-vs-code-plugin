// ImpEx: diagnostics, go to definition, find usages, hover and completion.
import {
  ATTRIBUTE_MODIFIERS,
  attributeKey,
  formatImpex,
  impexCompletionAt,
  impexTargetAt,
  LineIndex,
  macroUsagesOf,
  MODE_DOCS,
  MODE_VALUES,
  MODIFIER_DOCS,
  parseImpex,
  rowToFlexibleSearch,
  TYPE_MODIFIERS,
  validateImpex,
  type ImpexCompletion,
  type ImpexDocument,
  type ImpexProblem,
  type ImpexProblemCode,
  type ImpexTarget,
  type Location as CoreLocation,
  type TypeIndex,
  readText,
} from '@vscode-hybris/core';
import {
  CodeActionKind,
  CompletionItemKind,
  DiagnosticSeverity,
  DiagnosticTag,
  MarkupKind,
  type CodeAction,
  type CompletionItem,
  type Diagnostic,
  type Hover,
  type Location,
} from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import { impexFolding, impexHighlights } from './documentFeatures';
import type { FileKind } from './fileKind';
import { impexOutline } from './outline';
import { attributeFix, closestNames, typeFix, type FixHere, type QuickFixes } from './quickFixes';
import { prepareRename, rename } from './rename';
import { attributeMarkdown, typeMarkdown } from './typeMarkdown';
import { attributeCompletionItems, typeCompletionItems } from './typeItems';

const SEVERITY: Record<ImpexProblem['severity'], DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

export function impexDiagnostics(project: ProjectState, doc: ImpexDocument): Diagnostic[] {
  const context = { types: project.types, propertyKeys: new Set(project.propertyMap().keys()), platformInstalled: Boolean(project.layout.platformDir) };
  return validateImpex(doc, context).map((p) => ({
    severity: SEVERITY[p.severity],
    range: doc.lines.range(p.span),
    message: p.message,
    source: 'SAP Commerce',
    code: p.code,
    ...(p.unnecessary ? { tags: [DiagnosticTag.Unnecessary] } : {}),
    ...(p.data ? { data: p.data } : {}),
  }));
}

/** $END_USERRIGHTS where the rights end: the first blank line after them, else the end of the file. */
function addEndUserRights(here: FixHere, diagnostic: Diagnostic): CodeAction {
  const { text } = here;
  const lines = new LineIndex(text);
  const after = lines.offsetAt(diagnostic.range.end);
  const blank = /\r?\n[ \t]*\r?\n/.exec(text.slice(after));
  const at = blank ? after + blank.index + blank[0].indexOf('\n') + 1 : text.length;
  const newText = blank ? '$END_USERRIGHTS\n' : `${text.endsWith('\n') ? '' : '\n'}$END_USERRIGHTS\n`;
  const position = lines.positionAt(at);
  return { title: 'Add $END_USERRIGHTS', kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], isPreferred: true, edit: { changes: { [here.uri]: [{ range: { start: position, end: position }, newText }] } } };
}

const impexFixes: QuickFixes<ImpexProblemCode> = {
  checks: 'impex',
  byCode: {
    'unknown-type': typeFix,
    'unknown-attribute': attributeFix,
    'unknown-enum-value': (here, diagnostic, { enumType }) =>
      enumType ? closestNames(here, diagnostic, () => here.project.types.get(enumType)?.enumValues.map((v) => v.code) ?? []) : [],
    'unknown-macro': (here, diagnostic) => closestNames(here, diagnostic, () => parseImpex(here.text).macros.map((m) => `$${m.name}`)),
    // Of the syntax errors, the one that says what's missing.
    syntax: (here, diagnostic, { missing }) => (missing === '$END_USERRIGHTS' ? [addEndUserRights(here, diagnostic)] : []),
  },
};

export function impexDefinition(project: ProjectState, doc: ImpexDocument, target: ImpexTarget, uri: string): Location[] {
  const types = project.types;
  switch (target.kind) {
    case 'type': {
      const info = types.get(target.code);
      if (!info) return [];
      return (info.creator ? [info.creator.location] : info.declarations.map((d) => d.location)).map(toLocation);
    }
    case 'attribute':
      return attributeLocations(types, target).map(toLocation);
    case 'macro':
      return target.definition && !target.isDefinition ? [{ uri, range: doc.lines.range(target.definition.nameSpan) }] : [];
    case 'config':
      return propertyLocations(project, target.key).map(toLocation);
    default:
      return [];
  }
}

/** Where an attribute is declared: its items.xml declarations, or the relation for source and target. */
function attributeLocations(types: TypeIndex, target: Extract<ImpexTarget, { kind: 'attribute' }>): CoreLocation[] {
  if (target.declaredOn) {
    const key = target.qualifier.toLowerCase();
    return (types.get(target.declaredOn)?.attributes ?? []).filter((a) => a.qualifier.toLowerCase() === key).map((a) => a.location);
  }
  const relation = target.owner ? types.get(target.owner) : undefined;
  if (relation?.creator?.relation) {
    const end = target.qualifier.toLowerCase();
    if (end === 'source') return [relation.creator.relation.source.location];
    if (end === 'target') return [relation.creator.relation.target.location];
  }
  return [];
}

export function impexReferences(project: ProjectState, doc: ImpexDocument, target: ImpexTarget, uri: string, includeDeclaration: boolean): Location[] {
  const types = project.types;
  switch (target.kind) {
    case 'type': {
      const info = types.get(target.code);
      if (!info) return [];
      return [
        ...(includeDeclaration ? info.declarations.map((d) => toLocation(d.location)) : []),
        ...types.referencesTo(info.code).map((r) => toLocation(r.location)),
        ...project.impex.usages(types, 'type', info.code).map(toLocation),
      ];
    }
    case 'attribute': {
      if (!target.declaredOn) return [];
      return [
        ...(includeDeclaration ? attributeLocations(types, target).map(toLocation) : []),
        ...project.impex.usages(types, 'attribute', attributeKey(target.declaredOn, target.qualifier)).map(toLocation),
      ];
    }
    case 'macro': {
      const definition = target.definition;
      if (!definition) return [];
      const spans = [...(includeDeclaration ? [definition.nameSpan] : []), ...macroUsagesOf(doc, definition)];
      return spans.map((span) => ({ uri, range: doc.lines.range(span) }));
    }
    default:
      return [];
  }
}

/** ImpEx usages for find references in items.xml. */
export function impexUsagesOfType(project: ProjectState, code: string): Location[] {
  return project.impex.usages(project.types, 'type', project.types.get(code)?.code ?? code).map(toLocation);
}

export function impexUsagesOfAttribute(project: ProjectState, owner: string, qualifier: string): Location[] {
  const found = project.types.findAttribute(owner, qualifier);
  if (!found) return [];
  return project.impex.usages(project.types, 'attribute', attributeKey(found.declaredOn, found.attribute.qualifier)).map(toLocation);
}

export function impexHover(project: ProjectState, target: ImpexTarget): Hover | undefined {
  const types = project.types;
  let value: string | undefined;
  switch (target.kind) {
    case 'mode':
      value = `**${target.header.mode}**\n\n${MODE_DOCS[target.header.mode]}`;
      break;
    case 'type':
      value = typeMarkdown(types, target.code);
      break;
    case 'attribute':
      value = target.declaredOn ? attributeMarkdown(types, target.declaredOn, target.qualifier) : undefined;
      break;
    case 'modifier': {
      const doc = MODIFIER_DOCS[target.modifier.key.toLowerCase()];
      value = doc && `**${target.modifier.key}** (${target.level === 'header' ? 'header' : 'column'} modifier)\n\n${doc}`;
      break;
    }
    case 'macro':
      value = target.definition ? `**$${target.name}** = \`${target.definition.value}\`` : `**$${target.name}** isn't defined above`;
      break;
    case 'config': {
      const property = project.propertyMap().get(target.key);
      value = property === undefined ? `**${target.key}** isn't set in any properties file` : `**${target.key}** = \`${property}\``;
      break;
    }
  }
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

const SUGGEST_AGAIN = { title: 'Suggest', command: 'editor.action.triggerSuggest' };

export function impexCompletions(project: ProjectState, doc: ImpexDocument, completion: ImpexCompletion): CompletionItem[] {
  const types = project.types;
  const range = doc.lines.range(completion.span);
  const item = (label: string, kind: CompletionItemKind, extra: Partial<CompletionItem> = {}): CompletionItem => ({
    label,
    kind,
    textEdit: { range, newText: extra.insertText ?? label },
    ...extra,
  });
  switch (completion.kind) {
    case 'mode':
      return Object.entries(MODE_DOCS).map(([mode, documentation]) => item(mode, CompletionItemKind.Keyword, { insertText: `${mode} `, documentation, command: SUGGEST_AGAIN }));
    case 'type':
      return typeCompletionItems(types, range);
    case 'attribute':
      return completion.owner ? attributeCompletionItems(types, completion.owner, range) : [];
    case 'modifier': {
      const names = completion.level === 'header' ? TYPE_MODIFIERS : ATTRIBUTE_MODIFIERS;
      return names.map((name) =>
        item(name, CompletionItemKind.Property, { insertText: `${name}=`, documentation: MODIFIER_DOCS[name.toLowerCase()] ?? '', command: SUGGEST_AGAIN }),
      );
    }
    case 'modifierValue': {
      const key = completion.key.toLowerCase();
      if (key === 'mode') return MODE_VALUES.map((v) => item(v, CompletionItemKind.EnumMember));
      if (['unique', 'allownull', 'forcewrite', 'ignorenull', 'ignorekeycase', 'virtual', 'batchmode', 'cacheunique', 'parallel', 'impex.legacy.mode', 'sld.enabled'].includes(key)) {
        return ['true', 'false'].map((v) => item(v, CompletionItemKind.Value));
      }
      return [];
    }
    case 'macro':
      return completion.macros.map((m) => item(`$${m.name}`, CompletionItemKind.Variable, { detail: m.value, filterText: `$${m.name}` }));
    case 'config':
      return [...project.propertyMap()].map(([key, value]) => item(`$config-${key}`, CompletionItemKind.Constant, { detail: value }));
    case 'value': {
      const attribute = completion.resolved.attribute;
      if (!attribute) return [];
      const type = types.get(attribute.attribute.type);
      if (type?.kind === 'enum') {
        const codes = [...new Set(type.enumValues.map((v) => v.code))];
        return codes.map((code) => item(code, CompletionItemKind.EnumMember, { detail: type.code }));
      }
      if (/^(java\.lang\.)?boolean$/i.test(attribute.attribute.type)) return ['true', 'false'].map((v) => item(v, CompletionItemKind.Value));
      return [];
    }
  }
}

/** Lines that set a property, in the files the project reads properties from. */
function propertyLocations(project: ProjectState, key: string): CoreLocation[] {
  const pattern = new RegExp(`^[ \\t]*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*[=:\\s]`, 'm');
  return project.propertyFiles().flatMap((file) => {
    let text: string;
    try {
      text = readText(file);
    } catch {
      return [];
    }
    const match = pattern.exec(text);
    if (!match) return [];
    const start = match.index + match[0].indexOf(key);
    return [{ file, range: new LineIndex(text).range({ start, end: start + key.length }) }];
  });
}

/** The parsed document; the key of the document cache. */
const parseDocument = (text: string): ImpexDocument => parseImpex(text);

const isImpex = (document: TextDocument) => document.languageId === 'impex' || document.uri.toLowerCase().endsWith('.impex');

/** ImpEx files. Highlights, rename, the outline and folding need no project. */
export const impexFile: FileKind = {
  name: 'impex',
  script: isImpex,
  definition(here) {
    const doc = here.parsed(parseDocument);
    const target = impexTargetAt(doc, here.project.types, here.offset);
    return target ? impexDefinition(here.project, doc, target, here.uri) : null;
  },
  references(here, includeDeclaration) {
    const doc = here.parsed(parseDocument);
    const target = impexTargetAt(doc, here.project.types, here.offset);
    return target ? impexReferences(here.project, doc, target, here.uri, includeDeclaration) : null;
  },
  hover(here) {
    const target = impexTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
    const hover = target && impexHover(here.project, target);
    return hover && target ? { ...hover, range: here.range(target.span) } : null;
  },
  completion(here) {
    const doc = here.parsed(parseDocument);
    const completion = impexCompletionAt(doc, here.project.types, here.offset);
    return completion ? impexCompletions(here.project, doc, completion) : null;
  },
  highlights: { fromDocument: (here) => impexHighlights(here.parsed(parseDocument), here.offset) },
  prepareRename: { fromDocument: (here) => prepareRename({ kind: 'impex', doc: here.parsed(parseDocument) }, here.offset) },
  rename: { fromDocument: (here, newName) => rename({ kind: 'impex', doc: here.parsed(parseDocument) }, here.offset, newName) },
  // The blocks in the range, or all of them.
  formatting(here, range, settings) {
    const doc = here.parsed(parseDocument);
    const span = range && { start: doc.lines.offsetAt(range.start), end: doc.lines.offsetAt(range.end) };
    return formatImpex(doc, span, settings.impex).map((edit) => ({ range: here.range(edit.span), newText: edit.newText }));
  },
  symbols: (here) => impexOutline(here.parsed(parseDocument)),
  folding: (here) => impexFolding(here.parsed(parseDocument)),
  rowQuery: (here) => rowToFlexibleSearch(here.parsed(parseDocument), here.project.types, here.offset, here.project.propertyMap()) ?? null,
  problems: {
    checks: 'impex',
    whileOpen: isImpex,
    open: (here) => impexDiagnostics(here.project, here.parsed(parseDocument)),
    saved: { of: (file) => file.toLowerCase().endsWith('.impex'), check: (project, _file, text) => impexDiagnostics(project, parseImpex(text)) },
  },
  quickFixes: impexFixes,
};
