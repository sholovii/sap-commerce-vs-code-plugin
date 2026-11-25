import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const EXTENSION_ID = 'local.vscode-hybris';

suite('Activation', () => {
  test('finds the installation, shows the status bar and talks to the language server', async () => {
    const extension = vscode.extensions.getExtension<HybrisExtensionApi>(EXTENSION_ID);
    assert.ok(extension, `${EXTENSION_ID} is not installed in the test instance`);

    const api = await extension.activate();
    console.log(`    startup took ${api.startupMs} ms`);

    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    assert.ok(workspaceRoot, 'a workspace folder is open');
    assert.ok(api.layouts.length > 0, 'at least one installation was found');
    assert.ok(
      api.layouts.every((l) => l.hybrisDir.startsWith(workspaceRoot)),
      'installations are inside the workspace',
    );
    assert.ok(
      api.layouts.some((l) => l.platformDir && l.localExtensionsFile),
      'an installation with both the platform and localextensions.xml was found',
    );
    assert.equal(api.statusBarText, '$(database) SAP Commerce');

    const info = await api.serverInfo();
    assert.equal(info.name, 'SAP Commerce Language Server');
    assert.deepEqual(info.layouts, api.layouts);
    console.log(`    found: ${info.layouts.map((l) => l.hybrisDir).join(', ')}`);
  });
});
