import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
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
    for (const layout of api.layouts) {
      const hasPlatform = existsSync(path.join(layout.hybrisDir, 'bin', 'platform', 'project.properties'));
      const hasConfig = existsSync(path.join(layout.hybrisDir, 'config', 'localextensions.xml'));
      assert.equal(Boolean(layout.platformDir), hasPlatform, `platform detection for ${layout.hybrisDir}`);
      assert.equal(Boolean(layout.localExtensionsFile), hasConfig, `localextensions.xml detection for ${layout.hybrisDir}`);
    }
    assert.equal(api.statusBarText, '$(database) SAP Commerce');

    const info = await api.serverInfo();
    assert.equal(info.name, 'SAP Commerce Language Server');
    assert.deepEqual(info.layouts, api.layouts);
    assert.equal(info.projects.length, api.layouts.length);
    for (const project of info.projects) {
      assert.ok(project.extensionCount > 0, `extensions loaded for ${project.hybrisDir}`);
      const byArea = Object.values(project.byArea).reduce((a, b) => a + b, 0);
      assert.equal(byArea, project.extensionCount);
      console.log(`    ${project.hybrisDir}: ${project.extensionCount} extensions in ${project.durationMs} ms`);
    }
    console.log(`    found: ${info.layouts.map((l) => l.hybrisDir).join(', ')}`);
  });
});
