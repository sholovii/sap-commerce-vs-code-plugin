import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const script = path.join(hybris, 'bin/custom/shop/shopcore/resources/scripts/warrantyCleanup.groovy');
const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function eventually<T>(probe: () => Promise<T | undefined> | T | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const labels = (list: vscode.CompletionList) => list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));

(isShop ? suite : suite.skip)('Queries in Groovy scripts on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate());

  test('checks, navigates, hovers and completes the query of a triple-quoted string', async () => {
    const document = await vscode.workspace.openTextDocument(script);
    assert.equal(document.languageId, 'groovy');
    await vscode.window.showTextDocument(document);
    const text = document.getText();
    // An attribute below the line a \ joins, and one for completion.
    const edit = new vscode.WorkspaceEdit();
    const at = (needle: string) => document.positionAt(text.indexOf(needle));
    edit.replace(document.uri, new vscode.Range(at('{w.years} <'), at('{w.years} <').translate(0, '{w.years}'.length)), '{w.yeers}');
    edit.replace(document.uri, new vscode.Range(at('{w.pk}, {w.code}'), at('{w.pk}, {w.code}').translate(0, '{w.pk}, {w.code}'.length)), '{w.pk}, {w.}');
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => {
        const found = vscode.languages.getDiagnostics(document.uri).filter((d) => d.source === 'SAP Commerce');
        return found.length ? found : undefined;
      }, 'diagnostics in the Groovy file');
      // The ${prefix} part makes the query incomplete: {w.}, being written, isn't reported as a syntax error. It is a value joined into the query: a hint.
      assert.deepEqual(diagnostics.map((d) => `${d.code} ${d.range.start.line + 1} ${document.getText(d.range)}`), ['unknown-attribute 14 yeers', 'joined-value 14 ${prefix}']);

      const edited = document.getText();
      const product = document.positionAt(edited.indexOf('w.product}') + 3);
      const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, product);
      assert.ok(locations.some((l) => l.uri.fsPath === shopcoreItems), JSON.stringify(locations.map((l) => l.uri.fsPath)));

      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(edited.indexOf('code} LIKE') + 1));
      const hover = hovers.map((h) => h.contents.map((c) => (typeof c === 'string' ? c : 'value' in c ? c.value : '')).join('')).join('\n');
      assert.match(hover, /\*\*Product\.code\*\*/);

      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(edited.indexOf('{w.}') + 3));
      for (const expected of ['code', 'years']) assert.ok(labels(list).includes(expected), labels(list).join(', '));

      const items = await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.prepareTypeHierarchy', document.uri, document.positionAt(edited.indexOf('Product AS p') + 2));
      assert.deepEqual(items.map((i) => i.name), ['Product']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });
});
