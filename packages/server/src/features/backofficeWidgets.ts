// Backoffice widgets files (`<ext>-backoffice-widgets.xml`, the Backoffice's own and the files
// they import): a widget id of a connection, an extension, a remove or a move goes to the widget
// in any widgets file the Backoffice reads (SAP's too), a `STUB_` id to its action or editor
// definition, `widgetDefinitionId` to the definition (on disk or in a jar), a socket name to where
// the widget's definition or virtual sockets declare it, an import to its file; Find References,
// hover and completion on the same; the outline; and the problems of the own files.
import path from 'node:path';
import {
  checkWidgetsFile,
  isWidgetsXml,
  LineIndex,
  parseWidgetsXml,
  resolveWidgetsImport,
  STUB_PREFIX,
  widgetSlotAt,
  type IndexedDefinition,
  type WidgetIndex,
  type WidgetProblemCode,
  type WidgetSlot,
  type WidgetsFile,
} from '@vscode-hybris/core';
import { CompletionItemKind, DiagnosticSeverity, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { toUri } from '../lsp';
import type { ProjectState } from '../workspace';
import type { FileKind, Here } from './fileKind';
import { widgetsOutline } from './outline';
import { closestNames, type QuickFixes } from './quickFixes';

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };
const EMPTY: WidgetsFile = { roots: [], widgets: [], extensions: [], connections: [], imports: [], slots: [] };

/** The parsed open file; the key of the document cache. */
const parseOpenFile = (text: string): WidgetsFile => parseWidgetsXml(text) ?? EMPTY;

/** `.xml` in any case: an open file and a closed one are recognised alike. */
const isXmlFile = (fileOrUri: string) => fileOrUri.toLowerCase().endsWith('.xml');

const location = (file: string, lines: LineIndex, span: { start: number; end: number }): Location => ({ uri: toUri(file), range: lines.range(span) });

/** A file for a hover: relative to the installation, or `<jar name>!/<entry>`. */
function shortPath(project: ProjectState, file: string): string {
  const at = file.indexOf('!/');
  return at < 0 ? path.relative(project.layout.hybrisDir, file) : `${path.basename(file.slice(0, at))}!/${file.slice(at + 2)}`;
}

/** Where a definition is: its id, or its root element when it has none (it extends another). */
const definitionLocation = (d: IndexedDefinition): Location =>
  location(d.file, d.lines, d.definition.id ?? { start: d.definition.start, end: d.definition.start });

interface WidgetsHere {
  project: ProjectState;
  file: string;
  text: string;
  offset: number;
  parsed: WidgetsFile;
}

const widgetsHere = (here: Here): WidgetsHere => ({ project: here.project, file: here.file, text: here.text, offset: here.offset, parsed: here.parsed(parseOpenFile) });

/** The source (or importer) the open file is to the index, for imports relative to it. */
function sourceOf(here: WidgetsHere) {
  const index = here.project.widgets.index();
  const known = index.files.find((f) => f.source.file === here.file)?.source;
  if (known) return known;
  const extension = here.project.model.extensions.find((e) => here.file.startsWith(e.dir + path.sep));
  return { file: here.file, extension: extension?.name ?? '', role: 'import' as const };
}

export function widgetsDefinition(here: WidgetsHere): Location[] | null {
  const slot = widgetSlotAt(here.parsed, here.offset);
  if (!slot) return null;
  const index = here.project.widgets.index();
  switch (slot.kind) {
    case 'widget': {
      const stub = index.stubDefinition(slot.value);
      if (stub && !index.declarations(slot.value).length) return [definitionLocation(stub)];
      const declared = index.declarations(slot.value);
      const ignored = declared.length ? [] : index.ignoredDeclarations(slot.value);
      return [...declared, ...ignored].map((d) => location(d.file.source.file, d.file.lines, d.widget.id));
    }
    case 'definition': {
      const { own, extending } = index.definitionsOf(slot.value);
      return [...own, ...extending].map(definitionLocation);
    }
    case 'socket': {
      if (!slot.widget) return [];
      return index
        .socketsOf(slot.widget)
        .sockets.filter((s) => s.direction === slot.direction && s.id === slot.value)
        .map((s) => location(s.file, s.lines, s.span));
    }
    case 'import': {
      const file = resolveWidgetsImport(here.project.model, sourceOf(here), slot.value);
      return file ? [{ uri: toUri(file), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }] : [];
    }
  }
}

export function widgetsReferences(here: WidgetsHere, includeDeclaration: boolean): Location[] | null {
  const slot = widgetSlotAt(here.parsed, here.offset);
  if (!slot) return null;
  const index = here.project.widgets.index();
  if (slot.kind === 'widget') {
    const declarations = includeDeclaration ? index.declarations(slot.value).map((d) => location(d.file.source.file, d.file.lines, d.widget.id)) : [];
    const uses = index.references(slot.value).map((r) => location(r.file.source.file, r.file.lines, r.slot));
    // The open file's own uses, when the Backoffice doesn't read it (a module not loaded, say).
    const indexed = index.files.some((f) => f.source.file === here.file);
    const own = indexed ? [] : here.parsed.slots.filter((s) => s.kind === 'widget' && s.value === slot.value && (includeDeclaration || s.role !== 'declaration')).map((s) => location(here.file, new LineIndex(here.text), s));
    return [...declarations, ...uses, ...own];
  }
  if (slot.kind === 'definition') {
    const uses: Location[] = [];
    for (const file of index.files) for (const widget of file.parsed.widgets) if (widget.definition?.value === slot.value) uses.push(location(file.source.file, file.lines, widget.definition));
    const { own } = index.definitionsOf(slot.value);
    return [...(includeDeclaration ? own.map(definitionLocation) : []), ...uses];
  }
  return null;
}

function widgetMarkdown(index: WidgetIndex, id: string, project: ProjectState): string {
  const rel = (file: string) => shortPath(project, file);
  const declared = index.declarations(id);
  if (declared.length) {
    const lines = declared.map(({ file, widget }) => {
      const what = [
        widget.definition ? `\`${widget.definition.value}\`` : 'no definition',
        widget.slot && `slot \`${widget.slot}\``,
        widget.parent && `${widget.inExtension ? 'added to' : 'in'} \`${widget.parent}\``,
        widget.template && 'template',
      ]
        .filter(Boolean)
        .join(', ');
      return `- ${what}: [${rel(file.source.file)}](${toUri(file.source.file)}#L${file.lines.positionAt(widget.id.start).line + 1})`;
    });
    const definition = declared[0]!.widget.definition?.value;
    const name = definition ? index.definitionsOf(definition).own[0]?.definition.name : undefined;
    return [`**${id}**${name ? `: ${name}` : ''}`, '', ...lines, ...socketLines(index, id)].join('\n');
  }
  const stub = index.stubDefinition(id);
  if (stub) return [`**${id}**: the stub widget of the ${stub.definition.kind} \`${stub.definition.id?.value}\`${stub.definition.name ? ` (${stub.definition.name})` : ''}`, '', `[${rel(stub.file)}](${toUri(stub.file)}#L${stub.lines.positionAt(stub.definition.id?.start ?? stub.definition.start).line + 1})`, ...socketLines(index, id)].join('\n');
  const ignored = index.ignoredDeclarations(id)[0];
  if (ignored) return `**${id}**: declared only outside a widget-extension in ${path.basename(ignored.file.source.file)}, which the Backoffice doesn't take from a module's file`;
  const known = index.knows(id);
  return known === undefined ? `**${id}**: not in the widgets files read (the Backoffice's own widgets or the jars' definitions aren't read)` : `**${id}**: no Backoffice widgets file declares it`;
}

function socketLines(index: WidgetIndex, id: string): string[] {
  const { sockets } = index.socketsOf(id);
  const list = (direction: 'input' | 'output') => [...new Set(sockets.filter((s) => s.direction === direction).map((s) => `\`${s.id}\``))].join(', ');
  const inputs = list('input');
  const outputs = list('output');
  return [...(inputs || outputs ? [''] : []), ...(inputs ? [`Inputs: ${inputs}`] : []), ...(inputs && outputs ? [''] : []), ...(outputs ? [`Outputs: ${outputs}`] : [])];
}

function definitionMarkdown(index: WidgetIndex, code: string, project: ProjectState): string {
  const { own, extending } = index.definitionsOf(code);
  const d = own[0];
  if (!d) return `**${code}**: no widget definition with this id${index.definitionsInJars ? '' : ' (the jars\' definitions aren\'t read yet)'}`;
  const rel = (file: string) => shortPath(project, file);
  const lines = [`**${code}**: ${d.definition.kind} definition${d.definition.name ? `, ${d.definition.name}` : ''}`, '', `[${rel(d.file)}](${toUri(d.file)}#L${d.lines.positionAt(d.definition.id?.start ?? 0).line + 1})`];
  if (d.definition.extends) lines.push('', `Extends \`${d.definition.extends.value}\``);
  if (extending.length) lines.push('', `Changed by ${extending.map((e) => `[${rel(e.file)}](${toUri(e.file)})`).join(', ')}`);
  const sockets = (direction: 'input' | 'output') => d.definition.sockets.filter((s) => s.direction === direction).map((s) => `\`${s.id.value}\``).join(', ');
  if (sockets('input')) lines.push('', `Inputs: ${sockets('input')}`);
  if (sockets('output')) lines.push('', `Outputs: ${sockets('output')}`);
  return lines.join('\n');
}

export function widgetsHover(here: WidgetsHere): Hover | null {
  const slot = widgetSlotAt(here.parsed, here.offset);
  if (!slot) return null;
  const index = here.project.widgets.index();
  let value: string | undefined;
  if (slot.kind === 'widget') value = widgetMarkdown(index, slot.value, here.project);
  else if (slot.kind === 'definition') value = definitionMarkdown(index, slot.value, here.project);
  else if (slot.kind === 'socket') value = socketMarkdown(index, slot);
  else {
    const file = resolveWidgetsImport(here.project.model, sourceOf(here), slot.value);
    value = file ? `Imports [${path.relative(here.project.layout.hybrisDir, file)}](${toUri(file)})` : `**${slot.value}**: no loaded extension's resources have this file`;
  }
  return value ? { contents: { kind: MarkupKind.Markdown, value }, range: new LineIndex(here.text).range(slot) } : null;
}

function socketMarkdown(index: WidgetIndex, slot: Extract<WidgetSlot, { kind: 'socket' }>): string | undefined {
  if (!slot.widget) return undefined;
  const { sockets, complete } = index.socketsOf(slot.widget);
  const found = sockets.filter((s) => s.direction === slot.direction && s.id === slot.value);
  if (!found.length) return `**${slot.value}**: ${complete ? `\`${slot.widget}\` has no ${slot.direction} socket of this name in its definition or virtual sockets` : `not found in what's known of \`${slot.widget}\``}`;
  const s = found[0]!;
  return `**${slot.value}**: ${slot.direction} of \`${slot.widget}\`${s.type ? `, \`${s.type}\`` : ''}${s.virtual ? ' (a virtual socket)' : ''}`;
}

export function widgetsCompletions(here: WidgetsHere): CompletionItem[] | null {
  const slot = widgetSlotAt(here.parsed, here.offset);
  if (!slot || slot.kind === 'import' || (slot.kind === 'widget' && slot.role === 'declaration') || (slot.kind === 'socket' && slot.declaration)) return null;
  const index = here.project.widgets.index();
  const range = new LineIndex(here.text).range(slot);
  if (slot.kind === 'widget') {
    const ids = [...new Set([...index.ids(), ...here.parsed.widgets.map((w) => w.id.value)])];
    return [
      ...ids.map((id) => {
        const definition = index.declarations(id)[0]?.widget.definition?.value ?? here.parsed.widgets.find((w) => w.id.value === id)?.definition?.value;
        return { label: id, kind: CompletionItemKind.Reference, ...(definition ? { detail: definition } : {}), textEdit: { range, newText: id } };
      }),
      ...(slot.role === 'source' || slot.role === 'target'
        ? index.stubIds().map((id) => ({ label: id, kind: CompletionItemKind.Event, detail: `stub of ${index.stubDefinition(id)?.definition.kind ?? 'a definition'}`, sortText: `~${id}`, textEdit: { range, newText: id } }))
        : []),
    ];
  }
  if (slot.kind === 'definition') {
    return index.definitionCodes().map((code) => {
      const d = index.definitionsOf(code).own[0]!.definition;
      return { label: code, kind: CompletionItemKind.Class, detail: [d.kind, d.name].filter(Boolean).join(': '), textEdit: { range, newText: code } };
    });
  }
  if (!slot.widget) return null;
  const seen = new Set<string>();
  return index
    .socketsOf(slot.widget)
    .sockets.filter((s) => s.direction === slot.direction && !seen.has(s.id) && seen.add(s.id))
    .map((s) => ({ label: s.id, kind: CompletionItemKind.Property, ...(s.type ? { detail: s.type } : {}), textEdit: { range, newText: s.id } }));
}

/** Problems of the own extensions' widgets files. */
export function widgetDiagnosticsByFile(project: ProjectState): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const result = new Map<string, Diagnostic[]>();
  if (!own.size) return result;
  const index = project.widgets.index();
  for (const file of index.files) {
    if (!own.has(file.source.extension)) continue;
    const diagnostics = checkWidgetsFile(file, index).map(
      (p): Diagnostic => ({ severity: SEVERITY[p.severity], range: p.location.range, message: p.message, source: 'SAP Commerce', code: p.code }),
    );
    if (diagnostics.length) result.set(file.source.file, diagnostics);
  }
  return result;
}

const widgetFixes: QuickFixes<WidgetProblemCode> = {
  checks: 'backoffice',
  byCode: {
    'unknown-widget': (here, diagnostic) => {
      const index = here.project.widgets.index();
      const word = here.text.slice(new LineIndex(here.text).offsetAt(diagnostic.range.start), new LineIndex(here.text).offsetAt(diagnostic.range.end));
      return closestNames(here, diagnostic, () => (word.startsWith(STUB_PREFIX) ? index.stubIds() : index.ids()));
    },
  },
};

/** Widgets files: XML whose root is `<widgets>`. Their problems are published with the project's (widgetDiagnosticsByFile). */
export const widgetsFile: FileKind = {
  name: 'backofficeWidgets',
  inProject: (_project, file, text) => isXmlFile(file) && isWidgetsXml(text),
  withoutProject: (path, text) => isXmlFile(path) && isWidgetsXml(text),
  definition: (here) => widgetsDefinition(widgetsHere(here)),
  references: (here, includeDeclaration) => widgetsReferences(widgetsHere(here), includeDeclaration),
  hover: (here) => widgetsHover(widgetsHere(here)),
  completion: (here) => widgetsCompletions(widgetsHere(here)),
  symbols: (here) => widgetsOutline(here.text),
  quickFixes: widgetFixes,
};
