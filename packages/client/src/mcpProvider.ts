// Registers the project's MCP server with VS Code (vscode.lm.registerMcpServerDefinitionProvider,
// from 1.101), so agent mode lists its tools without any setup. VS Code starts the server when
// the tools are used. Off until hybris.mcp.enabled is turned on: the server reads the whole project
// once more, in a process of its own.
import * as vscode from 'vscode';
import type { HybrisLayout } from '@vscode-hybris/core';
import { MCP_PROVIDER_ID, mcpServerLaunches, type McpLaunch } from './mcpServer';

export interface McpOffer {
  /** Whether the provider was registered (an editor without the API, a fork say, has none). */
  readonly registered: boolean;
  /** What the provider gives VS Code now. */
  launches(): McpLaunch[];
  /** How often VS Code asked the provider for its servers. */
  readonly asked: number;
}

export function registerMcpServer(context: vscode.ExtensionContext, layouts: readonly HybrisLayout[]): McpOffer {
  const launches = (): McpLaunch[] => {
    if (!vscode.workspace.isTrusted || !vscode.workspace.getConfiguration('hybris.mcp').get<boolean>('enabled', false)) return [];
    const workspaceFile = vscode.workspace.workspaceFile;
    return mcpServerLaunches({
      folders: (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath),
      layouts,
      bundle: context.asAbsolutePath('dist/hybris-mcp.js'),
      execPath: process.execPath,
      ...(context.storageUri ? { storageDir: context.storageUri.fsPath } : {}),
      ...(workspaceFile?.scheme === 'file' ? { workspaceFile: workspaceFile.fsPath } : {}),
    });
  };
  const lm = vscode.lm as Partial<typeof vscode.lm> | undefined;
  if (typeof lm?.registerMcpServerDefinitionProvider !== 'function') return { registered: false, launches, asked: 0 };
  let asked = 0;
  const changed = new vscode.EventEmitter<void>();
  const version = String(context.extension.packageJSON.version ?? '');
  context.subscriptions.push(
    changed,
    lm.registerMcpServerDefinitionProvider(MCP_PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => {
        asked++;
        return launches().map((l) => {
          const definition = new vscode.McpStdioServerDefinition(l.label, l.command, l.args, l.env, version);
          definition.cwd = vscode.Uri.file(l.folder);
          return definition;
        });
      },
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hybris.mcp')) changed.fire();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
  );
  return {
    registered: true,
    launches,
    get asked() {
      return asked;
    },
  };
}
