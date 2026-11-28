// ImpEx: diagnostics, go to definition, find usages, hover and completion.
import {
  applyImpexEdits,
  ATTRIBUTE_MODIFIERS,
  attributeKey,
  definitionsOf,
  documentIds,
  editImpexColumn,
  effectiveModifiers,
  formatImpex,
  headerTypeCode,
  impexCellAt,
  impexCompletionAt,
  impexTargetAt,
  LineIndex,
  macroUsagesOf,
  MODE_DOCS,
  MODE_VALUES,
  MODIFIER_DOCS,
  parseImpex,
  readCronExpression,
  resolveColumn,
  rowToFlexibleSearch,
  TYPE_MODIFIERS,
  usesOf,
  validateImpex,
  type ImpexCell,
  type ImpexCompletion,
  type ImpexDocument,
  type ImpexProblem,
  type ImpexProblemCode,
  type ImpexTarget,
  type Location as CoreLocation,
  type TypeIndex,
} from '@vscode-hybris/core';
import {
  CodeActionKind,
  CompletionItemKind,
  DiagnosticSeverity,
  DiagnosticTag,
  MarkupContent,
  MarkupKind,
  type CodeAction,
  type CompletionItem,
  type Diagnostic,
  type Hover,
  type Location,
} from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { beanLocation, toLocation } from '../lsp';
import type { ProjectState } from '../workspace';
import { impexFolding, impexHighlights } from './documentFeatures';
import type { FileKind } from './fileKind';
import { impexOutline } from './outline';
import { propertyDefinition, propertyMarkdown, propertyReferences } from './properties';
import { attributeFix, beanFix, classFix, closestNames, typeFix, type FixHere, type QuickFixes } from './quickFixes';
import { prepareRename, rename } from './rename';
import { classExists } from './springChecks';
import { classLocation, resolutionMarkdown, springReferences } from './springBeans';
import { attributeMarkdown, formatType, typeMarkdown } from './typeMarkdown';
import { attributeCompletionItems, typeCompletionItems } from './typeItems';

const SEVERITY: Record<ImpexProblem['severity'], DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

/** ServicelayerJob looks its springId up in the core context (Registry.getApplicationContext()). */
const JOB_CONTEXT = 'core';

/** The keys of a property map, made once per map (a project-wide check reads thousands of files with the same one). */
const keySets = new WeakMap<ReadonlyMap<string, string>, ReadonlySet<string>>();

function keysOf(properties: ReadonlyMap<string, string>): ReadonlySet<string> {
  let keys = keySets.get(properties);
  if (!keys) keySets.set(properties, (keys = new Set(properties.keys())));
  return keys;
}

export function impexDiagnostics(project: ProjectState, doc: ImpexDocument): Diagnostic[] {
  const platformInstalled = Boolean(project.layout.platformDir);
  // Classes and beans are checked with the platform on disk, and classes once the jars are read.
  const jars = platformInstalled ? project.jarContents : undefined;
  let sources: ReturnType<ProjectState['sourceClassIndex']> | undefined;
  const sourceIndex = () => (sources ??= project.sourceClassIndex());
  const context = {
    types: project.types,
    propertyKeys: keysOf(project.propertyMap()),
    platformInstalled,
    ...(jars
      ? {
          classExists: (name: string) => classExists(project, jars, sourceIndex().names, name),
          classesNamed: (simpleName: string) => [...new Set([...(sourceIndex().bySimpleName.get(simpleName) ?? []), ...jars.classesNamed(simpleName)])],
        }
      : {}),
    ...(platformInstalled ? { beanExists: (name: string) => Boolean(project.spring.resolve(JOB_CONTEXT, name)) } : {}),
  };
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
    'unknown-class': classFix,
    'unknown-bean': beanFix,
    // The ids the file defines for that column.
    'unknown-document-id': (here, diagnostic) => {
      const doc = parseImpex(here.text);
      const use = documentIds(doc).uses.find((u) => doc.lines.range(u.span).start.line === diagnostic.range.start.line && doc.lines.range(u.span).start.character === diagnostic.range.start.character);
      return use ? closestNames(here, diagnostic, () => documentIds(doc).definitions.filter((d) => d.qualifier === use.qualifier).map((d) => d.value)) : [];
    },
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
      return propertyDefinition(project, target.key);
    case 'documentIdColumn': {
      // From a reference to the columns that define the ids.
      const ids = documentIds(doc, types);
      return ids.columns.filter((c) => c.qualifier === target.qualifier && c.role === 'definition').map((c) => ({ uri, range: doc.lines.range(c.span) }));
    }
    case 'documentId':
      return definitionsOf(documentIds(doc, types), target.qualifier, target.value).map((d) => ({ uri, range: doc.lines.range(d.span) }));
    case 'class': {
      const location = classLocation(project.java, target.className);
      return location ? [location] : [];
    }
    case 'bean': {
      const bean = project.spring.resolve(JOB_CONTEXT, target.name)?.bean;
      const location = bean && beanLocation(bean);
      return location ? [location] : [];
    }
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
    case 'config':
      return propertyReferences(project, target.key, includeDeclaration);
    case 'documentIdColumn': {
      const columns = documentIds(doc, types).columns.filter((c) => c.qualifier === target.qualifier && (includeDeclaration || c.role === 'use'));
      return columns.map((c) => ({ uri, range: doc.lines.range(c.span) }));
    }
    case 'documentId': {
      const ids = documentIds(doc, types);
      const values = [...(includeDeclaration ? definitionsOf(ids, target.qualifier, target.value) : []), ...usesOf(ids, target.qualifier, target.value)];
      return values.map((v) => ({ uri, range: doc.lines.range(v.span) }));
    }
    case 'bean':
      return springReferences(project.spring, { kind: 'reference', name: target.name, start: target.span.start, end: target.span.end }, includeDeclaration);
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

export function impexHover(project: ProjectState, target: ImpexTarget, doc?: ImpexDocument): Hover | undefined {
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
    case 'config':
      value = propertyMarkdown(project.propertyIndex(), target.key);
      break;
    case 'documentIdColumn':
    case 'documentId':
      value = doc && documentIdMarkdown(project, doc, target);
      break;
    case 'class':
      value = `**${target.className}**\n\n${classLocation(project.java, target.className) ? 'Source in this project' : 'No source in this project (in a jar, or not built yet)'}`;
      break;
    case 'bean':
      value = resolutionMarkdown(project.spring, JOB_CONTEXT, target.name);
      break;
    case 'cron':
      value = cronMarkdown(target.expression);
      break;
  }
  return value ? { contents: { kind: MarkupKind.Markdown, value } } : undefined;
}

/** Where an id is defined and how often it's used; for a column, how many ids its rows define. */
function documentIdMarkdown(project: ProjectState, doc: ImpexDocument, target: Extract<ImpexTarget, { kind: 'documentIdColumn' | 'documentId' }>): string {
  const ids = documentIds(doc, project.types);
  const line = (span: { start: number }) => doc.lines.positionAt(span.start).line + 1;
  const times = (n: number) => (n === 1 ? 'once' : `${n} times`);
  if (target.kind === 'documentIdColumn') {
    const defined = ids.definitions.filter((d) => d.qualifier === target.qualifier).length;
    const used = ids.uses.filter((u) => u.qualifier === target.qualifier).length;
    return [
      `**&${target.qualifier}**: document id`,
      '',
      `${defined} ${defined === 1 ? 'id' : 'ids'} defined in this file, used ${times(used)}. A column of its own gives each row's item an id; inside a reference it names the item by its id.`,
    ].join('\n');
  }
  const definitions = definitionsOf(ids, target.qualifier, target.value);
  const uses = usesOf(ids, target.qualifier, target.value);
  const where = definitions.length
    ? `Defined on line ${definitions.map((d) => line(d.span)).join(', ')}`
    : "No row of this file defines it: ImpEx can't import the rows that use it";
  return [`**&${target.qualifier}** \`${target.value}\``, '', `${where}; used ${times(uses.length)} in this file.`].join('\n');
}

/** What a value's column is: its header cell, the attribute and its type. Undefined for an empty subtype field. */
export function impexColumnMarkdown(project: ProjectState, doc: ImpexDocument, cell: ImpexCell): string | undefined {
  const header = cell.block.header;
  const count = header.columns.length;
  const typeCode = headerTypeCode(doc, header) ?? header.typeCode;
  if (cell.index === 0) {
    const value = cell.field?.value.trim();
    return value ? `**Type of this row**: \`${value}\`, instead of the header's \`${typeCode}\`` : undefined;
  }
  const column = cell.column;
  if (!column) return `**No column**: the header has ${count} ${count === 1 ? 'column' : 'columns'}, and this is value ${cell.index}`;
  const lines = [`**Column ${column.index} of ${count}**: \`${column.text}\``];
  const attribute = column.attribute;
  if (attribute) {
    const resolved = resolveColumn(doc, project.types, header, column);
    const kind = (resolved.expansion?.node ?? attribute).kind;
    if (resolved.attribute) {
      const found = resolved.attribute;
      const flags = effectiveModifiers(attribute)
        .filter((m) => ['unique', 'lang', 'default', 'mode', 'translator'].includes(m.key.toLowerCase()) && !(m.key.toLowerCase() === 'unique' && m.value.trim().toLowerCase() !== 'true'))
        .map((m) => (m.key.toLowerCase() === 'unique' ? 'unique' : `${m.key} \`${m.value}\``));
      lines.push('', [`\`${found.declaredOn}.${found.attribute.qualifier}\`: \`${formatType(found.attribute)}\``, ...flags].join(' · '));
    } else if (kind === 'special') {
      lines.push('', 'A special column: its translator reads the value, no attribute of the type.');
    } else if (kind === 'documentId') {
      lines.push('', "A document id column: the value names the row's item for references in this file.");
    } else if (resolved.owner) {
      lines.push('', `Not an attribute of \`${resolved.owner.code}\` here.`);
    }
  }
  return lines.join('\n');
}

/** A cron expression in words, with its fields named. */
export function cronMarkdown(expression: string): string {
  const reading = readCronExpression(expression);
  const lines = [`**Cron expression** (Quartz, seconds first)`, ''];
  if (reading.error) lines.push(`Quartz doesn't accept it: ${reading.error}`, '');
  else if (reading.sentence) lines.push(`${reading.sentence}.`, '');
  else lines.push('Not read in words here; its fields:', '');
  lines.push('| Field | Value | Means |', '|---|---|---|');
  for (const field of reading.fields) lines.push(`| ${field.name} | \`${field.text}\` | ${field.words ?? ''} |`);
  return lines.join('\n');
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
  // On a value, its column first: a wide table hides the header.
  hover(here) {
    const doc = here.parsed(parseDocument);
    const target = impexTargetAt(doc, here.project.types, here.offset);
    const hover = target && impexHover(here.project, target, doc);
    const cell = impexCellAt(doc, here.offset);
    const column = cell?.row ? impexColumnMarkdown(here.project, doc, cell) : undefined;
    if (!column) return hover && target ? { ...hover, range: here.range(target.span) } : null;
    const value = hover && MarkupContent.is(hover.contents) ? `${column}\n\n---\n\n${hover.contents.value}` : column;
    const span = hover && target ? target.span : (cell!.field?.span ?? cell!.span);
    return { contents: { kind: MarkupKind.Markdown, value }, range: here.range(span) };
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
  typeAt(here) {
    const target = impexTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
    return target?.kind === 'type' ? target.code : undefined;
  },
  rowQuery: (here) => rowToFlexibleSearch(here.parsed(parseDocument), here.project.types, here.offset, here.project.propertyMap()) ?? null,
  column(here, command, settings) {
    const result = editImpexColumn(here.parsed(parseDocument), here.offset, command, settings.impex);
    if ('refused' in result) return result;
    const edited = applyImpexEdits(here.text, result.edits);
    return { edits: result.edits.map((edit) => ({ range: here.range(edit.span), newText: edit.newText })), cursor: new LineIndex(edited).positionAt(result.cursor) };
  },
  problems: {
    checks: 'impex',
    whileOpen: isImpex,
    open: (here) => impexDiagnostics(here.project, here.parsed(parseDocument)),
    saved: { of: (file) => file.toLowerCase().endsWith('.impex'), check: (project, _file, text) => impexDiagnostics(project, parseImpex(text)) },
  },
  quickFixes: impexFixes,
  // A class without source, which the client then asks the Java extension for; a job's bean that's a compiled class.
  compiledClass(here) {
    const target = impexTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
    return target?.kind === 'class' && !classLocation(here.project.java, target.className) ? target.className : undefined;
  },
  compiledBean(here) {
    const target = impexTargetAt(here.parsed(parseDocument), here.project.types, here.offset);
    return target?.kind === 'bean' ? here.project.spring.resolve(JOB_CONTEXT, target.name)?.bean : undefined;
  },
};
