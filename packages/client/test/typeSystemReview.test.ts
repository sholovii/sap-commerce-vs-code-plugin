import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

// The fixture is in this repository's own git repository, so what the page says depends on the
// branch it's run on; the server tests cover the comparison in a repository of their own.
(isShop ? suite : suite.skip)('Review Type System Changes on fixtures/shop', () => {
  test('opens a Markdown page with the review (no file: a document of its own scheme), and the server info says where it stands', async () => {
    const extension = await api();
    const document = await extension.reviewTypeSystemChanges();
    assert.ok(document, 'no page');
    assert.equal(document.uri.scheme, 'hybris-review');
    assert.equal(document.languageId, 'markdown');
    assert.match(document.getText(), /^# Type system changes against the base branch\n/);
    assert.match(document.getText(), /Compared with `|Not available: /);
    const review = (await extension.serverInfo()).projects[0]?.review;
    assert.ok(review && ['ready', 'off', 'reading'].includes(review.state), JSON.stringify(review));
  });

  test("the page's links are paths the Markdown preview opens at the line, not file: URIs, which it shows as text", async function () {
    const extension = await api();
    const file = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml');
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
    try {
      // An unsaved change, so that the page has a link whatever the branch.
      const text = editor.document.getText();
      const at = text.indexOf('type="java.lang.Integer"', text.indexOf('qualifier="years"'));
      await editor.edit((e) => e.replace(new vscode.Range(editor.document.positionAt(at), editor.document.positionAt(at + 'type="java.lang.Integer"'.length)), 'type="java.lang.String"'));
      const page = await extension.reviewTypeSystemChanges();
      assert.ok(page, 'no page');
      // git is first read two seconds after the server starts, and the page follows it. No git
      // or no base branch here: the server tests cover the page itself.
      if (!(await eventually(() => (page.getText().includes('Compared with `') ? true : undefined)))) {
        console.log(`Skipped: ${page.getText().split('\n').slice(0, 3).join(' | ')}`);
        return this.skip();
      }
      const link = await eventually(() => /\[Warranty\.years\]\((\/[^)]*shopcore-items\.xml#L(\d+))\)/.exec(page.getText()) ?? undefined);
      assert.ok(link, page.getText());
      assert.doesNotMatch(page.getText(), /\]\(file:/);
      assert.equal(link[1], `/hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml#L${link[2]}`);

      // What the preview does with a clicked link: its command for a clicked image goes the same way.
      if (!(await vscode.commands.getCommands(true)).includes('_markdown.openImage')) return;
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      await vscode.commands.executeCommand('_markdown.openImage', { resource: page.uri.toString(), imageSource: link[1] });
      const opened = await eventually(() => {
        const active = vscode.window.activeTextEditor;
        return active?.document.uri.fsPath === file ? active.selection.active.line + 1 : undefined;
      });
      assert.equal(opened, Number(link[2]), 'the link opens the file at its line');
    } finally {
      await vscode.window.showTextDocument(editor.document);
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });
});

/** The value once there is one, or undefined after ten seconds. */
async function eventually<T>(read: () => T | undefined): Promise<T | undefined> {
  for (let waited = 0; waited < 10_000; waited += 100) {
    const value = read();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 100));
  }
  return read();
}
