import { existsSync } from 'node:fs';
import path from 'node:path';
import { itemsXmlPath } from '@vscode-hybris/core';
import {
  createConnection,
  FileChangeType,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
  type InitializeResult,
  type Position,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import {
  configFileKind,
  diagnosticsByFile,
  extensionCompletions,
  extensionDefinition,
  extensionHover,
  extensionTargetAt,
} from './features/extensionConfig';
import { itemsDefinition, itemsHover, itemsReferences, itemsTargetAt } from './features/itemsXml';
import { typeList, typeSymbols } from './features/symbols';
import { toFile, toUri } from './lsp';
import {
  EXTENSIONS_METHOD,
  PROJECTS_CHANGED_NOTIFICATION,
  SERVER_INFO_METHOD,
  SERVER_NAME,
  TYPES_METHOD,
  type ExtensionListEntry,
  type InitializationOptions,
  type ServerInfo,
  type TypeListEntry,
} from './protocol';
import { createServerInfo, readInitializationOptions, summarizeProject } from './serverInfo';
import { isExtensionConfigFile, Workspace, type LoadStats, type ProjectState } from './workspace';

declare const __EXTENSION_VERSION__: string;

const connection = createConnection(ProposedFeatures.all);
const documents = new TextDocuments(TextDocument);
let options: InitializationOptions = { layouts: [] };
let workspace: Workspace | undefined;
let markReady: () => void = () => {};
const ready = new Promise<void>((resolve) => (markReady = resolve));
const publishedDiagnostics = new Set<string>();

connection.onInitialize((params): InitializeResult => {
  options = readInitializationOptions(params.initializationOptions);
  return {
    capabilities: {
      textDocumentSync: TextDocumentSyncKind.Incremental,
      definitionProvider: true,
      referencesProvider: true,
      hoverProvider: true,
      workspaceSymbolProvider: true,
      completionProvider: { triggerCharacters: ['"'] },
    },
    serverInfo: { name: SERVER_NAME, version: __EXTENSION_VERSION__ },
  };
});

connection.onInitialized(() => {
  workspace = new Workspace(options.layouts, options.storageDir, __EXTENSION_VERSION__, openText);
  for (const project of workspace.projects) logProject(project, project.load());
  publishDiagnostics();
  markReady();
});

// --- Requests -----------------------------------------------------------------------

connection.onDefinition(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  if (at.project.isItemsFile(at.file)) {
    const target = itemsTargetAt(at.text, at.offset);
    return target ? itemsDefinition(at.project.types, target, at.file, at.range(target)) : null;
  }
  const kind = configFileKind(at.file);
  const target = kind && extensionTargetAt(at.text, at.offset, kind);
  return target ? extensionDefinition(at.project.model, target, at.file) : null;
});

connection.onReferences(async ({ textDocument, position, context }) => {
  const at = await locate(textDocument.uri, position);
  if (!at || !at.project.isItemsFile(at.file)) return null;
  const target = itemsTargetAt(at.text, at.offset);
  return target ? itemsReferences(at.project.types, target, context.includeDeclaration) : null;
});

connection.onHover(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  if (at.project.isItemsFile(at.file)) {
    const target = itemsTargetAt(at.text, at.offset);
    const hover = target && itemsHover(at.project.types, target);
    return hover ? { ...hover, range: at.range(target) } : null;
  }
  const kind = configFileKind(at.file);
  const target = kind && extensionTargetAt(at.text, at.offset, kind);
  const hover = target && extensionHover(at.project.model, target, at.file);
  return hover && target ? { ...hover, range: at.range(target) } : null;
});

connection.onCompletion(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  const kind = at && configFileKind(at.file);
  const target = at && kind && extensionTargetAt(at.text, at.offset, kind);
  return at && target ? extensionCompletions(at.project.model, target, at.text) : null;
});

connection.onWorkspaceSymbol(async ({ query }) => {
  await ready;
  return workspace?.projects.flatMap((p) => typeSymbols(p.types, query)) ?? [];
});

connection.onRequest(TYPES_METHOD, async (): Promise<TypeListEntry[]> => {
  await ready;
  return workspace?.projects.flatMap((p) => typeList(p.types)) ?? [];
});

connection.onRequest(EXTENSIONS_METHOD, async (): Promise<ExtensionListEntry[]> => {
  await ready;
  return workspace?.projects.flatMap(extensionList) ?? [];
});

connection.onRequest(SERVER_INFO_METHOD, async (): Promise<ServerInfo> => {
  await ready;
  return createServerInfo(options, __EXTENSION_VERSION__, workspace?.projects.map((p) => p.model) ?? []);
});

// --- Keeping up with changes ---------------------------------------------------------

const pendingItemsUpdates = new Map<string, ReturnType<typeof setTimeout>>();

documents.onDidChangeContent(({ document }) => scheduleItemsUpdate(document.uri, 300));
documents.onDidClose(({ document }) => scheduleItemsUpdate(document.uri, 0));

connection.onDidChangeWatchedFiles(async ({ changes }) => {
  await ready;
  const reload = new Set<ProjectState>();
  for (const change of changes) {
    const file = toFile(change.uri);
    const project = file && workspace?.projectFor(file);
    if (!file || !project) continue;
    const addedOrRemoved = change.type !== FileChangeType.Changed;
    if (isExtensionConfigFile(file) || (addedOrRemoved && file.endsWith('-items.xml'))) reload.add(project);
    else if (!documents.get(change.uri)) project.updateItemsFile(file);
  }
  for (const project of reload) logProject(project, project.load());
  if (reload.size > 0) {
    publishDiagnostics();
    void connection.sendNotification(PROJECTS_CHANGED_NOTIFICATION);
  }
});

function scheduleItemsUpdate(uri: string, delayMs: number): void {
  const file = toFile(uri);
  const project = file ? workspace?.projectFor(file) : undefined;
  if (!file || !project?.isItemsFile(file)) return;
  clearTimeout(pendingItemsUpdates.get(file));
  pendingItemsUpdates.set(
    file,
    setTimeout(() => {
      pendingItemsUpdates.delete(file);
      project.updateItemsFile(file);
    }, delayMs),
  );
}

documents.listen(connection);
connection.listen();

// --- Helpers -------------------------------------------------------------------------

function openText(file: string): string | undefined {
  return documents.get(toUri(file))?.getText();
}

/** The project, text and cursor offset for a request; undefined outside SAP Commerce files. */
async function locate(uri: string, position: Position) {
  await ready;
  const file = toFile(uri);
  const project = file && workspace?.projectFor(file);
  const document = documents.get(uri);
  if (!file || !project || !document) return undefined;
  return {
    file,
    project,
    text: document.getText(),
    offset: document.offsetAt(position),
    range: (span: { start: number; end: number }) => ({ start: document.positionAt(span.start), end: document.positionAt(span.end) }),
  };
}

function extensionList(project: ProjectState): ExtensionListEntry[] {
  return project.model.extensions.map((e) => {
    const candidates: [string, string][] = [
      ['extensioninfo.xml', e.file],
      ['project.properties', path.join(e.dir, 'project.properties')],
      [`${e.name}-items.xml`, itemsXmlPath(e.dir, e.name)],
      [`${e.name}-beans.xml`, path.join(e.dir, 'resources', `${e.name}-beans.xml`)],
      [`${e.name}-spring.xml`, path.join(e.dir, 'resources', `${e.name}-spring.xml`)],
    ];
    return {
      hybrisDir: project.layout.hybrisDir,
      name: e.name,
      dir: e.dir,
      area: e.area,
      reason: e.reason,
      ...(e.requiredBy ? { requiredBy: e.requiredBy } : {}),
      requires: e.requires,
      ...(e.webModule?.webRoot ? { webRoot: e.webModule.webRoot } : {}),
      files: candidates.filter(([, file]) => existsSync(file)).map(([label, file]) => ({ label, file })),
    };
  });
}

function publishDiagnostics(): void {
  const current = new Set<string>();
  for (const project of workspace?.projects ?? []) {
    for (const [file, diagnostics] of diagnosticsByFile(project.model)) {
      const uri = toUri(file);
      current.add(uri);
      void connection.sendDiagnostics({ uri, diagnostics });
    }
  }
  for (const uri of publishedDiagnostics) if (!current.has(uri)) void connection.sendDiagnostics({ uri, diagnostics: [] });
  publishedDiagnostics.clear();
  for (const uri of current) publishedDiagnostics.add(uri);
}

function logProject(project: ProjectState, stats: LoadStats): void {
  const s = summarizeProject(project.model);
  connection.console.info(
    `${s.hybrisDir}: ${s.extensionCount} extensions loaded (platform ${s.byArea.platform}, modules ${s.byArea.modules}, ` +
      `custom ${s.byArea.custom}, other ${s.byArea.other}) of ${s.availableCount} on disk in ${stats.discoveryMs} ms; ` +
      `${project.types.size} types in ${stats.typesMs} ms (cache: ${stats.cacheHits} hits, ${stats.cacheMisses} misses)`,
  );
  for (const problem of project.model.problems) {
    const where = problem.file ? ` (${problem.file}${problem.range ? `:${problem.range.start.line + 1}` : ''})` : '';
    connection.console.log(`  ${problem.severity}: ${problem.message}${where}`);
  }
}
