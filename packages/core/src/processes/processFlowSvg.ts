// The picture of a laid-out process as SVG. Every text from the file is escaped: a process file
// is untrusted input, and an id like `"><script>` comes out as text. Colours come from classes,
// which PROCESS_FLOW_STYLE maps to VS Code's theme variables (with light fallbacks, for a picture
// outside VS Code); nothing is loaded from anywhere.
import { xmlSyntaxError } from '../xml';
import { kindLabel, layoutProcess, MAX_TEXT, shorten, type FlowEdge, type FlowLayout, type FlowNode, type Point } from './processFlow';
import { parseProcessXml } from './processXml';

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text for XML and HTML, in content and in quoted attributes. */
export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

const r = (v: number) => Math.round(v * 10) / 10;

/** The path of an edge: straight where a stretch is vertical, else a curve with vertical ends. */
export function edgePath(points: Point[]): string {
  if (!points.length) return '';
  let d = `M${r(points[0]!.x)},${r(points[0]!.y)}`;
  if (points.length === 4 && points[0]!.y === points[1]!.y && points[0]!.x === points[3]!.x && points[1]!.x === points[2]!.x) {
    // A loop on one node: out to the right and back.
    const [a, b, c, e] = points as [Point, Point, Point, Point];
    return `${d} C${r(b.x)},${r(a.y - 14)} ${r(c.x)},${r(e.y + 14)} ${r(e.x)},${r(e.y)}`;
  }
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1]!;
    const q = points[i]!;
    if (p.x === q.x) d += ` L${r(q.x)},${r(q.y)}`;
    else {
      const my = (p.y + q.y) / 2;
      d += ` C${r(p.x)},${r(my)} ${r(q.x)},${r(my)} ${r(q.x)},${r(q.y)}`;
    }
  }
  return d;
}

function shape(node: FlowNode): string {
  const x = node.x - node.width / 2;
  const y = node.y - node.height / 2;
  const w = node.width;
  const h = node.height;
  const rect = (rx: number) => `<rect class="pf-box" x="${r(x)}" y="${r(y)}" width="${r(w)}" height="${r(h)}" rx="${rx}"/>`;
  switch (node.kind) {
    case 'end':
    case 'error':
      return rect(h / 2);
    case 'wait': {
      // Cut corners: a wait.
      const c = 9;
      const points = [
        [x + c, y],
        [x + w - c, y],
        [x + w, y + c],
        [x + w, y + h - c],
        [x + w - c, y + h],
        [x + c, y + h],
        [x, y + h - c],
        [x, y + c],
      ];
      return `<polygon class="pf-box" points="${points.map(([a, b]) => `${r(a!)},${r(b!)}`).join(' ')}"/>`;
    }
    case 'split':
    case 'join': {
      // A bar where the flow parts (split, below) or meets (join, above).
      const barY = node.kind === 'split' ? y + h - 5 : y;
      return `${rect(2)}<rect class="pf-bar" x="${r(x)}" y="${r(barY)}" width="${r(w)}" height="5"/>`;
    }
    case 'notify':
      return rect(0);
    default:
      return rect(5);
  }
}

function nodeMarkup(node: FlowNode): string {
  const classes = ['pf-node', `pf-${node.kind}`];
  if (node.start) classes.push('pf-start');
  if (!node.reached) classes.push('pf-unreached');
  if (node.kind === 'end' && node.state) classes.push(`pf-state-${node.state.toLowerCase().replace(/[^a-z]/g, '')}`);
  const top = node.y - node.height / 2;
  const tooltip = [`${kindLabel(node).toLowerCase()} ${node.id}`, ...(node.detail ? [node.detail] : []), ...node.notes, ...(node.reached ? [] : ['Nothing leads here from the start node'])].join('\n');
  const label = `${kindLabel(node).toLowerCase()} ${node.id}${node.detail ? `, ${node.detail}` : ''}`;
  let markup = `<g class="${classes.join(' ')}" data-node="${node.index}" tabindex="0" role="button" aria-label="${escapeXml(label)}">`;
  markup += `<title>${escapeXml(tooltip)}</title>`;
  markup += shape(node);
  markup += `<text class="pf-kind" x="${r(node.x)}" y="${r(top + 15)}">${escapeXml(kindLabel(node))}</text>`;
  markup += `<text class="pf-id" x="${r(node.x)}" y="${r(top + 32)}">${escapeXml(shorten(node.id, MAX_TEXT))}</text>`;
  if (node.detail) markup += `<text class="pf-detail" x="${r(node.x)}" y="${r(top + 48)}">${escapeXml(shorten(node.detail, MAX_TEXT))}</text>`;
  return `${markup}</g>`;
}

function edgeMarkup(edge: FlowEdge, layout: FlowLayout): string {
  if (!edge.points.length) return '';
  const classes = ['pf-edge', `pf-edge-${edge.kind}`];
  if (edge.kind === 'error') classes.push('pf-dashed');
  if (edge.back) classes.push('pf-back');
  if (!layout.nodes[edge.from]!.reached) classes.push('pf-unreached');
  const marker = edge.kind === 'error' ? 'pf-arrow-error' : 'pf-arrow';
  let markup = `<path class="${classes.join(' ')}" d="${edgePath(edge.points)}" marker-end="url(#${marker})"/>`;
  if (edge.label && edge.labelBox) {
    const b = edge.labelBox;
    markup += `<g class="pf-label${layout.nodes[edge.from]!.reached ? '' : ' pf-unreached'}"><rect x="${r(b.x - b.width / 2)}" y="${r(b.y - b.height / 2)}" width="${r(b.width)}" height="${r(b.height)}" rx="3"/>`;
    markup += `<text x="${r(b.x)}" y="${r(b.y + 4)}">${escapeXml(shorten(edge.label, 24))}</text></g>`;
  }
  return markup;
}

export interface SvgOptions {
  /** A picture of its own (a file): the stylesheet inside it, on the editor's background. */
  standalone?: boolean;
}

/** The SVG of a layout. In the view, PROCESS_FLOW_STYLE comes from the page. */
export function renderProcessSvg(layout: FlowLayout, options: SvgOptions = {}): string {
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="pf" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">`,
  );
  if (options.standalone) parts.push(`<style>${PROCESS_FLOW_STYLE}</style><rect class="pf-background" width="100%" height="100%"/>`);
  parts.push(
    '<defs>',
    '<marker id="pf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="pf-arrowhead" d="M0,0 L10,5 L0,10 z"/></marker>',
    '<marker id="pf-arrow-error" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="pf-arrowhead pf-arrowhead-error" d="M0,0 L10,5 L0,10 z"/></marker>',
    '</defs>',
  );
  if (layout.unreachedCaption !== undefined) {
    parts.push(`<line class="pf-section" x1="${16}" y1="${r(layout.unreachedCaption - 14)}" x2="${layout.width - 16}" y2="${r(layout.unreachedCaption - 14)}"/>`);
    parts.push(`<text class="pf-caption" x="16" y="${r(layout.unreachedCaption + 2)}">Nothing leads here from the start node</text>`);
  }
  const start = layout.nodes.find((n) => n.start);
  const startOnTop = start && Math.min(...layout.nodes.map((n) => n.y - n.height / 2)) === start.y - start.height / 2 && start.y - start.height / 2 >= 30;
  if (start && startOnTop) {
    const top = start.y - start.height / 2;
    parts.push(`<circle class="pf-start-mark" cx="${r(start.x)}" cy="${r(top - 24)}" r="7"/>`);
    parts.push(`<path class="pf-edge" d="M${r(start.x)},${r(top - 17)} L${r(start.x)},${r(top)}" marker-end="url(#pf-arrow)"/>`);
  }
  parts.push('<g class="pf-edges">');
  for (const edge of layout.edges) parts.push(edgeMarkup(edge, layout));
  parts.push('</g><g class="pf-nodes">');
  for (const node of layout.nodes) parts.push(nodeMarkup(node));
  parts.push('</g></svg>');
  return parts.join('');
}

/**
 * The picture's colours, from VS Code's theme variables so it reads in light, dark and high
 * contrast themes; the fallbacks are a light theme's, for a picture outside VS Code.
 */
export const PROCESS_FLOW_STYLE = `
.pf { font-family: var(--vscode-font-family, -apple-system, "Segoe UI", sans-serif); font-size: 12px; }
.pf-background { fill: var(--vscode-editor-background, #ffffff); }
.pf text { text-anchor: middle; fill: var(--vscode-editor-foreground, #1f1f1f); }
.pf .pf-kind { font-size: 9px; letter-spacing: 0.06em; fill: var(--vscode-descriptionForeground, #6f6f6f); }
.pf .pf-id { font-weight: 600; }
.pf .pf-detail { font-size: 11px; fill: var(--vscode-descriptionForeground, #6f6f6f); }
.pf-box { fill: var(--vscode-editorWidget-background, #f3f3f3); stroke: var(--vscode-contrastBorder, var(--vscode-editorWidget-border, #a0a0a0)); stroke-width: 1.2; }
.pf-bar { fill: var(--vscode-editor-foreground, #1f1f1f); }
.pf-start .pf-box { stroke: var(--vscode-focusBorder, #005fb8); stroke-width: 2.4; }
.pf-start-mark { fill: var(--vscode-editor-foreground, #1f1f1f); }
.pf-state-succeeded .pf-box { stroke: var(--vscode-testing-iconPassed, #388a34); stroke-width: 2; }
.pf-state-failed .pf-box, .pf-state-error .pf-box { stroke: var(--vscode-testing-iconFailed, #c72e0f); stroke-width: 2; }
.pf-missing .pf-box { stroke: var(--vscode-errorForeground, #c72e0f); stroke-dasharray: 4 3; fill: none; }
.pf-error .pf-box { stroke: var(--vscode-errorForeground, #c72e0f); stroke-dasharray: 4 3; }
.pf-unreached { opacity: 0.45; }
.pf-edge { fill: none; stroke: var(--vscode-descriptionForeground, #6f6f6f); stroke-width: 1.3; }
.pf-dashed { stroke: var(--vscode-errorForeground, #c72e0f); stroke-dasharray: 5 4; }
.pf-arrowhead { fill: var(--vscode-descriptionForeground, #6f6f6f); }
.pf-arrowhead-error { fill: var(--vscode-errorForeground, #c72e0f); }
.pf-label rect { fill: var(--vscode-editor-background, #ffffff); stroke: var(--vscode-contrastBorder, none); }
.pf-label text { font-size: 10.5px; fill: var(--vscode-editor-foreground, #1f1f1f); }
.pf-section { stroke: var(--vscode-editorWidget-border, #c8c8c8); stroke-dasharray: 2 3; }
.pf .pf-caption { text-anchor: start; font-size: 11px; fill: var(--vscode-descriptionForeground, #6f6f6f); paint-order: stroke; stroke: var(--vscode-editor-background, #ffffff); stroke-width: 5px; stroke-linejoin: round; }
.pf-node { cursor: pointer; outline: none; }
.pf-node:hover .pf-box, .pf-node:focus .pf-box, .pf-node.pf-selected .pf-box { stroke: var(--vscode-focusBorder, #005fb8); stroke-width: 2.4; }
`;

export type ProcessPicture =
  | { state: 'flow'; svg: string; layout: FlowLayout; name?: string }
  | { state: 'broken'; message: string; offset: number }
  | { state: 'none'; message: string };

/** The picture of a process file's text: none while the XML doesn't parse, or when it's no process. */
export function processPicture(text: string, options: SvgOptions = {}): ProcessPicture {
  const error = xmlSyntaxError(text);
  if (error) return { state: 'broken', ...error };
  const definition = parseProcessXml(text);
  if (!definition) return { state: 'none', message: "The root element isn't <process>: this is no business process definition." };
  const layout = layoutProcess(definition);
  return { state: 'flow', svg: renderProcessSvg(layout, options), layout, ...(definition.name?.value ? { name: definition.name.value } : {}) };
}
