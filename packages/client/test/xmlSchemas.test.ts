import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const enabled = root.endsWith(path.join('fixtures', 'shop')) && Boolean(vscode.extensions.getExtension('redhat.vscode-xml'));
const shopcoreItems = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function eventually<T>(probe: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 30000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

(enabled ? suite : suite.skip)('Schemas with Red Hat XML', () => {
  test('the items.xml outline is ours: type codes, not element names', async () => {
    const document = await vscode.workspace.openTextDocument(shopcoreItems);
    await vscode.window.showTextDocument(document);
    // Red Hat XML answers too until it has read the setting that excludes these files.
    const names = await eventually(async () => {
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
      const top = (symbols ?? []).map((s) => s.name);
      return top.includes('Item types') && !top.includes('items') ? top : undefined;
    }, 'our outline alone');
    assert.deepEqual(names, ['Collection types', 'Enum types', 'Map types', 'Relations', 'Item types']);
  });

  test('items.xml is validated against the platform schema', async () => {
    const api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    const document = await vscode.workspace.openTextDocument(shopcoreItems);
    await vscode.window.showTextDocument(document);
    assert.equal(await api.schemaAssociations, 1);

    const offset = document.getText().indexOf('<itemtypes>') + '<itemtypes>'.length;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, document.positionAt(offset), '<bogus/>');
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => {
        const found = vscode.languages.getDiagnostics(document.uri).filter((d) => /bogus/.test(d.message));
        return found.length ? found : undefined;
      }, 'a schema error for <bogus/>');
      console.log(`    ${diagnostics[0]!.source}: ${diagnostics[0]!.message.split('\n')[0]}`);
      const others = vscode.languages.getDiagnostics(document.uri).filter((d) => !/bogus/.test(d.message));
      assert.deepEqual(others.map((d) => d.message), [], 'no other schema problems in the fixture file');
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('completion offers the schema elements', async () => {
    const document = await vscode.workspace.openTextDocument(shopcoreItems);
    await vscode.window.showTextDocument(document);
    const offset = document.getText().indexOf('<itemtypes>') + '<itemtypes>'.length;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, document.positionAt(offset), '\n<');
    await vscode.workspace.applyEdit(edit);
    try {
      const position = document.positionAt(offset + 2);
      const labels = await eventually(async () => {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, position, '<');
        const names = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
        return names.some((n) => n.includes('itemtype')) ? names : undefined;
      }, 'schema completion');
      assert.ok(labels.some((n) => n.includes('typegroup')), labels.join(', '));
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('items.xml and process files have their own languages, and tags close as you type', async () => {
    const document = await vscode.workspace.openTextDocument(shopcoreItems);
    assert.equal(document.languageId, 'hybris-items-xml');
    const process = await vscode.workspace.openTextDocument(path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-process.xml'));
    assert.equal(process.languageId, 'hybris-process-xml');

    const editor = await vscode.window.showTextDocument(document);
    const offset = document.getText().indexOf('<itemtypes>') + '<itemtypes>'.length;
    editor.selection = new vscode.Selection(document.positionAt(offset), document.positionAt(offset));
    try {
      await vscode.commands.executeCommand('type', { text: '<typegroup name="x">' });
      const after = await eventually(() => {
        const text = document.getText();
        return text.includes('<typegroup name="x"></typegroup>') ? text : undefined;
      }, 'the closing tag', 5000);
      // The cursor stays between the tags.
      const between = after.indexOf('</typegroup>');
      await eventually(() => (document.offsetAt(editor.selection.active) === between ? true : undefined), 'the cursor between the tags', 3000).catch(() => undefined);
      assert.equal(document.offsetAt(editor.selection.active), between);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });
});
