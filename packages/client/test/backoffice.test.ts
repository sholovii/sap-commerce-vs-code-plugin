import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const config = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-backoffice-config.xml');
const shopcoreItems = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function eventually<T>(probe: () => T | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

(isShop ? suite : suite.skip)('Backoffice config on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);

  test('goes from a qualifier to items.xml and completes attributes', async () => {
    const document = await vscode.workspace.openTextDocument(config);
    await vscode.window.showTextDocument(document);
    const years = document.positionAt(document.getText().indexOf('qualifier="years"') + 'qualifier="'.length + 1);
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, years);
    assert.ok(locations.some((l) => l.uri.fsPath === shopcoreItems), JSON.stringify(locations.map((l) => l.uri.fsPath)));
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, years);
    const labels = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    for (const expected of ['code', 'years', 'product']) assert.ok(labels.includes(expected), labels.join(', '));
  });

  test('reports an unknown attribute while editing, and drops it on revert', async () => {
    const document = await vscode.workspace.openTextDocument(config);
    await vscode.window.showTextDocument(document);
    const ours = () => vscode.languages.getDiagnostics(document.uri).filter((d) => d.source === 'SAP Commerce');
    const offset = document.getText().indexOf('qualifier="years"') + 'qualifier="'.length;
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(document.positionAt(offset), document.positionAt(offset + 5)), 'yeers');
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => (ours().length ? ours() : undefined), 'the Backoffice problem');
      assert.deepEqual(diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`), ['unknown-attribute yeers']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
    await eventually(() => (ours().length === 0 ? true : undefined), 'the problem to go');
  });
});
