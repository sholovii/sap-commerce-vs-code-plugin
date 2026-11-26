import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');

/** Tries to type into the file; returns whether the editor accepted the edit. Never saves. */
async function tryToEdit(file: string): Promise<boolean> {
  const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
  const accepted = await editor.edit((b) => b.insert(new vscode.Position(0, 0), '// x\n'));
  const changed = editor.document.isDirty;
  if (changed) await vscode.commands.executeCommand('workbench.action.files.revert');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  return accepted && changed;
}

(isShop ? suite : suite.skip)('Runtime folders', () => {
  const ours = ['**/hybris/data/**', '**/hybris/log/**', '**/hybris/temp/**'];

  test('search and file watching leave out data, log and temp, next to VS Code\'s own', () => {
    const search = vscode.workspace.getConfiguration('search').get<Record<string, boolean>>('exclude') ?? {};
    const watcher = vscode.workspace.getConfiguration('files').get<Record<string, boolean>>('watcherExclude') ?? {};
    for (const pattern of ours) assert.equal(search[pattern], true, `search.exclude ${pattern}`);
    for (const pattern of ours) assert.equal(watcher[pattern], true, `files.watcherExclude ${pattern}`);
    assert.equal(search['**/node_modules'], true);
  });

  test('a user\'s own search.exclude adds to ours', async () => {
    const search = () => vscode.workspace.getConfiguration('search');
    await search().update('exclude', { '**/js-storefront/**': true }, vscode.ConfigurationTarget.Global);
    try {
      const merged = search().get<Record<string, boolean>>('exclude') ?? {};
      assert.equal(merged['**/js-storefront/**'], true);
      assert.equal(merged['**/hybris/data/**'], true, JSON.stringify(merged));
    } finally {
      await search().update('exclude', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('a user\'s own files.readonlyInclude adds to ours', async () => {
    const files = () => vscode.workspace.getConfiguration('files');
    await files().update('readonlyInclude', { '**/vendor/**': true }, vscode.ConfigurationTarget.Global);
    try {
      const merged = files().get<Record<string, boolean>>('readonlyInclude') ?? {};
      assert.equal(merged['**/vendor/**'], true);
      assert.equal(merged['**/hybris/bin/platform/**'], true, JSON.stringify(merged));
    } finally {
      await files().update('readonlyInclude', undefined, vscode.ConfigurationTarget.Global);
    }
  });
});

(isShop ? suite : suite.skip)('Read-only SAP code', () => {
  test('the default read-only folders are in effect', () => {
    const patterns = vscode.workspace.getConfiguration('files').get<Record<string, boolean>>('readonlyInclude') ?? {};
    assert.equal(patterns['**/hybris/bin/platform/**'], true);
    assert.equal(patterns['**/hybris/bin/modules/**'], true);
    assert.equal(patterns['**/hybris/bin/custom/**/gensrc/**'], true);
  });

  test('platform, module and generated files cannot be edited; custom code can', async () => {
    assert.equal(await tryToEdit(path.join(hybris, 'bin/platform/ext/core/resources/core-items.xml')), false, 'platform');
    assert.equal(await tryToEdit(path.join(hybris, 'bin/modules/commerce-services/commerceservices/resources/commerceservices-spring.xml')), false, 'module');
    assert.equal(
      await tryToEdit(path.join(hybris, 'bin/custom/shop/shopcore/gensrc/com/example/shop/core/constants/GeneratedShopcoreConstants.java')),
      false,
      'gensrc',
    );
    assert.equal(await tryToEdit(path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-spring.xml')), true, 'custom');
  });
});
