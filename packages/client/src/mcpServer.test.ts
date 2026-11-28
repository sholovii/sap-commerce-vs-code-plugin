import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HybrisLayout } from '@vscode-hybris/core';
import { mcpServerLaunches } from './mcpServer';

const layout = (hybrisDir: string): HybrisLayout => ({ hybrisDir, binDir: path.join(hybrisDir, 'bin'), customDir: path.join(hybrisDir, 'bin', 'custom'), configDir: path.join(hybrisDir, 'config') });

describe('the MCP server offered to VS Code', () => {
  const base = { bundle: '/ext/dist/hybris-mcp.js', execPath: '/Applications/Code.app/Electron' };

  it('is started by the editor’s executable as Node, for the folder that holds the installation', () => {
    expect(mcpServerLaunches({ ...base, folders: ['/work/shop', '/work/docs'], layouts: [layout('/work/shop/core-customize/hybris')], storageDir: '/storage/ws1' })).toEqual([
      {
        label: 'SAP Commerce project',
        folder: '/work/shop',
        command: '/Applications/Code.app/Electron',
        args: ['/ext/dist/hybris-mcp.js', '/work/shop', '--cache-dir', path.join('/storage/ws1', 'mcp', '0')],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      },
    ]);
  });

  it('is offered once per folder with an installation, the folder itself counting, with the workspace file', () => {
    const launches = mcpServerLaunches({ ...base, folders: ['/a/hybris', '/b'], layouts: [layout('/a/hybris'), layout('/b/hybris')], workspaceFile: '/w/x.code-workspace' });
    expect(launches.map((l) => [l.label, l.args.slice(1)])).toEqual([
      ['SAP Commerce: hybris', ['/a/hybris', '--workspace', '/w/x.code-workspace']],
      ['SAP Commerce: b', ['/b', '--workspace', '/w/x.code-workspace']],
    ]);
  });

  it('is not offered for a workspace without an installation', () => {
    expect(mcpServerLaunches({ ...base, folders: ['/work/docs'], layouts: [] })).toEqual([]);
    expect(mcpServerLaunches({ ...base, folders: ['/work/docs'], layouts: [layout('/elsewhere/hybris')] })).toEqual([]);
  });
});
