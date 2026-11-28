// The flow of a business process laid out for a picture: boxes for the nodes and paths for the
// transitions, top to bottom from the start node. A layered layout: cycles broken (a retry, a
// wait that goes back), layers by the longest path from the start node, the nodes of each layer
// ordered to cross fewer edges (barycenter sweeps), placed close to their neighbours, and edges
// that span layers led through gaps by waypoints, so they don't run through boxes. Nodes the
// start node doesn't lead to get rows of their own at the bottom. Pure and deterministic: the
// same definition gives the same picture.
import type { ProcessDefinition, ProcessNode, ProcessReferenceRole } from './processXml';

/** The node kinds of a process, and two of the picture's own: a node no node is called, and the process's onError entry. */
export type FlowNodeKind = ProcessNode['kind'] | 'missing' | 'error';

export interface FlowNode {
  /** Its index in `nodes`, written into the picture. */
  index: number;
  kind: FlowNodeKind;
  /** The node id; for a missing node the name that leads to it. */
  id: string;
  /** Shown under the id: the bean, the event, the state. */
  detail?: string;
  /** For the tooltip: the end's text, the timeout. */
  notes: string[];
  start: boolean;
  /** Whether the start node (or the onError entry) leads here; the rest is greyed. */
  reached: boolean;
  /** SUCCEEDED, FAILED, ERROR for an end. */
  state?: string;
  /** Where a click goes in the XML: the id, or for a missing node the first name of it, for the onError entry its attribute. */
  span: { start: number; end: number };
  /** The box: centre and size. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type FlowEdgeKind = Exclude<ProcessReferenceRole, 'start' | 'onError'> | 'error';

export interface Point {
  x: number;
  y: number;
}

export interface FlowEdge {
  from: number;
  to: number;
  kind: FlowEdgeKind;
  label?: string;
  /** Against the flow: drawn from the lower node up (a loop back). */
  back: boolean;
  /** From the source's border to the target's, through the waypoints between them. */
  points: Point[];
  /** Where the label sits: its centre and size. */
  labelBox?: Box;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlowLayout {
  nodes: FlowNode[];
  edges: FlowEdge[];
  width: number;
  height: number;
  /** The y of the caption over the rows of nodes nothing leads to, if there are any. */
  unreachedCaption?: number;
  /** How many layers the picture has, both parts together. */
  layers: number;
}

// Sizes in px at 100 %; the text widths are estimates for a 12 px sans-serif font.
const ID_CHAR = 7.3;
const DETAIL_CHAR = 6.5;
const KIND_CHAR = 6.2;
const LABEL_CHAR = 6.4;
const PADDING = 12;
const MIN_WIDTH = 96;
export const MAX_TEXT = 40;
const ROW_GAP = 64;
const NODE_GAP = 28;
const DUMMY_WIDTH = 12;
const DUMMY_GAP = 10;
const MARGIN = 24;
const START_MARK = 30;
const SECTION_GAP = 44;
const SWEEPS = 12;

/** A text cut to `max` characters with an ellipsis. */
export function shorten(text: string, max = MAX_TEXT): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export const KIND_LABELS: Record<FlowNodeKind, string> = {
  action: 'action',
  scriptAction: 'script action',
  wait: 'wait',
  split: 'split',
  join: 'join',
  notify: 'notify',
  end: 'end',
  missing: 'no such node',
  error: 'on error',
};

export function kindLabel(node: Pick<FlowNode, 'kind' | 'start'>): string {
  return (node.start ? `start · ${KIND_LABELS[node.kind]}` : KIND_LABELS[node.kind]).toUpperCase();
}

function detailOf(node: ProcessNode): string | undefined {
  switch (node.kind) {
    case 'action':
      return node.bean?.value || undefined;
    case 'scriptAction':
      return node.scriptType;
    case 'wait':
      return node.event ? `${node.event.cases ? 'case' : 'event'}: ${node.event.name}` : undefined;
    case 'end':
      return node.state;
    case 'notify':
      return node.userGroups?.join(', ');
    default:
      return undefined;
  }
}

function boxSize(node: FlowNode): { width: number; height: number } {
  const id = shorten(node.id).length * ID_CHAR;
  const detail = node.detail ? shorten(node.detail).length * DETAIL_CHAR : 0;
  const kind = kindLabel(node).length * KIND_CHAR;
  const width = Math.max(MIN_WIDTH, Math.ceil(Math.max(id, detail, kind) + 2 * PADDING));
  return { width, height: node.detail ? 58 : 44 };
}

interface Graph {
  nodes: FlowNode[];
  edges: Omit<FlowEdge, 'points' | 'back'>[];
  startIndex?: number;
  errorIndex?: number;
}

/** The nodes and edges of a definition, before layout. */
function graphOf(definition: ProcessDefinition): Graph {
  const nodes: FlowNode[] = [];
  const add = (node: Omit<FlowNode, 'index' | 'x' | 'y' | 'width' | 'height' | 'reached' | 'notes'> & { notes?: string[] }) => {
    const full: FlowNode = { notes: [], ...node, index: nodes.length, reached: true, x: 0, y: 0, width: 0, height: 0 };
    Object.assign(full, boxSize(full));
    nodes.push(full);
    return full.index;
  };
  const byId = new Map<string, number>();
  for (const node of definition.nodes) {
    const notes = [];
    if (node.kind === 'action' && node.bean?.value) notes.push(`bean ${node.bean.value}`);
    if (node.timeout) notes.push(`timeout after ${node.timeout}`);
    if (node.message) notes.push(node.message);
    const detail = detailOf(node);
    const index = add({
      kind: node.kind,
      id: node.id.value,
      ...(detail ? { detail } : {}),
      notes,
      start: false,
      ...(node.state ? { state: node.state } : {}),
      span: { start: node.id.start, end: node.id.end },
    });
    // Two nodes with one id: references go to the first, as the check reports.
    if (!byId.has(node.id.value)) byId.set(node.id.value, index);
  }
  const missing = new Map<string, number>();
  const target = (name: string, span: { start: number; end: number }) => {
    const known = byId.get(name);
    if (known !== undefined) return known;
    let index = missing.get(name);
    if (index === undefined) {
      index = add({ kind: 'missing', id: name, notes: [`No node "${name}" in this process`], start: false, span });
      missing.set(name, index);
    }
    return index;
  };
  const graph: Graph = { nodes, edges: [] };
  const start = definition.references.find((r) => r.role === 'start' && r.value);
  if (start) {
    graph.startIndex = target(start.value, start);
    nodes[graph.startIndex]!.start = true;
    Object.assign(nodes[graph.startIndex]!, boxSize(nodes[graph.startIndex]!));
  }
  for (const reference of definition.references) {
    if (reference.from === undefined || !reference.value) continue;
    const from = byId.get(reference.from);
    if (from === undefined) continue;
    const role = reference.role as FlowEdgeKind;
    const label = role === 'transition' || role === 'choice' ? reference.label : role === 'timeout' ? `timeout${nodeTimeout(definition, reference.from)}` : undefined;
    graph.edges.push({ from, to: target(reference.value, reference), kind: role, ...(label ? { label } : {}) });
  }
  const onError = definition.references.find((r) => r.role === 'onError' && r.value);
  if (onError) {
    graph.errorIndex = add({ kind: 'error', id: 'a node fails', notes: [`The process goes to "${onError.value}" when a node throws`], start: false, span: onError });
    graph.edges.push({ from: graph.errorIndex, to: target(onError.value, onError), kind: 'error' });
  }
  return graph;
}

function nodeTimeout(definition: ProcessDefinition, id: string): string {
  const delay = definition.nodes.find((n) => n.id.value === id)?.timeout;
  return delay ? ` ${delay}` : '';
}

/** Lays the definition out. Whatever the file has is drawn: no start node, unknown names, cycles. */
export function layoutProcess(definition: ProcessDefinition): FlowLayout {
  const graph = graphOf(definition);
  const { nodes } = graph;
  const n = nodes.length;
  const out: number[][] = nodes.map(() => []);
  graph.edges.forEach((e, i) => out[e.from]!.push(i));

  // What the start node and the onError entry lead to; with no start node everything counts.
  const roots = [graph.startIndex, graph.errorIndex].filter((i): i is number => i !== undefined);
  if (graph.startIndex !== undefined) {
    for (const node of nodes) node.reached = false;
    const pending = [...roots];
    for (let i = pending.pop(); i !== undefined; i = pending.pop()) {
      if (nodes[i]!.reached) continue;
      nodes[i]!.reached = true;
      for (const e of out[i]!) pending.push(graph.edges[e]!.to);
    }
  }

  // Cycles broken by a depth-first walk in document order: an edge back to a node on the walk's
  // stack is drawn against the flow.
  const back = new Set<number>();
  const state = new Array<0 | 1 | 2>(n).fill(0);
  const walk = (start: number) => {
    const stack: { node: number; next: number }[] = [{ node: start, next: 0 }];
    state[start] = 1;
    while (stack.length) {
      const top = stack.at(-1)!;
      const edges = out[top.node]!;
      if (top.next >= edges.length) {
        state[top.node] = 2;
        stack.pop();
        continue;
      }
      const e = edges[top.next++]!;
      const to = graph.edges[e]!.to;
      if (state[to] === 1) back.add(e);
      else if (state[to] === 0) {
        state[to] = 1;
        stack.push({ node: to, next: 0 });
      }
    }
  };
  const indegree = new Array<number>(n).fill(0);
  for (const e of graph.edges) if (e.from !== e.to) indegree[e.to]!++;
  for (const r of roots) if (state[r] === 0) walk(r);
  for (let i = 0; i < n; i++) if (state[i] === 0 && indegree[i] === 0 && nodes[i]!.reached) walk(i);
  for (let i = 0; i < n; i++) if (state[i] === 0 && nodes[i]!.reached) walk(i);
  for (let i = 0; i < n; i++) if (state[i] === 0 && indegree[i] === 0) walk(i);
  for (let i = 0; i < n; i++) if (state[i] === 0) walk(i);

  // Layers by the longest path, the reached part and the rest apart. The onError entry stands
  // just above its node, and an end only it leads to goes to the bottom of the reached part.
  const layer = new Array<number>(n).fill(0);
  const dag = graph.edges
    .map((e, i) => ({ i, from: back.has(i) ? e.to : e.from, to: back.has(i) ? e.from : e.to }))
    .filter((e) => e.from !== e.to && nodes[e.from]!.reached === nodes[e.to]!.reached && graph.edges[e.i]!.kind !== 'error');
  longestPath(n, dag, layer);
  const mainLayers = (part: boolean) => nodes.filter((x) => x.reached === part).map((x) => layer[x.index]!);
  let mainMax = Math.max(0, ...mainLayers(true));
  if (graph.errorIndex !== undefined) {
    const errorEdge = graph.edges.find((e) => e.kind === 'error')!;
    const t = errorEdge.to;
    const others = dag.some((e) => e.to === t);
    const leads = dag.some((e) => e.from === t);
    if (!others && !leads && t !== graph.startIndex) layer[t] = Math.max(1, mainMax);
    else if (!others && t !== graph.startIndex) {
      // A node only the onError entry leads to, which leads on: under the entry, at the top.
      shiftFrom(layer, t, dag, 1);
    }
    if (layer[t]! < 1) {
      for (const x of nodes) if (x.reached && x.index !== graph.errorIndex) layer[x.index]!++;
    }
    layer[graph.errorIndex] = layer[t]! - 1;
    mainMax = Math.max(0, ...mainLayers(true));
  }
  const unreachedBase = mainMax + 1;
  const hasUnreached = nodes.some((x) => !x.reached);
  for (const x of nodes) if (!x.reached) layer[x.index] = layer[x.index]! + unreachedBase;
  const layerCount = hasUnreached ? Math.max(...nodes.map((x) => layer[x.index]!)) + 1 : mainMax + 1;

  // The layered graph: each edge as segments between adjacent layers, through waypoints.
  interface Item {
    node?: number;
    edge?: number;
    layer: number;
    width: number;
    x: number;
  }
  const items: Item[] = nodes.map((x) => ({ node: x.index, layer: layer[x.index]!, width: x.width, x: 0 }));
  const chains: number[][] = graph.edges.map(() => []);
  const up: number[][] = items.map(() => []);
  const down: number[][] = items.map(() => []);
  const link = (a: number, b: number) => {
    // a is in the layer above b.
    down[a]!.push(b);
    up[b]!.push(a);
  };
  graph.edges.forEach((e, i) => {
    if (e.from === e.to) return;
    const from = layer[e.from]!;
    const to = layer[e.to]!;
    const step = to > from ? 1 : -1;
    let previous = e.from;
    const chain = [e.from];
    for (let l = from + step; l !== to; l += step) {
      const item = items.length;
      items.push({ edge: i, layer: l, width: DUMMY_WIDTH, x: 0 });
      up.push([]);
      down.push([]);
      if (step > 0) link(previous, item);
      else link(item, previous);
      chain.push(item);
      previous = item;
    }
    if (from === to) return; // only between parts that can't share a layer; not expected
    if (step > 0) link(previous, e.to);
    else link(e.to, previous);
    chain.push(e.to);
    chains[i] = chain;
  });

  // Each layer's order: first as a depth-first walk down the layered graph meets them, then
  // barycenter sweeps, keeping the order with the fewest crossings.
  const rows: number[][] = Array.from({ length: layerCount }, () => []);
  const seen = new Array<boolean>(items.length).fill(false);
  const visit = (start: number) => {
    const stack = [start];
    while (stack.length) {
      const i = stack.pop()!;
      if (seen[i]) continue;
      seen[i] = true;
      rows[items[i]!.layer]!.push(i);
      for (let k = down[i]!.length - 1; k >= 0; k--) stack.push(down[i]![k]!);
    }
  };
  for (const r of roots) visit(r);
  for (let l = 0; l < layerCount; l++) {
    for (let i = 0; i < items.length; i++) if (items[i]!.layer === l && !seen[i] && up[i]!.every((u) => seen[u])) visit(i);
    for (let i = 0; i < items.length; i++) if (items[i]!.layer === l && !seen[i]) visit(i);
  }
  const position = new Array<number>(items.length).fill(0);
  const index = () => rows.forEach((row) => row.forEach((item, p) => (position[item] = p)));
  index();
  let best = rows.map((r) => [...r]);
  let bestCrossings = crossings(rows, down, position);
  for (let sweep = 0; sweep < SWEEPS && bestCrossings > 0; sweep++) {
    const downward = sweep % 2 === 0;
    for (let k = 1; k < layerCount; k++) {
      const l = downward ? k : layerCount - 1 - k;
      const neighbours = downward ? up : down;
      const row = rows[l]!;
      const key = new Map<number, number>();
      for (const item of row) {
        const others = neighbours[item]!;
        key.set(item, others.length ? others.reduce((s, o) => s + position[o]!, 0) / others.length : position[item]!);
      }
      row.sort((a, b) => key.get(a)! - key.get(b)! || position[a]! - position[b]!);
      row.forEach((item, p) => (position[item] = p));
    }
    const count = crossings(rows, down, position);
    if (count < bestCrossings) {
      bestCrossings = count;
      best = rows.map((r) => [...r]);
    }
  }
  best.forEach((row, l) => (rows[l] = row));
  index();

  // x: each row as close to its neighbours as the order and the gaps allow, alternating down and up.
  // Ends that only close a branch (most failure ends) give way: the main path stays straight and
  // they go to its side. Waypoints of long edges pull harder, to keep those edges straight.
  const weight = (item: number) => {
    const node = items[item]!.node;
    if (node === undefined) return 2;
    return down[item]!.length === 0 && up[item]!.length <= 1 ? 0.03 : 1;
  };
  for (const row of rows) placeRow(row, items, row.map(() => 0), weight);
  const neighbourMean = (item: number, sides: number[][][]) => {
    let sum = 0;
    let total = 0;
    for (const side of sides) {
      for (const o of side[item]!) {
        const w = weight(o);
        sum += items[o]!.x * w;
        total += w;
      }
    }
    return total ? sum / total : items[item]!.x;
  };
  for (let pass = 0; pass < 8; pass++) {
    const downward = pass % 2 === 0;
    for (let k = 0; k < layerCount; k++) {
      const l = downward ? k : layerCount - 1 - k;
      const row = rows[l]!;
      placeRow(row, items, row.map((item) => neighbourMean(item, [downward ? up : down])), weight);
    }
  }
  for (let l = 0; l < layerCount; l++) placeRow(rows[l]!, items, rows[l]!.map((item) => neighbourMean(item, [up, down])), weight);

  // y: rows one under another; the start node gets room for its mark above it.
  const rowHeight = rows.map((row) => Math.max(0, ...row.map((i) => (items[i]!.node !== undefined ? nodes[items[i]!.node!]!.height : 0))));
  const rowTop: number[] = [];
  let y = MARGIN + (graph.startIndex !== undefined && layer[graph.startIndex] === 0 ? START_MARK : 0);
  let unreachedCaption: number | undefined;
  for (let l = 0; l < layerCount; l++) {
    if (hasUnreached && l === unreachedBase) {
      y += SECTION_GAP - ROW_GAP / 2;
      unreachedCaption = y;
      y += SECTION_GAP / 2;
    }
    rowTop.push(y);
    y += Math.max(rowHeight[l]!, 16) + ROW_GAP;
  }
  const height = y - ROW_GAP + MARGIN;
  const left = Math.min(...items.map((i) => i.x - i.width / 2));
  const shift = MARGIN - left;
  for (const item of items) item.x += shift;
  const width = Math.max(...items.map((i) => i.x + i.width / 2)) + MARGIN;
  for (const item of items) {
    if (item.node === undefined) continue;
    const node = nodes[item.node]!;
    node.x = item.x;
    node.y = rowTop[item.layer]! + rowHeight[item.layer]! / 2;
  }

  // Ports: the ends on each side of a box spread out, in the order of where they go.
  interface End {
    edge: number;
    node: number;
    side: 'top' | 'bottom';
    towards: number;
    first: boolean;
    /** Against the flow: kept to the outer right of both boxes, so a loop doesn't run alongside the edge it returns over. */
    back: boolean;
  }
  const ends: End[] = [];
  const chainPoint = (item: number) => items[item]!.x;
  graph.edges.forEach((e, i) => {
    const chain = chains[i]!;
    if (chain.length < 2) return;
    const downward = layer[e.to]! > layer[e.from]!;
    const against = !downward;
    ends.push({ edge: i, node: e.from, side: downward ? 'bottom' : 'top', towards: chainPoint(chain[1]!), first: true, back: against });
    ends.push({ edge: i, node: e.to, side: downward ? 'top' : 'bottom', towards: chainPoint(chain.at(-2)!), first: false, back: against });
  });
  const portX = new Map<string, number>();
  const groups = new Map<string, End[]>();
  for (const end of ends) {
    const key = `${end.node}:${end.side}`;
    groups.set(key, [...(groups.get(key) ?? []), end]);
  }
  for (const [key, group] of groups) {
    const node = nodes[Number(key.split(':')[0])]!;
    const marked = node.start && key.endsWith(':top') && layer[node.index] === 0;
    const list: { towards: number; edge?: number; first?: boolean }[] = group.filter((end) => !end.back);
    // The start mark comes in at the top, in the middle.
    if (marked) list.push({ towards: node.x });
    list.sort((a, b) => a.towards - b.towards || (a.edge ?? -1) - (b.edge ?? -1) || Number(a.first) - Number(b.first));
    const loops = group.filter((end) => end.back).sort((a, b) => b.towards - a.towards || a.edge - b.edge);
    // Forward ends in the middle part of the side, loops at its right end.
    const room = node.width * (loops.length ? 0.55 : 0.8);
    const spacing = Math.min(16, room / Math.max(1, list.length));
    const middle = loops.length ? node.x - node.width * 0.1 : node.x;
    list.forEach((end, k) => {
      if (end.edge !== undefined) portX.set(`${end.edge}:${end.first ? 'from' : 'to'}`, middle + (k - (list.length - 1) / 2) * spacing);
    });
    loops.forEach((end, k) => portX.set(`${end.edge}:${end.first ? 'from' : 'to'}`, node.x + node.width / 2 - 10 - k * 10));
  }

  const rowBounds = (l: number) => ({ top: rowTop[l]!, bottom: rowTop[l]! + rowHeight[l]! });
  const edges: FlowEdge[] = graph.edges.map((e, i) => {
    const source = nodes[e.from]!;
    const target = nodes[e.to]!;
    const isBack = back.has(i) || layer[e.to]! < layer[e.from]!;
    const edge: FlowEdge = { ...e, back: isBack, points: [] };
    if (e.from === e.to) {
      const x = source.x + source.width / 2;
      edge.points = [
        { x, y: source.y - 8 },
        { x: x + 26, y: source.y - 8 },
        { x: x + 26, y: source.y + 8 },
        { x, y: source.y + 8 },
      ];
      return edge;
    }
    const chain = chains[i]!;
    const downward = layer[e.to]! > layer[e.from]!;
    const sourceY = downward ? source.y + source.height / 2 : source.y - source.height / 2;
    const targetY = downward ? target.y - target.height / 2 : target.y + target.height / 2;
    const points: Point[] = [{ x: portX.get(`${i}:from`) ?? source.x, y: sourceY }];
    for (const item of chain.slice(1, -1)) {
      const bounds = rowBounds(items[item]!.layer);
      const x = items[item]!.x;
      // Straight through the row, so the bends stay in the gaps between rows.
      points.push(downward ? { x, y: bounds.top } : { x, y: bounds.bottom }, downward ? { x, y: bounds.bottom } : { x, y: bounds.top });
    }
    points.push({ x: portX.get(`${i}:to`) ?? target.x, y: targetY });
    edge.points = points;
    return edge;
  });

  placeLabels(nodes, edges);
  // Room for what sticks out: labels beside an edge, loops on a box's right.
  const right = Math.max(width, ...edges.flatMap((e) => [...e.points.map((p) => p.x + 8), ...(e.labelBox ? [e.labelBox.x + e.labelBox.width / 2 + 8] : [])]));
  return { nodes, edges, width: Math.ceil(right), height: Math.ceil(height), layers: layerCount, ...(unreachedCaption !== undefined ? { unreachedCaption } : {}) };
}

/** Layers by the longest path from the nodes nothing leads to; `dag` must have no cycle. */
function longestPath(n: number, dag: { from: number; to: number }[], layer: number[]): void {
  const incoming = new Array<number>(n).fill(0);
  const next: number[][] = Array.from({ length: n }, () => []);
  for (const e of dag) {
    incoming[e.to]!++;
    next[e.from]!.push(e.to);
  }
  const queue: number[] = [];
  for (let i = 0; i < n; i++) if (incoming[i] === 0) queue.push(i);
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    for (const t of next[i]!) {
      layer[t] = Math.max(layer[t]!, layer[i]! + 1);
      if (--incoming[t]! === 0) queue.push(t);
    }
  }
}

/** Moves a node, and what it leads to below it, so that it is at least at `at`. */
function shiftFrom(layer: number[], start: number, dag: { from: number; to: number }[], at: number): void {
  const delta = at - layer[start]!;
  if (delta <= 0) return;
  layer[start] = at;
  // Successors keep their distance where it was smaller.
  const pending = [start];
  for (let i = pending.pop(); i !== undefined; i = pending.pop()) {
    for (const e of dag) {
      if (e.from === i && layer[e.to]! <= layer[i]!) {
        layer[e.to] = layer[i]! + 1;
        pending.push(e.to);
      }
    }
  }
}

/** Crossings between adjacent rows, counted pair by pair. */
function crossings(rows: number[][], down: number[][], position: number[]): number {
  let count = 0;
  for (let l = 0; l + 1 < rows.length; l++) {
    const segments: [number, number][] = [];
    for (const a of rows[l]!) for (const b of down[a]!) segments.push([position[a]!, position[b]!]);
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const [a1, b1] = segments[i]!;
        const [a2, b2] = segments[j]!;
        if ((a1 - a2) * (b1 - b2) < 0) count++;
      }
    }
  }
  return count;
}

/**
 * Centres for a row in its order, as close to the desired ones as the gaps allow: weighted least
 * squares under the order (pool adjacent violators over the desired centres less the gaps).
 */
function placeRow(row: number[], items: { width: number; x: number; node?: number }[], desired: number[], weight: (item: number) => number): void {
  if (!row.length) return;
  const offset: number[] = [0];
  for (let k = 1; k < row.length; k++) {
    const a = items[row[k - 1]!]!;
    const b = items[row[k]!]!;
    const gap = a.node === undefined && b.node === undefined ? DUMMY_GAP : NODE_GAP;
    offset.push(offset[k - 1]! + (a.width + b.width) / 2 + gap);
  }
  const blocks: { sum: number; weight: number; count: number }[] = [];
  for (let k = 0; k < row.length; k++) {
    const w = weight(row[k]!);
    blocks.push({ sum: (desired[k]! - offset[k]!) * w, weight: w, count: 1 });
    while (blocks.length > 1 && blocks.at(-2)!.sum / blocks.at(-2)!.weight > blocks.at(-1)!.sum / blocks.at(-1)!.weight) {
      const last = blocks.pop()!;
      blocks.at(-1)!.sum += last.sum;
      blocks.at(-1)!.weight += last.weight;
      blocks.at(-1)!.count += last.count;
    }
  }
  let k = 0;
  for (const block of blocks) {
    const value = block.sum / block.weight;
    for (let c = 0; c < block.count; c++, k++) items[row[k]!]!.x = value + offset[k]!;
  }
}

/** A point along the drawn path (its curves flattened), `t` from 0 to 1 of its length. */
export function flatten(points: Point[], steps = 8): Point[] {
  const flat: Point[] = points.length ? [points[0]!] : [];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    if (p.x === q.x) {
      flat.push(q);
      continue;
    }
    const my = (p.y + q.y) / 2;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      // The cubic the picture draws: vertical tangents at both ends.
      flat.push({ x: u * u * u * p.x + 3 * u * u * t * p.x + 3 * u * t * t * q.x + t * t * t * q.x, y: u * u * u * p.y + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * q.y });
    }
  }
  return flat;
}

function pointAlong(flat: Point[], t: number): Point {
  const lengths = [0];
  for (let i = 1; i < flat.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(flat[i]!.x - flat[i - 1]!.x, flat[i]!.y - flat[i - 1]!.y));
  const goal = lengths.at(-1)! * t;
  for (let i = 1; i < flat.length; i++) {
    if (lengths[i]! >= goal) {
      const span = lengths[i]! - lengths[i - 1]! || 1;
      const f = (goal - lengths[i - 1]!) / span;
      return { x: flat[i - 1]!.x + (flat[i]!.x - flat[i - 1]!.x) * f, y: flat[i - 1]!.y + (flat[i]!.y - flat[i - 1]!.y) * f };
    }
  }
  return flat.at(-1)!;
}

export function overlaps(a: Box, b: Box, margin = 0): boolean {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width + 2 * margin && Math.abs(a.y - b.y) * 2 < a.height + b.height + 2 * margin;
}

/** Transition names on their edges, near where they leave, where they cover no box and no other label. */
function placeLabels(nodes: FlowNode[], edges: FlowEdge[]): void {
  const taken: Box[] = nodes.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height }));
  const candidates = [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85, 0.08, 0.92];
  for (const edge of edges) {
    if (!edge.label) continue;
    const text = shorten(edge.label, 24);
    const size = { width: Math.ceil(text.length * LABEL_CHAR + 8), height: 16 };
    const flat = flatten(edge.points);
    // On the first stretch between rows, where it's still clear which node it leaves.
    const firstGap = edge.points.length > 2 ? flatten(edge.points.slice(0, 2)) : flat;
    const options: Point[] = [];
    for (const t of candidates) options.push(pointAlong(firstGap, t));
    for (const t of candidates) options.push(pointAlong(flat, t));
    let chosen: Box | undefined;
    for (const dx of [0, size.width / 2 + 6, -(size.width / 2 + 6)]) {
      for (const p of options) {
        const box = { x: p.x + dx, y: p.y, ...size };
        if (box.x - box.width / 2 >= 4 && !taken.some((t) => overlaps(box, t, 2))) {
          chosen = box;
          break;
        }
      }
      if (chosen) break;
    }
    chosen ??= { x: options[0]!.x, y: options[0]!.y, ...size };
    edge.labelBox = chosen;
    taken.push(chosen);
  }
}
