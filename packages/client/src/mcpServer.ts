// The project's MCP server offered to VS Code's agent mode: a definition per workspace folder that
// holds an installation, started by VS Code with its own Node (the extension host's executable
// with ELECTRON_RUN_AS_NODE). Nothing is offered in an untrusted workspace, or with
// hybris.mcp.enabled off. What a definition holds is worked out by `mcpServerLaunches`, which has
// no VS Code in it, for the tests.
import path from 'node:path';
import { isInside, type HybrisLayout } from '@vscode-hybris/core';

export const MCP_PROVIDER_ID = 'hybris.mcp';

export interface McpLaunch {
  label: string;
  /** The folder the server answers for, its first argument and its working folder. */
  folder: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface McpLaunchOptions {
  /** The workspace folders on disk. */
  folders: readonly string[];
  layouts: readonly HybrisLayout[];
  /** dist/hybris-mcp.js of the installed extension. */
  bundle: string;
  /** The extension host's executable: Electron, run as Node. */
  execPath: string;
  /** The workspace's storage folder (outside the project): each server keeps its parsed files below it. */
  storageDir?: string;
  /** A .code-workspace file, whose settings the server reads too. */
  workspaceFile?: string;
}

/** One launch per workspace folder that holds an installation (the folder itself or below it). */
export function mcpServerLaunches(options: McpLaunchOptions): McpLaunch[] {
  const folders = options.folders.filter((folder) => options.layouts.some((l) => l.hybrisDir === folder || isInside(folder, l.hybrisDir)));
  return folders.map((folder, i) => ({
    label: folders.length > 1 ? `SAP Commerce: ${path.basename(folder)}` : 'SAP Commerce project',
    folder,
    command: options.execPath,
    args: [
      options.bundle,
      folder,
      ...(options.workspaceFile ? ['--workspace', options.workspaceFile] : []),
      // Its own caches, apart from the language server's in the same folder.
      ...(options.storageDir ? ['--cache-dir', path.join(options.storageDir, 'mcp', String(i))] : []),
    ],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  }));
}
