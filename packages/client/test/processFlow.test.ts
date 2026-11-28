import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const processFile = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-claim-process.xml');

/** Tabs of flow views, in every group. */
const flowTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.input instanceof vscode.TabInputWebview && t.label.startsWith('Flow: '));

/** The value once it's there, or after a few seconds; the tab model follows the panel a moment later. */
async function eventually<T>(read: () => T, ready: (value: T) => boolean): Promise<T> {
  for (let waited = 0; waited < 5000 && !ready(read()); waited += 50) await new Promise((r) => setTimeout(r, 50));
  return read();
}

(isShop ? suite : suite.skip)('Show Process Flow on fixtures/shop', () => {
  let api: HybrisExtensionApi;
  const uri = vscode.Uri.file(processFile);

  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate();
  });

  suiteTeardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

  test('opens a view beside the process file, and the same one when asked again', async () => {
    const document = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
    const state = await vscode.commands.executeCommand<Awaited<ReturnType<HybrisExtensionApi['processFlows']['show']>>>('hybris.process.showFlow');
    assert.ok(state?.shown, JSON.stringify(state));
    assert.equal(state.title, 'Flow: warranty-claim-process');
    const group = () => vscode.window.tabGroups.all.find((g) => g.tabs.some((t) => t.label === state.title))?.viewColumn;
    assert.equal(await eventually(group, (c) => c !== undefined), vscode.ViewColumn.Two);
    assert.equal(state.note, '');
    assert.equal(state.shown.nodes[0]!.id, 'checkClaim');
    // The page allows nothing but its own nonce'd style and script.
    assert.match(state.html, /content="default-src 'none'; style-src 'nonce-[^']+'; script-src 'nonce-[^']+'"/);
    assert.deepEqual((await eventually(flowTabs, (t) => t.length > 0)).map((t) => t.label), ['Flow: warranty-claim-process']);

    const again = await vscode.commands.executeCommand<typeof state>('hybris.process.showFlow', uri);
    assert.equal(again?.updates, state.updates + 1);
    assert.equal(flowTabs().length, 1);
  });

  test("a click on a box selects the node's id in the file, opening it if it was closed", async () => {
    const editor = await api.processFlows.receive(uri, { type: 'reveal', node: 1 });
    assert.ok(editor);
    assert.equal(editor.document.getText(editor.selection), 'waitForDocuments');
    assert.equal(editor.viewColumn, vscode.ViewColumn.One);

    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    assert.ok(!vscode.window.visibleTextEditors.some((e) => e.document.uri.fsPath === uri.fsPath));
    const reopened = await api.processFlows.receive(uri, { type: 'reveal', node: 9 });
    assert.equal(reopened?.document.getText(reopened.selection), 'rejected');
    // Not over the view, which took the closed editor's place.
    const viewGroup = vscode.window.tabGroups.all.find((g) => g.tabs.some((t) => t.label.startsWith('Flow: ')))?.viewColumn;
    assert.notEqual(reopened?.viewColumn, viewGroup);
    // What the page doesn't send is ignored.
    assert.equal(await api.processFlows.receive(uri, { type: 'reveal', node: 99 }), undefined);
    assert.equal(await api.processFlows.receive(uri, { type: 'open', uri: 'file:///etc/passwd' }), undefined);
  });

  test('follows edits, and keeps the last picture with a note while the XML is broken', async () => {
    const editor = await vscode.window.showTextDocument(uri, { viewColumn: vscode.ViewColumn.One });
    const document = editor.document;
    try {
      const rename = (from: string, to: string) =>
        editor.edit((b) => {
          for (const m of document.getText().matchAll(new RegExp(`"${from}"`, 'g'))) b.replace(new vscode.Range(document.positionAt(m.index + 1), document.positionAt(m.index + 1 + from.length)), to);
        });
      let next = api.processFlows.next(uri);
      await rename('checkStock', 'checkSpareParts');
      await next;
      assert.ok(api.processFlows.state(uri)?.shown?.nodes.some((n) => n.id === 'checkSpareParts'));

      next = api.processFlows.next(uri);
      // The join's tag loses its '>'.
      const at = document.getText().indexOf('then="approveClaim"/>') + 'then="approveClaim"/'.length;
      await editor.edit((b) => b.delete(new vscode.Range(document.positionAt(at), document.positionAt(at + 1))));
      await next;
      const broken = api.processFlows.state(uri)!;
      assert.match(broken.note, /^The XML doesn't parse \(line \d+: .*\)\. This is the last picture of it that did\.$/);
      assert.ok(broken.shown?.nodes.some((n) => n.id === 'checkSpareParts'));

      // A click after an edit goes where the node is now.
      next = api.processFlows.next(uri);
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await next;
      assert.equal(api.processFlows.state(uri)?.note, '');
      await editor.edit((b) => b.insert(new vscode.Position(0, 0), '\n\n'));
      const moved = await api.processFlows.receive(uri, { type: 'reveal', node: 0 });
      assert.equal(moved?.document.getText(moved.selection), 'checkClaim');
    } finally {
      await vscode.window.showTextDocument(document, vscode.ViewColumn.One);
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });
});
