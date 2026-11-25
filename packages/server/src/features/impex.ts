// ImpEx: diagnostics, go to definition, find usages, hover and completion.
import { readFileSync } from 'node:fs';
import {
  ATTRIBUTE_MODIFIERS,
  attributeKey,
  LineIndex,
  macroUsagesOf,
  MODE_DOCS,
  MODE_VALUES,
  MODIFIER_DOCS,
  TYPE_MODIFIERS,
  validateImpex,
  type ImpexCompletion,
  type ImpexDocument,
  type ImpexProblem,
  type ImpexTarget,
  type Location as CoreLocation,
  type TypeIndex,
} from '@vscode-hybris/core';
import {
  CompletionItemKind,
  DiagnosticSeverity,
  DiagnosticTag,
  MarkupKind,
  type CompletionItem,
  type Diagnostic,
  type Hover,
  type Location,
} from 'vscode-languageserver';
import { toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import { attributeMarkdown, formatType, typeMarkdown } from './itemsXml';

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
  }));
}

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
      return types
        .all()
        .filter((t) => (t.kind === 'item' || t.kind === 'relation' || t.kind === 'enum') && (t.creator || t.declarations.length))
        .map((t) =>
          item(t.code, t.kind === 'enum' ? CompletionItemKind.Enum : t.kind === 'relation' ? CompletionItemKind.Interface : CompletionItemKind.Class, {
            detail: `${t.kind === 'item' ? 'item type' : t.kind}${t.creator ? ` · ${t.creator.extension}` : ''}`,
          }),
        );
    case 'attribute': {
      if (!completion.owner) return [];
      const owner = completion.owner;
      const relation = owner.creator?.relation;
      const ends = relation
        ? [
            item('source', CompletionItemKind.Field, { detail: `${relation.source.type} · relation source`, sortText: '0source' }),
            item('target', CompletionItemKind.Field, { detail: `${relation.target.type} · relation target`, sortText: '0target' }),
          ]
        : [];
      const attributes = types.attributesOf(owner.code).map((a, i) =>
        item(a.attribute.qualifier, CompletionItemKind.Field, {
          detail: `${formatType(a.attribute)} · ${a.declaredOn}`,
          ...(a.attribute.description ? { documentation: a.attribute.description } : {}),
          // Own attributes first, then inherited ones from the nearest type up.
          sortText: `1${String(i).padStart(4, '0')}`,
        }),
      );
      return [...ends, ...attributes];
    }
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
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    const match = pattern.exec(text);
    if (!match) return [];
    const start = match.index + match[0].indexOf(key);
    return [{ file, range: new LineIndex(text).range({ start, end: start + key.length }) }];
  });
}
