// VS Code's smaller document features where they fit: folding in ImpEx (blocks, comment runs,
// user rights), highlights of a name's other places in the same file (ImpEx macros, process
// nodes and action beans, Spring bean names), and links on the files Spring XML and
// project.properties name (imports, `classpath:` values, context files).
import path from 'node:path';
import {
  definitionsOf,
  documentIdAt,
  documentIds,
  LineIndex,
  parseSpringXml,
  usesOf,
  parseXml,
  processTargetAt,
  type ImpexDocument,
  type LoadedExtension,
  type ProcessDefinition,
  type SpringResources,
  type XmlElement,
} from '@vscode-hybris/core';
import { DocumentHighlightKind, FoldingRangeKind, type DocumentHighlight, type DocumentLink, type FoldingRange, type Range } from 'vscode-languageserver';
import { toUri } from '../lsp';

/** ImpEx: each block, each run of comment lines, each user rights section. */
export function impexFolding(doc: ImpexDocument): FoldingRange[] {
  const line = (offset: number) => doc.lines.positionAt(offset).line;
  const ranges: FoldingRange[] = [];
  for (const block of doc.blocks) {
    const end = line(block.rows.at(-1)?.span.end ?? block.header.span.end);
    const start = line(block.header.span.start);
    if (end > start) ranges.push({ startLine: start, endLine: end });
  }
  let run: { start: number; end: number } | undefined;
  const flush = () => {
    if (run && run.end > run.start) ranges.push({ startLine: run.start, endLine: run.end, kind: FoldingRangeKind.Comment });
    run = undefined;
  };
  for (const comment of doc.comments) {
    const at = line(comment.start);
    if (run && at === run.end + 1) run.end = at;
    else {
      flush();
      run = { start: at, end: at };
    }
  }
  flush();
  for (const rights of doc.userRights) {
    const start = line(rights.start);
    const end = line(rights.end);
    if (end > start) ranges.push({ startLine: start, endLine: end, kind: FoldingRangeKind.Region });
  }
  return ranges.sort((a, b) => a.startLine - b.startLine);
}

/** ImpEx: the macro under the cursor, where it's defined (write) and used (read). */
export function impexHighlights(doc: ImpexDocument, offset: number): DocumentHighlight[] {
  const covers = (s: { start: number; end: number }) => offset >= s.start && offset <= s.end;
  const name = doc.macros.find((m) => covers(m.nameSpan))?.name ?? doc.macroUsages.find((u) => covers(u.span))?.name;
  if (!name) {
    // A document id: its `&name` columns, or the rows that define and use one id.
    const id = documentIdAt(doc, offset);
    if (!id) return [];
    const ids = documentIds(doc);
    const kind = (role: 'definition' | 'use') => (role === 'definition' ? DocumentHighlightKind.Write : DocumentHighlightKind.Read);
    const spans =
      id.kind === 'documentIdColumn'
        ? ids.columns.filter((c) => c.qualifier === id.qualifier)
        : [...definitionsOf(ids, id.qualifier, id.value), ...usesOf(ids, id.qualifier, id.value)];
    return spans.map((s) => ({ range: doc.lines.range(s.span), kind: kind(s.role) }));
  }
  return [
    ...doc.macros.filter((m) => m.name === name).map((m) => ({ range: doc.lines.range(m.nameSpan), kind: DocumentHighlightKind.Write })),
    ...doc.macroUsages.filter((u) => u.name === name).map((u) => ({ range: doc.lines.range(u.span), kind: DocumentHighlightKind.Read })),
  ];
}

/** Business process: a node's id and the places that lead to it; an action bean's other actions. */
export function processHighlights(definition: ProcessDefinition, text: string, offset: number): DocumentHighlight[] {
  const target = processTargetAt(definition, offset);
  if (!target || target.kind === 'class') return [];
  const lines = new LineIndex(text);
  if (target.kind === 'bean') {
    return definition.nodes.filter((n) => n.bean?.value === target.name).map((n) => ({ range: lines.range(n.bean!), kind: DocumentHighlightKind.Read }));
  }
  return [
    ...definition.nodes.filter((n) => n.id.value === target.name).map((n) => ({ range: lines.range(n.id), kind: DocumentHighlightKind.Write })),
    ...definition.references.filter((r) => r.value === target.name).map((r) => ({ range: lines.range(r), kind: DocumentHighlightKind.Read })),
  ];
}

/** Spring XML: the places in the file where a bean name stands: its definition, aliases, references. */
export function springHighlights(text: string, file: string, name: string): DocumentHighlight[] {
  const spring = parseSpringXml(text, file, '');
  const highlights: DocumentHighlight[] = [];
  for (const bean of spring.beans) if (bean.names.includes(name)) highlights.push({ range: bean.location.range, kind: DocumentHighlightKind.Write });
  for (const alias of spring.aliases) {
    if (alias.alias === name) highlights.push({ range: alias.location.range, kind: DocumentHighlightKind.Write });
    if (alias.name === name) highlights.push({ range: alias.nameLocation.range, kind: DocumentHighlightKind.Read });
  }
  for (const reference of spring.references) if (reference.name === name && reference.role !== 'alias') highlights.push({ range: reference.location.range, kind: DocumentHighlightKind.Read });
  return highlights;
}

/**
 * Spring XML: a link on each file a value names: `<import resource>`, and any `classpath:` value
 * (a ProcessDefinitionResource's resource, for one). Patterns (`*`) aren't linked.
 */
export function springLinks(resources: SpringResources, extension: LoadedExtension | undefined, file: string, text: string): DocumentLink[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const lines = new LineIndex(text);
  const links: DocumentLink[] = [];
  const visit = (element: XmlElement) => {
    for (const a of element.attributes) {
      const value = a.value.trim();
      const isImport = element.name.endsWith('import') && a.name === 'resource';
      if (!value || value.includes('*') || !(isImport || /^classpath:/.test(value))) continue;
      const [target] = resources.resolveAll(value, extension, value.startsWith('classpath') ? undefined : path.dirname(file));
      if (target) links.push({ range: lines.range(a.valueRange), target: toUri(target.file) });
    }
    for (const child of element.children) visit(child);
  };
  visit(root);
  return links;
}

/**
 * project.properties and local.properties: a link on each Spring file a context property lists
 * (`<ext>.application-context`, `<ext>.global-context`, `<web>.additionalWebSpringConfigs.<ext>`),
 * resolved as the platform does: in that extension's resources first.
 */
export function propertiesLinks(resources: SpringResources, extensions: readonly LoadedExtension[], text: string): DocumentLink[] {
  const lines = new LineIndex(text);
  const links: DocumentLink[] = [];
  for (const m of text.matchAll(/^[ \t]*([\w.-]+?)\.(application-context|global-context|additionalWebSpringConfigs\.([\w-]+))[ \t]*[=:][ \t]*(.*)$/gm)) {
    const owner = extensions.find((e) => e.name === (m[3] ?? m[1]));
    const valueStart = m.index + m[0].length - m[4]!.length;
    for (const entry of m[4]!.matchAll(/[^,\s][^,]*/g)) {
      const value = entry[0].trim();
      if (!value || value.includes('*')) continue;
      const [target] = resources.resolveAll(value, owner);
      const start = valueStart + entry.index;
      const range: Range = lines.range({ start, end: start + value.length });
      if (target) links.push({ range, target: toUri(target.file) });
    }
  }
  return links;
}

