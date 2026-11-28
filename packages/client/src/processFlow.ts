// Show Process Flow: a picture of a business process file's nodes and transitions in a webview
// beside its editor, one per file. The language server lays it out from the text as edited; the
// view follows edits (debounced), keeps its last picture while the XML doesn't parse, and a
// click on a box selects the node's id in the file.
//
// The webview is locked down: a Content-Security-Policy of `default-src 'none'` with the one
// style sheet and the one script allowed by nonce, no local resources, nothing from the network.
// Scripts are on only for clicks, zoom and pan. The SVG comes from the server with every text of
// the file escaped (a process file is untrusted input); the page script only inserts it, and
// messages from the page are checked before they're acted on.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { PROCESS_FLOW_STYLE } from '@vscode-hybris/core';
import { PROCESS_FLOW_REQUEST, type ProcessFlowAnswer, type ProcessFlowNode } from '@vscode-hybris/server/protocol';
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';

export const PROCESS_FLOW_VIEW = 'hybris.processFlow';
const DEBOUNCE_MS = 300;

/** What a view shows, for tests. */
export interface ProcessFlowState {
  title: string;
  viewColumn: vscode.ViewColumn | undefined;
  /** The answer the picture comes from: the last one that had a picture. */
  shown?: ProcessFlowAnswer & { state: 'flow' };
  /** The note over the picture: why it's out of date, or why there is none. */
  note: string;
  /** How many answers came, for waiting on the next one. */
  updates: number;
  /** The HTML of the page. */
  html: string;
}

/** Messages the page sends. */
type PageMessage = { type: 'ready' } | { type: 'reveal'; node: number };

class FlowView {
  shown: (ProcessFlowAnswer & { state: 'flow' }) | undefined;
  note = '';
  updates = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly waiters: (() => void)[] = [];
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    readonly uri: vscode.Uri,
    readonly panel: vscode.WebviewPanel,
    private readonly sourceColumn: vscode.ViewColumn | undefined,
    private readonly ask: (uri: vscode.Uri) => Promise<ProcessFlowAnswer>,
  ) {
    panel.webview.html = pageHtml(randomBytes(18).toString('base64'));
    this.disposables.push(panel.webview.onDidReceiveMessage((message: unknown) => void this.receive(message)));
    // A file that isn't open changes on disk: read again. An open one follows its edits.
    if (uri.scheme === 'file') {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(uri.fsPath)), path.basename(uri.fsPath)));
      const onDisk = () => {
        if (!vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri.toString())) this.schedule(0);
      };
      this.disposables.push(watcher, watcher.onDidChange(onDisk), watcher.onDidCreate(onDisk));
    }
  }

  /** Asks for the picture again after a pause; edits in the meantime push it back. */
  schedule(delay = DEBOUNCE_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(), delay);
  }

  async update(): Promise<void> {
    clearTimeout(this.timer);
    let answer: ProcessFlowAnswer;
    try {
      answer = await this.ask(this.uri);
    } catch (error) {
      answer = { state: 'none', message: `The language server didn't answer: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (answer.state === 'flow') {
      this.shown = answer;
      this.note = '';
      this.panel.title = `Flow: ${answer.name ?? path.basename(this.uri.fsPath)}`;
    } else if (answer.state === 'broken') {
      this.note = `The XML doesn't parse (line ${answer.line + 1}: ${answer.message}).${this.shown ? ' This is the last picture of it that did.' : ''}`;
    } else {
      this.note = answer.message;
      if (!this.shown) this.panel.title = `Flow: ${path.basename(this.uri.fsPath)}`;
    }
    this.updates++;
    this.post();
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  /** Resolves on the next answer. */
  next(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private post(): void {
    void this.panel.webview.postMessage(
      this.shown ? { type: 'flow', svg: this.shown.svg, width: this.shown.width, height: this.shown.height, note: this.note } : { type: 'flow', svg: '', width: 0, height: 0, note: this.note },
    );
  }

  /** A message from the page; anything else than what the page sends is ignored. */
  async receive(message: unknown): Promise<vscode.TextEditor | undefined> {
    if (!isPageMessage(message)) return undefined;
    if (message.type === 'ready') {
      // The page was (re)loaded: shown again after being hidden, or new.
      this.post();
      return undefined;
    }
    return this.reveal(message.node);
  }

  /** Selects the node's id in the file, opening it where its editor is (or was). */
  async reveal(index: number): Promise<vscode.TextEditor | undefined> {
    let node = this.shown?.nodes[index];
    if (!node) return undefined;
    const document = await vscode.workspace.openTextDocument(this.uri);
    const toRange = (r: ProcessFlowNode['range']) => new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character);
    if (document.getText(toRange(node.range)) !== node.id) {
      // Edited since the last picture: ask again, and go where the node is now.
      await this.update();
      const fresh = this.shown?.nodes[index];
      if (fresh?.id === node.id) node = fresh;
    }
    const visible = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === this.uri.toString());
    // Where its editor is; else where it was, unless the view took that place (its editor's group
    // closed), and then beside the view rather than over it.
    const column = visible?.viewColumn ?? (this.sourceColumn !== undefined && this.sourceColumn !== this.panel.viewColumn ? this.sourceColumn : vscode.ViewColumn.Beside);
    const range = toRange(node.range);
    const editor = await vscode.window.showTextDocument(document, { viewColumn: column, selection: range, preserveFocus: false });
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    return editor;
  }

  state(): ProcessFlowState {
    return { title: this.panel.title, viewColumn: this.panel.viewColumn, ...(this.shown ? { shown: this.shown } : {}), note: this.note, updates: this.updates, html: this.panel.webview.html };
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}

export function isPageMessage(message: unknown): message is PageMessage {
  if (typeof message !== 'object' || message === null) return false;
  const { type, node } = message as { type?: unknown; node?: unknown };
  return type === 'ready' || (type === 'reveal' && typeof node === 'number' && Number.isInteger(node) && node >= 0);
}

/** The views of process files, one per file. */
export class ProcessFlows implements vscode.Disposable {
  private readonly views = new Map<string, FlowView>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly ask: (uri: vscode.Uri) => Promise<ProcessFlowAnswer>,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length) this.views.get(event.document.uri.toString())?.schedule();
      }),
    );
  }

  /** Opens the view of the file (the active editor's if none is given), or brings its view back. */
  async show(uri?: vscode.Uri): Promise<ProcessFlowState | undefined> {
    const editor = vscode.window.activeTextEditor;
    const target = uri ?? editor?.document.uri;
    if (!target) {
      void vscode.window.showInformationMessage('Open a business process file to show its flow.');
      return undefined;
    }
    const key = target.toString();
    const existing = this.views.get(key);
    if (existing) {
      existing.panel.reveal(existing.panel.viewColumn ?? vscode.ViewColumn.Beside, true);
      await existing.update();
      return existing.state();
    }
    const sourceColumn = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === key)?.viewColumn ?? editor?.viewColumn;
    const panel = vscode.window.createWebviewPanel(
      PROCESS_FLOW_VIEW,
      `Flow: ${path.basename(target.fsPath)}`,
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      // Scripts only for clicks, zoom and pan; no local files, nothing to load.
      { enableScripts: true, localResourceRoots: [], enableCommandUris: false, enableForms: false },
    );
    panel.iconPath = {
      light: vscode.Uri.joinPath(this.context.extensionUri, 'icons', 'process-light.svg'),
      dark: vscode.Uri.joinPath(this.context.extensionUri, 'icons', 'process-dark.svg'),
    };
    const view = new FlowView(target, panel, sourceColumn, this.ask);
    this.views.set(key, view);
    panel.onDidDispose(() => {
      view.dispose();
      this.views.delete(key);
    });
    await view.update();
    return view.state();
  }

  /** For tests: what the view of a file shows. */
  state(uri: vscode.Uri): ProcessFlowState | undefined {
    return this.views.get(uri.toString())?.state();
  }

  /** For tests: a message as the page would send it (clicks can't be made inside a webview from a test). */
  receive(uri: vscode.Uri, message: unknown): Promise<vscode.TextEditor | undefined> {
    return this.views.get(uri.toString())?.receive(message) ?? Promise.resolve(undefined);
  }

  /** For tests: resolves on the view's next answer. */
  next(uri: vscode.Uri): Promise<void> {
    return this.views.get(uri.toString())?.next() ?? Promise.resolve();
  }

  dispose(): void {
    for (const view of this.views.values()) view.panel.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

export function registerProcessFlows(context: vscode.ExtensionContext, languageClient: LanguageClient): ProcessFlows {
  const flows = new ProcessFlows(context, (uri) => languageClient.sendRequest(PROCESS_FLOW_REQUEST, { textDocument: { uri: uri.toString() } }));
  context.subscriptions.push(flows, vscode.commands.registerCommand('hybris.process.showFlow', (uri?: vscode.Uri) => flows.show(uri instanceof vscode.Uri ? uri : undefined)));
  return flows;
}

/** The page: the picture, a toolbar, and the script for zoom, pan and clicks. Nothing else is allowed in. */
export function pageHtml(nonce: string): string {
  const csp = [`default-src 'none'`, `style-src 'nonce-${nonce}'`, `script-src 'nonce-${nonce}'`].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style nonce="${nonce}">${PAGE_STYLE}${PROCESS_FLOW_STYLE}</style>
</head>
<body>
<div id="bar">
<button id="fit" title="Fit the picture into the view">Fit</button>
<button id="actual" title="Actual size">100%</button>
<button id="zoomOut" title="Zoom out">−</button>
<button id="zoomIn" title="Zoom in">+</button>
<span id="note" role="status"></span>
</div>
<div id="view"><div id="canvas"></div></div>
<script nonce="${nonce}">${PAGE_SCRIPT}</script>
</body>
</html>`;
}

const PAGE_STYLE = `
html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
body { background: var(--vscode-editor-background); color: var(--vscode-editor-foreground); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); display: flex; flex-direction: column; }
#bar { display: flex; gap: 4px; align-items: center; padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border, transparent); }
#bar button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid var(--vscode-button-border, transparent); border-radius: 2px; padding: 2px 8px; cursor: pointer; font: inherit; }
#bar button:hover { background: var(--vscode-button-secondaryHoverBackground); }
#bar button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
#note { margin-left: 8px; color: var(--vscode-editorWarning-foreground, var(--vscode-descriptionForeground)); }
#view { flex: 1; overflow: hidden; position: relative; cursor: grab; }
#view.dragging { cursor: grabbing; }
#canvas { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
`;

// Plain JavaScript for the page: it inserts the SVG it's sent (made by the server, with the
// file's texts escaped; scripts inserted that way don't run, and the policy allows no other), and
// sends back only { type: 'ready' } and { type: 'reveal', node: <number> }.
const PAGE_SCRIPT = `
(function () {
  const vscode = acquireVsCodeApi();
  const view = document.getElementById('view');
  const canvas = document.getElementById('canvas');
  const note = document.getElementById('note');
  let scale = 1, tx = 0, ty = 0, width = 0, height = 0, placed = false, selected = -1;
  function apply() { canvas.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')'; }
  function fit(all) {
    const r = view.getBoundingClientRect();
    if (!width || !height) return;
    scale = Math.min(1, (r.width - 24) / width, all ? (r.height - 24) / height : Infinity);
    scale = Math.max(scale, 0.05);
    tx = Math.max(12, (r.width - width * scale) / 2);
    ty = 12;
    apply();
  }
  function zoomAt(factor, x, y) {
    const next = Math.min(4, Math.max(0.05, scale * factor));
    tx = x - (x - tx) * (next / scale);
    ty = y - (y - ty) * (next / scale);
    scale = next;
    apply();
  }
  function centre() { const r = view.getBoundingClientRect(); return [r.width / 2, r.height / 2]; }
  function select(index) {
    selected = index;
    canvas.querySelectorAll('.pf-selected').forEach(function (n) { n.classList.remove('pf-selected'); });
    const node = canvas.querySelector('[data-node="' + index + '"]');
    if (node) node.classList.add('pf-selected');
  }
  function reveal(target) {
    const node = target && target.closest ? target.closest('[data-node]') : null;
    if (!node) return;
    const index = Number(node.getAttribute('data-node'));
    if (!Number.isInteger(index)) return;
    select(index);
    vscode.postMessage({ type: 'reveal', node: index });
  }
  window.addEventListener('message', function (event) {
    const message = event.data;
    if (!message || message.type !== 'flow') return;
    note.textContent = typeof message.note === 'string' ? message.note : '';
    if (typeof message.svg !== 'string' || !message.svg) return;
    canvas.innerHTML = message.svg;
    width = Number(message.width) || 0;
    height = Number(message.height) || 0;
    if (selected >= 0) select(selected);
    // The first picture fits the width; later ones keep the zoom and the place.
    if (!placed) { fit(false); placed = true; }
  });
  document.getElementById('fit').addEventListener('click', function () { fit(true); });
  document.getElementById('actual').addEventListener('click', function () { const c = centre(); zoomAt(1 / scale, c[0], c[1]); });
  document.getElementById('zoomIn').addEventListener('click', function () { const c = centre(); zoomAt(1.25, c[0], c[1]); });
  document.getElementById('zoomOut').addEventListener('click', function () { const c = centre(); zoomAt(0.8, c[0], c[1]); });
  view.addEventListener('wheel', function (event) {
    event.preventDefault();
    const r = view.getBoundingClientRect();
    zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX - r.left, event.clientY - r.top);
  }, { passive: false });
  let down = null;
  view.addEventListener('pointerdown', function (event) {
    if (event.button !== 0) return;
    down = { x: event.clientX, y: event.clientY, tx: tx, ty: ty, moved: false, target: event.target };
    view.setPointerCapture(event.pointerId);
  });
  view.addEventListener('pointermove', function (event) {
    if (!down) return;
    const dx = event.clientX - down.x, dy = event.clientY - down.y;
    if (!down.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    down.moved = true;
    view.classList.add('dragging');
    tx = down.tx + dx;
    ty = down.ty + dy;
    apply();
  });
  view.addEventListener('pointerup', function () {
    if (down && !down.moved) reveal(down.target);
    down = null;
    view.classList.remove('dragging');
  });
  canvas.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); reveal(event.target); }
  });
  window.addEventListener('resize', function () { if (!placed) fit(false); });
  vscode.postMessage({ type: 'ready' });
})();
`;

/** For a unit test: the page script compiles. */
export const PAGE_SCRIPT_FOR_TESTS = PAGE_SCRIPT;
