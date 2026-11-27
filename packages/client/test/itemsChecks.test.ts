import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const shopcoreItems = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

async function eventually<T>(probe: () => T | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const ours = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');

(isShop ? suite : suite.skip)('items.xml checks on fixtures/shop', () => {
  suiteSetup(api);

  test('reports a problem while editing a custom items.xml, and drops it on revert', async () => {
    const document = await vscode.workspace.openTextDocument(shopcoreItems);
    await vscode.window.showTextDocument(document);
    // A test before may have left an edit's problems (the review against the base branch reports
    // a renamed type) that its revert clears a moment later.
    await eventually(() => (ours(document.uri).length === 0 ? true : undefined), 'no problems before the edit');
    const anchor = document.positionAt(document.getText().indexOf('<attribute qualifier="years"'));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, anchor, '<attribute qualifier="Rating" type="java.lang.Integer"><persistence type="jalo"/></attribute>\n\t\t\t\t\t');
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => {
        const found = ours(document.uri);
        return found.length ? found : undefined;
      }, 'items.xml problems');
      assert.deepEqual(diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`), ['attribute-name-case Rating', 'deprecated-persistence Rating']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
    await eventually(() => (ours(document.uri).length === 0 ? true : undefined), 'the problems to go');
  });

  test('reports a Java keyword as a property name in a custom beans.xml', async () => {
    const beans = path.join(root, 'hybris/bin/custom/shop/shopfacades/resources/shopfacades-beans.xml');
    const document = await vscode.workspace.openTextDocument(beans);
    await vscode.window.showTextDocument(document);
    const anchor = document.positionAt(document.getText().indexOf('<property name="code"'));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, anchor, '<property name="class" type="String"/>\n\t\t');
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => {
        const found = ours(document.uri).filter((d) => d.code === 'keyword-property');
        return found.length ? found : undefined;
      }, 'beans.xml problems');
      assert.equal(document.getText(diagnostics[0]!.range), 'class');
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });
});
