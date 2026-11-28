// The MCP server as VS Code gets it from the extension: the provider is registered and VS Code
// asks it for its servers; with hybris.mcp.enabled it gives one definition for the workspace's
// folder, and what it names starts with the editor's own executable as Node and answers over
// stdio. Without the setting (the default) nothing is offered.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';
import { facts, TestClient } from '../../server/src/mcp/testClient';

suite('MCP server', () => {
  let api: HybrisExtensionApi;
  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate();
  });

  test('is not offered until hybris.mcp.enabled is on', () => {
    assert.equal(vscode.workspace.getConfiguration('hybris.mcp').get('enabled'), false);
    assert.deepEqual(api.mcp.launches(), []);
  });

  test('is offered to VS Code for the workspace folder, and runs on the editor’s Node', async () => {
    assert.equal(api.mcp.registered, true, 'vscode.lm.registerMcpServerDefinitionProvider is there and took the provider');
    // VS Code asks the providers for their servers by itself.
    for (let waited = 0; api.mcp.asked === 0 && waited < 15_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(api.mcp.asked > 0, 'VS Code asked the provider for its servers');
    const config = vscode.workspace.getConfiguration('hybris.mcp');
    await config.update('enabled', true, vscode.ConfigurationTarget.Global);
    const launches = api.mcp.launches();
    await config.update('enabled', undefined, vscode.ConfigurationTarget.Global);
    const folder = vscode.workspace.workspaceFolders![0]!.uri.fsPath;
    assert.equal(launches.length, 1);
    const launch = launches[0]!;
    assert.equal(launch.folder, folder);
    assert.equal(launch.command, process.execPath);
    assert.ok(existsSync(launch.args[0]!), `${launch.args[0]} is built`);
    assert.deepEqual(launch.env, { ELECTRON_RUN_AS_NODE: '1' });

    // As VS Code starts it: the extension host's environment with the definition's over it.
    const client = new TestClient(launch.args[0]!, launch.args.slice(1), { cwd: folder, env: { ...process.env, ...launch.env } });
    try {
      const init = await client.initialize('2025-06-18');
      assert.equal((init.result as { protocolVersion: string }).protocolVersion, '2025-06-18');
      const contexts = facts(await client.call('spring_contexts'));
      assert.ok(Array.isArray(contexts.contexts) && contexts.contexts.length > 0, JSON.stringify(contexts));
      const extensions = facts(await client.call('extensions'));
      assert.ok((extensions.counts as { loaded: number }).loaded > 0);
      assert.equal(await client.close(), 0);
      for (const line of client.lines) assert.equal(JSON.parse(line).jsonrpc, '2.0');
    } finally {
      client.kill();
    }
  });
});
