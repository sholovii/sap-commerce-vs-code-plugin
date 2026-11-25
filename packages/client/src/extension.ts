import path from 'node:path';
import * as vscode from 'vscode';
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from 'vscode-languageclient/node';
import { detectLayouts, findLayoutsInFolder, MARKER_GLOB, type HybrisLayout } from '@vscode-hybris/core';
import {
  EXTENSIONS_METHOD,
  PROJECTS_CHANGED_NOTIFICATION,
  SERVER_INFO_METHOD,
  SERVER_NAME,
  TYPES_METHOD,
  type ExtensionListEntry,
  type InitializationOptions,
  type ProjectSummary,
  type ServerInfo,
  type TypeListEntry,
} from '@vscode-hybris/server/protocol';
import { ExtensionsTree } from './extensionsTree';
import { findType } from './findType';
import { checkReadOnlySetting } from './readOnly';
import { connectSchemas } from './xmlSchemas';

const SHOW_SERVER_INFO = 'hybris.showServerInfo';

/** What `activate` returns. Used by the extension tests and, later, by other extensions. */
export interface HybrisExtensionApi {
  readonly layouts: readonly HybrisLayout[];
  readonly statusBarText: string;
  /** Milliseconds from activation until the language server was ready. */
  readonly startupMs: number;
  serverInfo(): Promise<ServerInfo>;
  /** Top-level labels of the extensions tree, for tests. */
  extensionTreeLabels(): string[];
  /** Resolves to the number of schemas given to Red Hat XML once it's active (0 without it). */
  readonly schemaAssociations: Promise<number>;
}

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<HybrisExtensionApi> {
  const started = Date.now();
  const layouts = await findLayouts();
  void vscode.commands.executeCommand('setContext', 'hybris.active', layouts.length > 0);
  const schemaAssociations = connectSchemas(layouts, context);
  if (layouts.length > 0) void checkReadOnlySetting(context);

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  statusBar.name = 'SAP Commerce';
  statusBar.text = '$(sync~spin) SAP Commerce';
  statusBar.tooltip = 'Starting the SAP Commerce language server';
  statusBar.command = SHOW_SERVER_INFO;
  statusBar.show();
  context.subscriptions.push(statusBar);

  const languageClient = createClient(context, layouts);
  client = languageClient;
  const serverInfo = () => languageClient.sendRequest<ServerInfo>(SERVER_INFO_METHOD);
  const tree = new ExtensionsTree(() => languageClient.sendRequest<ExtensionListEntry[]>(EXTENSIONS_METHOD));

  context.subscriptions.push(
    vscode.window.createTreeView('hybris.extensions', { treeDataProvider: tree, showCollapseAll: true }),
    vscode.commands.registerCommand('hybris.extensions.refresh', () => tree.refresh()),
    vscode.commands.registerCommand('hybris.findType', () =>
      findType(() => languageClient.sendRequest<TypeListEntry[]>(TYPES_METHOD)),
    ),
    vscode.commands.registerCommand(SHOW_SERVER_INFO, async () => {
      const info = await serverInfo();
      const found =
        info.projects.map((p) => `${p.extensionCount} extensions loaded in ${p.hybrisDir}`).join('; ') ||
        'no installation found';
      void vscode.window.showInformationMessage(`${info.name} ${info.version}: ${found}`);
    }),
  );

  try {
    await languageClient.start();
    context.subscriptions.push(
      languageClient.onNotification(PROJECTS_CHANGED_NOTIFICATION, async () => {
        await tree.refresh();
        statusBar.tooltip = describeProjects((await serverInfo()).projects);
      }),
    );
    const info = await serverInfo();
    await tree.refresh();
    statusBar.text = '$(database) SAP Commerce';
    statusBar.tooltip = describeProjects(info.projects);
  } catch (error) {
    statusBar.text = '$(warning) SAP Commerce';
    statusBar.tooltip = `The language server didn't start: ${String(error)}`;
  }

  const startupMs = Date.now() - started;
  return {
    layouts,
    get statusBarText() {
      return statusBar.text;
    },
    startupMs,
    serverInfo,
    extensionTreeLabels: () => tree.rootLabels(),
    schemaAssociations,
  };
}

export async function deactivate(): Promise<void> {
  await client?.stop();
  client = undefined;
}

function createClient(context: vscode.ExtensionContext, layouts: HybrisLayout[]): LanguageClient {
  const serverModule = context.asAbsolutePath(path.join('dist', 'server.js'));
  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: {
      module: serverModule,
      transport: TransportKind.ipc,
      options: { execArgv: ['--nolazy', '--inspect=6009'] },
    },
  };
  const storageDir = context.storageUri?.fsPath;
  const initializationOptions: InitializationOptions = storageDir ? { layouts, storageDir } : { layouts };
  const clientOptions: LanguageClientOptions = {
    // No scheme filter, so features also work in diff and PR views later.
    documentSelector: [{ language: 'xml' }],
    initializationOptions,
    synchronize: {
      fileEvents: vscode.workspace.createFileSystemWatcher('**/{*-items.xml,extensioninfo.xml,localextensions.xml}'),
    },
  };
  return new LanguageClient('hybris', SERVER_NAME, serverOptions, clientOptions);
}

/** Checks the usual folders first; searches the whole workspace only if that finds nothing. */
async function findLayouts(): Promise<HybrisLayout[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const direct = folders.flatMap((f) => (f.uri.scheme === 'file' ? findLayoutsInFolder(f.uri.fsPath) : []));
  if (direct.length > 0) return direct;
  const markers = await vscode.workspace.findFiles(MARKER_GLOB, '**/node_modules/**');
  return detectLayouts(markers.map((uri) => uri.fsPath));
}

function describeProjects(projects: readonly ProjectSummary[]): string {
  if (projects.length === 0) return 'SAP Commerce: no installation found in this workspace';
  return projects
    .map((p) => {
      const platform = p.platformInstalled ? '' : ' (platform not installed)';
      const problems = p.problemCount > 0 ? `\n${p.problemCount} configuration problem(s), see the Problems panel` : '';
      return (
        `SAP Commerce at ${p.hybrisDir}${platform}\n` +
        `${p.extensionCount} extensions loaded (${p.byArea.custom} custom), found in ${p.durationMs} ms${problems}`
      );
    })
    .join('\n\n');
}
