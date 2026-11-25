import path from 'node:path';
import * as vscode from 'vscode';
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from 'vscode-languageclient/node';
import { detectLayouts, MARKER_GLOB, type HybrisLayout } from '@vscode-hybris/core';
import {
  SERVER_INFO_METHOD,
  SERVER_NAME,
  type InitializationOptions,
  type ServerInfo,
} from '@vscode-hybris/server/protocol';

const SHOW_SERVER_INFO = 'hybris.showServerInfo';

/** What `activate` returns. Used by the extension tests and, later, by other extensions. */
export interface HybrisExtensionApi {
  readonly layouts: readonly HybrisLayout[];
  readonly statusBarText: string;
  /** Milliseconds from activation until the language server was ready. */
  readonly startupMs: number;
  serverInfo(): Promise<ServerInfo>;
}

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<HybrisExtensionApi> {
  const started = Date.now();
  const markers = await vscode.workspace.findFiles(MARKER_GLOB, '**/node_modules/**');
  const layouts = detectLayouts(markers.map((uri) => uri.fsPath));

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

  context.subscriptions.push(
    vscode.commands.registerCommand(SHOW_SERVER_INFO, async () => {
      const info = await serverInfo();
      const where = info.layouts.map((l) => l.hybrisDir).join(', ') || 'no installation found';
      void vscode.window.showInformationMessage(`${info.name} ${info.version}: ${where}`);
    }),
  );

  try {
    await languageClient.start();
    statusBar.text = '$(database) SAP Commerce';
    statusBar.tooltip = describeLayouts(layouts);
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
  const initializationOptions: InitializationOptions = { layouts };
  const clientOptions: LanguageClientOptions = {
    // No scheme filter, so features also work in diff and PR views later.
    documentSelector: [{ language: 'xml' }],
    initializationOptions,
  };
  return new LanguageClient('hybris', SERVER_NAME, serverOptions, clientOptions);
}

function describeLayouts(layouts: readonly HybrisLayout[]): string {
  if (layouts.length === 0) return 'SAP Commerce: no installation found in this workspace';
  return layouts
    .map((l) => `SAP Commerce at ${l.hybrisDir}${l.platformDir ? '' : ' (platform not installed)'}`)
    .join('\n');
}
