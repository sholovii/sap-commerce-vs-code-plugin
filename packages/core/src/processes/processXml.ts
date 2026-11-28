// Business process definitions of SAP's process engine: the nodes of a process, the node names
// its transitions lead to and the Spring beans its actions run, with offsets, and the checks of
// one file. Files have no fixed name (order-process.xml, *EmailProcess.xml); a file is one when
// its root is <process> in SAP's namespace.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ProblemData } from '../checks';
import type { ProjectModel } from '../project/discovery';
import { isInside } from '../paths';
import type { SpringIndex } from '../spring/springIndex';
import { attribute, findAttribute, parseXml, type XmlElement } from '../xml';

export const PROCESS_NAMESPACE = 'http://www.hybris.de/xsd/processdefinition';

export type ProcessNodeKind = 'action' | 'scriptAction' | 'split' | 'wait' | 'end' | 'join' | 'notify';
const NODE_KINDS = new Set<string>(['action', 'scriptAction', 'split', 'wait', 'end', 'join', 'notify']);

/** An attribute value and its offsets, without the quotes. */
export interface ProcessValue {
  value: string;
  start: number;
  end: number;
}

/** Where a node name is written: `start`, `onError`, `to`, `then` or `targetNode name`. */
export type ProcessReferenceRole = 'start' | 'onError' | 'transition' | 'then' | 'choice' | 'timeout' | 'targetNode';

export interface ProcessReference extends ProcessValue {
  role: ProcessReferenceRole;
  /** The node it leads from; none for `start` and `onError`. */
  from?: string;
  /** Transition name or choice id, for hovers: OK, NOK. */
  label?: string;
}

export interface ProcessNode {
  kind: ProcessNodeKind;
  id: ProcessValue;
  /** The Spring bean an action runs. */
  bean?: ProcessValue;
  /** SUCCEEDED, FAILED or ERROR, for end nodes. */
  state?: string;
  /** The text of an end node: what the process ended with. */
  message?: string;
  /** What a wait node waits for: its `event`, or the `event` of its `case`. */
  event?: { name: string; cases: boolean };
  /** The `delay` of a wait node's `timeout`. */
  timeout?: string;
  /** The `type` of a script action's script. */
  scriptType?: string;
  /** The `name`s of a notify node's user groups. */
  userGroups?: string[];
}

export interface ProcessDefinition {
  name?: ProcessValue;
  processClass?: ProcessValue;
  nodes: ProcessNode[];
  /** Every place a node name goes, empty values included (for completion). */
  references: ProcessReference[];
}

/** Whether the text is a process definition: its root is SAP's <process> element. */
export function isProcessDefinition(text: string): boolean {
  const head = text.slice(0, 8000);
  const root = /<(?![?!])([\w.-]+:)?([\w.-]+)\b[^>]*>/.exec(head.replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length)));
  return Boolean(root && root[2] === 'process' && root[0].includes(PROCESS_NAMESPACE));
}

const localName = (element: XmlElement) => element.name.slice(element.name.indexOf(':') + 1);

export function parseProcessXml(text: string): ProcessDefinition | undefined {
  const root = parseXml(text).root;
  if (!root || localName(root) !== 'process') return undefined;
  const value = (element: XmlElement, name: string): ProcessValue | undefined => {
    const a = findAttribute(element, name);
    return a ? { value: a.value.trim(), start: a.valueRange.start, end: a.valueRange.end } : undefined;
  };
  const definition: ProcessDefinition = { nodes: [], references: [] };
  const name = value(root, 'name');
  const processClass = value(root, 'processClass');
  if (name) definition.name = name;
  if (processClass) definition.processClass = processClass;
  const refer = (element: XmlElement, attributeName: string, role: ProcessReferenceRole, from?: string, label?: string) => {
    const found = value(element, attributeName);
    if (!found) return;
    const reference: ProcessReference = { ...found, role };
    if (from !== undefined) reference.from = from;
    if (label) reference.label = label;
    definition.references.push(reference);
  };
  refer(root, 'start', 'start');
  refer(root, 'onError', 'onError');

  for (const element of root.children) {
    const kind = localName(element);
    if (!NODE_KINDS.has(kind)) continue;
    const id = value(element, 'id');
    if (!id) continue;
    const node: ProcessNode = { kind: kind as ProcessNodeKind, id };
    const bean = kind === 'action' ? value(element, 'bean') : undefined;
    if (bean) node.bean = bean;
    const state = kind === 'end' ? attribute(element, 'state') : undefined;
    if (state) node.state = state;
    const message = kind === 'end' ? element.text.trim() : '';
    if (message) node.message = message;
    definition.nodes.push(node);

    refer(element, 'then', 'then', id.value, 'then');
    for (const child of element.children) {
      const childKind = localName(child);
      if (childKind === 'transition') refer(child, 'to', 'transition', id.value, attribute(child, 'name'));
      else if (childKind === 'targetNode') refer(child, 'name', 'targetNode', id.value);
      else if (childKind === 'timeout') {
        refer(child, 'then', 'timeout', id.value, 'timeout');
        const delay = attribute(child, 'delay')?.trim();
        if (delay) node.timeout = delay;
      } else if (childKind === 'event' && child.text.trim()) node.event = { name: child.text.trim(), cases: false };
      else if (childKind === 'case') {
        const event = attribute(child, 'event')?.trim();
        if (event) node.event = { name: event, cases: true };
        for (const choice of child.children) if (localName(choice) === 'choice') refer(choice, 'then', 'choice', id.value, attribute(choice, 'id'));
      } else if (childKind === 'script') {
        const type = attribute(child, 'type')?.trim();
        if (type) node.scriptType = type;
      } else if (childKind === 'userGroup') {
        const group = attribute(child, 'name')?.trim();
        if (group) node.userGroups = [...(node.userGroups ?? []), group];
      }
    }
  }
  return definition;
}

export type ProcessTarget =
  | { kind: 'node'; name: string; start: number; end: number; declaration: boolean; reference?: ProcessReference }
  | { kind: 'bean'; name: string; start: number; end: number }
  | { kind: 'class'; className: string; start: number; end: number };

const covers = (v: ProcessValue, offset: number) => offset >= v.start && offset <= v.end;

/** What the cursor is on: a node id or a node name, an action's bean, the process class. */
export function processTargetAt(definition: ProcessDefinition, offset: number): ProcessTarget | undefined {
  for (const node of definition.nodes) {
    if (covers(node.id, offset)) return { kind: 'node', name: node.id.value, start: node.id.start, end: node.id.end, declaration: true };
    if (node.bean && covers(node.bean, offset)) return { kind: 'bean', name: node.bean.value, start: node.bean.start, end: node.bean.end };
  }
  const reference = definition.references.find((r) => covers(r, offset));
  if (reference) return { kind: 'node', name: reference.value, start: reference.start, end: reference.end, declaration: false, reference };
  const processClass = definition.processClass;
  if (processClass && covers(processClass, offset)) return { kind: 'class', className: processClass.value, start: processClass.start, end: processClass.end };
  return undefined;
}

export type ProcessProblemCode = 'unknown-node' | 'duplicate-node' | 'unknown-bean' | 'unreachable-node' | 'not-loaded';

export interface ProcessProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: ProcessProblemCode;
  message: string;
  start: number;
  end: number;
  /** For the quick fix: the context of an unknown bean. */
  data?: ProblemData;
}

export interface ProcessCheckContext {
  /** Whether a bean name is known; leave out when the beans aren't all known (no platform on disk). */
  beanExists?: (name: string) => boolean;
  /**
   * Whether a ProcessDefinitionResource of the core context loads the file, and its classpath
   * path. When it doesn't, its beans aren't checked: a test context may load it, or nothing.
   */
  loaded?: { loaded: boolean; classpathPath: string };
}

export function checkProcess(definition: ProcessDefinition, context: ProcessCheckContext = {}): ProcessProblem[] {
  const problems: ProcessProblem[] = [];
  const ids = new Set<string>();
  const notLoaded = context.loaded && !context.loaded.loaded;
  if (notLoaded && definition.name) {
    problems.push({
      severity: 'info',
      code: 'not-loaded',
      message: `No ProcessDefinitionResource bean in the core context has classpath:/${context.loaded!.classpathPath} as its resource, so the process engine doesn't load this file (a test context may). Its action beans aren't checked.`,
      ...span(definition.name),
    });
  }
  for (const node of definition.nodes) {
    if (ids.has(node.id.value)) {
      problems.push({ severity: 'error', code: 'duplicate-node', message: `Another node is already called "${node.id.value}"`, ...span(node.id) });
    }
    ids.add(node.id.value);
    if (node.bean?.value && context.beanExists && !notLoaded && !context.beanExists(node.bean.value)) {
      problems.push({ severity: 'warning', code: 'unknown-bean', message: `No Spring bean or alias "${node.bean.value}" in the core context`, ...span(node.bean), data: { context: 'core' } });
    }
  }
  for (const reference of definition.references) {
    if (!reference.value || ids.has(reference.value)) continue;
    // The process engine looks a node up only when it gets there: NoSuchNodeException.
    problems.push({ severity: 'error', code: 'unknown-node', message: `No node "${reference.value}" in this process`, ...span(reference) });
  }
  problems.push(...unreachable(definition, ids));
  return problems;
}

/**
 * Nodes that run something but that the process can't get to from its start node or its error
 * node. Unused end nodes are left alone: SAP's processes keep a `failed` end by habit.
 */
function unreachable(definition: ProcessDefinition, ids: ReadonlySet<string>): ProcessProblem[] {
  const start = definition.references.find((r) => r.role === 'start')?.value;
  if (!start || !ids.has(start)) return [];
  const next = new Map<string, string[]>();
  for (const r of definition.references) if (r.from !== undefined) next.set(r.from, [...(next.get(r.from) ?? []), r.value]);
  const reached = new Set<string>();
  const pending = [start, ...definition.references.filter((r) => r.role === 'onError').map((r) => r.value)];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (reached.has(id)) continue;
    reached.add(id);
    pending.push(...(next.get(id) ?? []));
  }
  return definition.nodes
    .filter((n) => n.kind !== 'end' && !reached.has(n.id.value))
    .map((n) => ({
      severity: 'hint' as const,
      code: 'unreachable-node' as const,
      message: `Nothing leads to "${n.id.value}" from the start node: it runs only if the process is restarted at it`,
      ...span(n.id),
    }));
}

const span = (v: ProcessValue) => ({ start: v.start, end: v.end });

/**
 * Whether the core context loads a process file, judged by its classpath path in a loaded
 * extension's resources; undefined for files outside them.
 */
export function processLoading(project: ProjectModel, spring: SpringIndex, file: string): ProcessCheckContext['loaded'] {
  const extension = project.extensions.find((e) => isInside(path.join(e.dir, 'resources'), file));
  if (!extension) return undefined;
  const classpathPath = path.relative(path.join(extension.dir, 'resources'), file).split(path.sep).join('/');
  return { loaded: spring.processDefinitions('core').has(classpathPath), classpathPath };
}

/**
 * The process files the core context loads: each ProcessDefinitionResource's `resource`, looked
 * for in the bean's own extension first, then in every loaded extension's resources.
 */
export function loadedProcessFiles(project: ProjectModel, spring: SpringIndex): string[] {
  const files: string[] = [];
  for (const [classpathPath, bean] of spring.processDefinitions('core')) {
    const owner = project.extensions.find((e) => e.name === bean.extension);
    for (const extension of owner ? [owner, ...project.extensions] : project.extensions) {
      const file = path.join(extension.dir, 'resources', ...classpathPath.split('/'));
      if (existsSync(file)) {
        files.push(file);
        break;
      }
    }
  }
  return files;
}
