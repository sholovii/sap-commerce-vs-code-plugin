// Business process definitions: node names go to their node in the file, action beans to the
// Spring bean the core context uses, processClass to the class or its item type; hover,
// completion, and the checks of the open file.
import {
  checkProcess,
  isProcessDefinition,
  LineIndex,
  parseProcessXml,
  processLoading,
  processTargetAt,
  type ProcessDefinition,
  type ProcessNode,
  type ProcessProblemCode,
  type ProcessTarget,
} from '@vscode-hybris/core';
import { CompletionItemKind, DiagnosticSeverity, DiagnosticTag, MarkupKind, type CompletionItem, type Diagnostic, type Hover, type Location } from 'vscode-languageserver';
import { beanLocation, toLocation, toUri } from '../lsp';
import type { ProjectState } from '../workspace';
import { processHighlights } from './documentFeatures';
import type { FileKind, Here } from './fileKind';
import { processOutline } from './outline';
import { beanFix, closestNames, type QuickFixes } from './quickFixes';
import { prepareRename, rename } from './rename';
import { typeMarkdown } from './typeMarkdown';
import { classLocation, resolutionMarkdown, springReferences } from './springBeans';

/** The process engine looks action beans up in the core context. */
const CONTEXT = 'core';
const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };

export interface ProcessHere {
  project: ProjectState;
  uri: string;
  file: string;
  text: string;
  offset: number;
  definition: ProcessDefinition;
}

const rangeOf = (text: string, span: { start: number; end: number }) => new LineIndex(text).range(span);

/** The item type of a Model class: `…OrderProcessModel` → OrderProcess. */
function modelType(project: ProjectState, className: string) {
  const simple = className.slice(className.lastIndexOf('.') + 1);
  const type = simple.endsWith('Model') ? project.types.get(simple.slice(0, -'Model'.length)) : undefined;
  return type?.kind === 'item' ? type : undefined;
}

export function processDefinition(here: ProcessHere): Location[] | null {
  const target = processTargetAt(here.definition, here.offset);
  if (!target) return null;
  switch (target.kind) {
    case 'node': {
      // On the id itself, VS Code then shows the node's uses instead.
      const node = here.definition.nodes.find((n) => n.id.value === target.name);
      return node ? [{ uri: here.uri, range: rangeOf(here.text, node.id) }] : [];
    }
    case 'bean': {
      const bean = here.project.spring.resolve(CONTEXT, target.name)?.bean;
      const location = bean && beanLocation(bean);
      return location ? [location] : [];
    }
    case 'class': {
      const location = classLocation(here.project.java, target.className);
      if (location) return [location];
      const type = modelType(here.project, target.className);
      return type ? (type.creator ? [type.creator.location] : type.declarations.map((d) => d.location)).map(toLocation) : [];
    }
  }
}

/** The actions of the loaded process files that run a bean, for find references on it. */
export function processUsagesOfBean(project: ProjectState, name: string): Location[] {
  return project.processes.beanUsages(project.spring, name).map((u) => ({ uri: toUri(u.file), range: u.range }));
}

/** The bean of an action's `bean` at the cursor. */
export function processBeanAt(here: ProcessHere) {
  const target = processTargetAt(here.definition, here.offset);
  return target?.kind === 'bean' ? here.project.spring.resolve(CONTEXT, target.name)?.bean : undefined;
}

export function processReferences(here: ProcessHere, includeDeclaration: boolean): Location[] | null {
  const target = processTargetAt(here.definition, here.offset);
  if (!target) return null;
  if (target.kind === 'bean') {
    // This file's own actions too, in case no Spring bean loads it (or it isn't saved).
    const own = here.definition.nodes.filter((n) => n.bean?.value === target.name).map((n) => ({ uri: here.uri, range: rangeOf(here.text, n.bean!) }));
    const all = [...springReferences(here.project.spring, { kind: 'reference', name: target.name, start: target.start, end: target.end }, includeDeclaration), ...own, ...processUsagesOfBean(here.project, target.name)];
    const seen = new Set<string>();
    return all.filter((l) => {
      const key = `${l.uri}#${l.range.start.line}:${l.range.start.character}`;
      return !seen.has(key) && Boolean(seen.add(key));
    });
  }
  if (target.kind !== 'node') return null;
  const node = here.definition.nodes.find((n) => n.id.value === target.name);
  const spans = [...(includeDeclaration && node ? [node.id] : []), ...here.definition.references.filter((r) => r.value === target.name)];
  return spans.map((span) => ({ uri: here.uri, range: rangeOf(here.text, span) }));
}

export function processHover(here: ProcessHere): Hover | null {
  const target = processTargetAt(here.definition, here.offset);
  if (!target) return null;
  const value = hoverText(here, target);
  return value ? { contents: { kind: MarkupKind.Markdown, value }, range: rangeOf(here.text, target) } : null;
}

function hoverText(here: ProcessHere, target: ProcessTarget): string | undefined {
  if (target.kind === 'bean') return resolutionMarkdown(here.project.spring, CONTEXT, target.name, here.project.populators());
  if (target.kind === 'class') {
    const type = modelType(here.project, target.className);
    if (type) return typeMarkdown(here.project.types, type.code);
    return `**${target.className}**\n\n${classLocation(here.project.java, target.className) ? 'Source in this project' : 'No source in this project (in a jar, or not built yet)'}`;
  }
  const node = here.definition.nodes.find((n) => n.id.value === target.name);
  return node ? nodeMarkdown(here.definition, node) : `**${target.name}**: no node with this id in this process`;
}

function nodeMarkdown(definition: ProcessDefinition, node: ProcessNode): string {
  const what =
    node.kind === 'action'
      ? `action, runs \`${node.bean?.value ?? '?'}\``
      : node.kind === 'end'
        ? `end, ${node.state ?? 'no state'}`
        : node.kind === 'scriptAction'
          ? 'script action'
          : node.kind;
  const next = definition.references.filter((r) => r.from === node.id.value).map((r) => (r.label ? `${r.label} → \`${r.value}\`` : `→ \`${r.value}\``));
  const from = [...new Set(definition.references.filter((r) => r.value === node.id.value).map((r) => (r.from ? `\`${r.from}\`` : r.role)))];
  const lines = [`**${node.id.value}**: ${what}`];
  if (next.length) lines.push('', next.join(' · '));
  lines.push('', from.length ? `Reached from ${from.join(', ')}` : 'Nothing in this process leads here');
  return lines.join('\n');
}

export function processCompletions(here: ProcessHere): CompletionItem[] | null {
  const target = processTargetAt(here.definition, here.offset);
  if (!target || target.kind === 'class' || (target.kind === 'node' && target.declaration)) return null;
  const range = rangeOf(here.text, target);
  if (target.kind === 'node') {
    return here.definition.nodes.map((n) => ({
      label: n.id.value,
      kind: CompletionItemKind.EnumMember,
      detail: n.kind === 'action' ? `action: ${n.bean?.value ?? ''}` : n.kind,
      textEdit: { range, newText: n.id.value },
    }));
  }
  // Action beans first.
  return here.project.spring.namesIn(CONTEXT).map((name) => ({
    label: name,
    kind: CompletionItemKind.Reference,
    sortText: `${/Action$/.test(name) ? 0 : 1}${name}`,
    textEdit: { range, newText: name },
  }));
}

export function processDiagnostics(here: Omit<ProcessHere, 'offset'>): Diagnostic[] {
  const { project } = here;
  // Without the platform, SAP's beans and process registrations aren't known.
  const platform = Boolean(project.layout.platformDir);
  const loaded = platform ? processLoading(project.model, project.spring, here.file) : undefined;
  const problems = checkProcess(here.definition, {
    ...(platform ? { beanExists: (name: string) => Boolean(project.spring.resolve(CONTEXT, name)) } : {}),
    ...(loaded ? { loaded } : {}),
  });
  const lines = new LineIndex(here.text);
  return problems.map((p) => {
    const diagnostic: Diagnostic = { severity: SEVERITY[p.severity], range: lines.range(p), message: p.message, source: 'SAP Commerce', code: p.code, ...(p.data ? { data: p.data } : {}) };
    if (p.code === 'unreachable-node') diagnostic.tags = [DiagnosticTag.Unnecessary];
    return diagnostic;
  });
}

const processFixes: QuickFixes<ProcessProblemCode> = {
  checks: 'businessProcess',
  byCode: {
    'unknown-node': (here, diagnostic) => closestNames(here, diagnostic, () => parseProcessXml(here.text)?.nodes.map((n) => n.id.value) ?? []),
    'unknown-bean': beanFix,
  },
};

/** The parsed process; the key of the document cache. */
const parseDefinition = (text: string): ProcessDefinition => parseProcessXml(text) ?? { nodes: [], references: [] };

const processHere = (here: Here): ProcessHere => ({ project: here.project, uri: here.uri, file: here.file, text: here.text, offset: here.offset, definition: here.parsed(parseDefinition) });

/** `.xml` in any case: an open file and a closed one are recognised alike. */
const isXmlFile = (fileOrUri: string) => fileOrUri.toLowerCase().endsWith('.xml');

/** Business process definitions: XML files known by their root element. */
export const processFile: FileKind = {
  name: 'process',
  inProject: (_project, file, text) => isXmlFile(file) && isProcessDefinition(text),
  withoutProject: (_path, text) => isProcessDefinition(text),
  definition: (here) => processDefinition(processHere(here)),
  references: (here, includeDeclaration) => processReferences(processHere(here), includeDeclaration),
  hover: (here) => processHover(processHere(here)),
  completion: (here) => processCompletions(processHere(here)),
  highlights: { inProject: (here) => processHighlights(here.parsed(parseDefinition), here.text, here.offset) },
  prepareRename: { inProject: (here) => prepareRename({ kind: 'process', definition: here.parsed(parseDefinition), text: here.text }, here.offset) },
  rename: { inProject: (here, newName) => rename({ kind: 'process', definition: here.parsed(parseDefinition), text: here.text }, here.offset, newName) },
  symbols: (here) => processOutline(here.text),
  compiledBean: (here) => processBeanAt(processHere(here)),
  problems: {
    checks: 'businessProcess',
    whileOpen: (document) => isXmlFile(document.uri) && isProcessDefinition(document.getText()),
    open: (here) => processDiagnostics(processHere(here)),
    saved: {
      of: (file, text) => isXmlFile(file) && isProcessDefinition(text),
      check(project, file, text) {
        const definition = parseProcessXml(text);
        return definition ? processDiagnostics({ project, uri: toUri(file), file, text, definition }) : undefined;
      },
    },
  },
  quickFixes: processFixes,
};
