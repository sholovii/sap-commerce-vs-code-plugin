import { existsSync } from 'node:fs';
import path from 'node:path';
import { beansXmlPath, discoverTests, itemsXmlPath } from '@vscode-hybris/core';
import {
  createConnection,
  FileChangeType,
  ProposedFeatures,
  TextDocuments,
  TextDocumentSyncKind,
  type InitializeResult,
  type Position,
  type TextDocumentPositionParams,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { beansCodeLenses, beansDefinition, beansHover, beansReferences, beansTargetAt } from './features/beansXml';
import {
  configFileKind,
  diagnosticsByFile,
  extensionCompletions,
  extensionDefinition,
  extensionHover,
  extensionTargetAt,
} from './features/extensionConfig';
import { itemsCodeLenses, itemsDefinition, itemsHover, itemsReferences, itemsTargetAt } from './features/itemsXml';
import { javaCodeLenses, javaDefinition, javaHover, javaHoverLinks } from './features/java';
import { springCompletions, springDefinition, springHover, springReferences, springTargetAt } from './features/springXml';
import { beanList, beanSymbols, typeList, typeSymbols } from './features/symbols';
import { toUri } from './lsp';
import {
  EXTENSIONS_METHOD,
  JAVA_HOVER_LINKS_METHOD,
  PROJECTS_CHANGED_NOTIFICATION,
  SERVER_INFO_METHOD,
  SERVER_NAME,
  TESTS_METHOD,
  TYPES_METHOD,
  type ExtensionListEntry,
  type InitializationOptions,
  type ServerInfo,
  type TestListEntry,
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
      codeLensProvider: {},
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

/** What kind of file a document is to us. */
type FileKind = 'items' | 'beans' | 'spring' | 'localextensions' | 'extensioninfo' | 'java';

function kindOf(project: ProjectState, file: string): FileKind | undefined {
  if (project.isItemsFile(file)) return 'items';
  if (project.isBeansFile(file)) return 'beans';
  if (project.isSpringFile(file)) return 'spring';
  if (file.endsWith('.java')) return 'java';
  return configFileKind(file);
}

connection.onDefinition(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  switch (at.kind) {
    case 'items': {
      const target = itemsTargetAt(at.text, at.offset);
      return target ? itemsDefinition(at.project, target, at.file, at.range(target)) : null;
    }
    case 'beans': {
      const target = beansTargetAt(at.text, at.offset);
      return target ? beansDefinition(at.project, target, at.file, at.range(target)) : null;
    }
    case 'spring': {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      return target ? springDefinition(at.project, target, at.file, at.range(target)) : null;
    }
    case 'java':
      return javaDefinition(at.project, at.file, at.text, position);
    case 'localextensions':
    case 'extensioninfo': {
      const target = extensionTargetAt(at.text, at.offset, at.kind);
      return target ? extensionDefinition(at.project.model, target, at.file) : null;
    }
  }
});

connection.onReferences(async ({ textDocument, position, context }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  if (at.kind === 'items') {
    const target = itemsTargetAt(at.text, at.offset);
    return target ? itemsReferences(at.project.types, target, context.includeDeclaration) : null;
  }
  if (at.kind === 'beans') {
    const target = beansTargetAt(at.text, at.offset);
    return target ? beansReferences(at.project.beans, target, context.includeDeclaration) : null;
  }
  if (at.kind === 'spring') {
    const target = springTargetAt(at.text, at.offset, at.project.java);
    return target ? springReferences(at.project.spring, target, context.includeDeclaration) : null;
  }
  return null;
});

connection.onHover(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  switch (at.kind) {
    case 'items': {
      const target = itemsTargetAt(at.text, at.offset);
      const hover = target && itemsHover(at.project.types, target);
      return hover && target ? { ...hover, range: at.range(target) } : null;
    }
    case 'beans': {
      const target = beansTargetAt(at.text, at.offset);
      const hover = target && beansHover(at.project.beans, target);
      return hover && target ? { ...hover, range: at.range(target) } : null;
    }
    case 'spring': {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      const hover = target && springHover(at.project, target, at.file);
      return hover && target ? { ...hover, range: at.range(target) } : null;
    }
    case 'java':
      return javaHover(at.project, at.file, at.text, position) ?? null;
    case 'localextensions':
    case 'extensioninfo': {
      const target = extensionTargetAt(at.text, at.offset, at.kind);
      const hover = target && extensionHover(at.project.model, target, at.file);
      return hover && target ? { ...hover, range: at.range(target) } : null;
    }
  }
});

connection.onCompletion(async ({ textDocument, position }) => {
  const at = await locate(textDocument.uri, position);
  if (!at) return null;
  if (at.kind === 'localextensions' || at.kind === 'extensioninfo') {
    const target = extensionTargetAt(at.text, at.offset, at.kind);
    return target ? extensionCompletions(at.project.model, target, at.text) : null;
  }
  if (at.kind === 'spring') {
    const target = springTargetAt(at.text, at.offset, at.project.java);
    return target ? springCompletions(at.project.spring, target, at.text, at.file) : null;
  }
  return null;
});

connection.onCodeLens(async ({ textDocument }) => {
  const at = await locate(textDocument.uri, { line: 0, character: 0 });
  if (!at) return null;
  if (at.kind === 'items') return itemsCodeLenses(at.project, at.file);
  if (at.kind === 'beans') return beansCodeLenses(at.project, at.file);
  if (at.kind === 'java') return javaCodeLenses(at.project, at.file, at.text);
  return null;
});

connection.onWorkspaceSymbol(async ({ query }) => {
  await ready;
  return workspace?.projects.flatMap((p) => [...typeSymbols(p.types, query), ...beanSymbols(p.beans, p.spring, query)]) ?? [];
});

connection.onRequest(TYPES_METHOD, async (): Promise<TypeListEntry[]> => {
  await ready;
  return workspace?.projects.flatMap((p) => [...typeList(p.types), ...beanList(p.beans)]) ?? [];
});

connection.onRequest(JAVA_HOVER_LINKS_METHOD, async ({ textDocument, position }: TextDocumentPositionParams) => {
  const at = await locate(textDocument.uri, position);
  return at?.kind === 'java' ? javaHoverLinks(at.project, at.file, at.text, position) : [];
});

connection.onRequest(TESTS_METHOD, async (): Promise<TestListEntry[]> => {
  await ready;
  return (
    workspace?.projects.map((p) => ({
      hybrisDir: p.layout.hybrisDir,
      ...(p.layout.platformDir ? { platformDir: p.layout.platformDir } : {}),
      junitDir: path.join(p.layout.hybrisDir, 'log', 'junit'),
      tests: discoverTests(p.model),
    })) ?? []
  );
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

const pendingUpdates = new Map<string, ReturnType<typeof setTimeout>>();

documents.onDidChangeContent(({ document }) => scheduleUpdate(document.uri, 300));
documents.onDidClose(({ document }) => scheduleUpdate(document.uri, 0));

connection.onDidChangeWatchedFiles(async ({ changes }) => {
  await ready;
  const reload = new Set<ProjectState>();
  for (const change of changes) {
    const file = fileOf(change.uri);
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!file || !project) continue;
    const addedOrRemoved = change.type !== FileChangeType.Changed;
    if (isExtensionConfigFile(file) || (addedOrRemoved && /-(items|beans)\.xml$/.test(file))) reload.add(project);
    else if (!documents.get(change.uri)) project.updateFile(file);
  }
  for (const project of reload) logProject(project, project.load());
  if (reload.size > 0) {
    publishDiagnostics();
    void connection.sendNotification(PROJECTS_CHANGED_NOTIFICATION);
  }
});

function scheduleUpdate(uri: string, delayMs: number): void {
  const file = URI.parse(uri).scheme === 'file' ? fileOf(uri) : undefined;
  const project = file ? workspace?.projectFor(file) : undefined;
  if (!file || !project || !(project.isItemsFile(file) || project.isBeansFile(file) || project.isSpringFile(file))) return;
  clearTimeout(pendingUpdates.get(file));
  pendingUpdates.set(
    file,
    setTimeout(() => {
      pendingUpdates.delete(file);
      project.updateFile(file);
    }, delayMs),
  );
}

documents.listen(connection);
connection.listen();

// --- Helpers -------------------------------------------------------------------------

function openText(file: string): string | undefined {
  return documents.get(toUri(file))?.getText();
}

/**
 * The file on disk a document stands for. Besides `file:` URIs this covers diff and PR views
 * (git:, review:, pr: and similar schemes), whose path is the file's path, or its path relative
 * to a workspace folder.
 */
function fileOf(uri: string): string | undefined {
  const parsed = URI.parse(uri);
  if (parsed.scheme === 'file') return parsed.fsPath;
  const candidates = [parsed.fsPath, ...(options.workspaceFolders ?? []).map((folder) => path.join(folder, parsed.path))];
  return candidates.find((candidate) => workspace?.projectFor(candidate) && existsSync(candidate));
}

/** The project, text and cursor offset for a request; undefined outside SAP Commerce files. */
async function locate(uri: string, position: Position) {
  await ready;
  const file = fileOf(uri);
  const project = file ? workspace?.projectFor(file) : undefined;
  const document = documents.get(uri);
  const kind = file && project ? kindOf(project, file) : undefined;
  if (!file || !project || !document || !kind) return undefined;
  return {
    file,
    project,
    kind,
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
      [`${e.name}-beans.xml`, beansXmlPath(e.dir, e.name)],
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
      `${project.types.size} types in ${stats.typesMs} ms, ${project.beans.size} DTO beans in ${stats.beansMs} ms, ` +
      `${project.spring.files.size} Spring files in ${stats.springMs} ms (cache: ${stats.cacheHits} hits, ${stats.cacheMisses} misses)`,
  );
  for (const problem of project.model.problems) {
    const where = problem.file ? ` (${problem.file}${problem.range ? `:${problem.range.start.line + 1}` : ''})` : '';
    connection.console.log(`  ${problem.severity}: ${problem.message}${where}`);
  }
}
