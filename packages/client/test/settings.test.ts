import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);

(isShop ? suite : suite.skip)('Check settings on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  /** Our problems for a document once `ready` holds for them, or after a few seconds. */
  async function problems(uri: vscode.Uri, ready: (d: vscode.Diagnostic[]) => boolean): Promise<vscode.Diagnostic[]> {
    const ours = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');
    for (let waited = 0; waited < 10_000 && !ready(ours()); waited += 100) await new Promise((r) => setTimeout(r, 100));
    return ours();
  }

  test('change the severity of a problem at once, offer quick fixes, and can turn it off', async () => {
    const key = 'hybris.checks.businessProcess.unknownNode';
    const settings = () => vscode.workspace.getConfiguration();
    const document = await vscode.workspace.openTextDocument(custom('shopcore/resources/shopcore/processes/warranty-process.xml'));
    const editor = await vscode.window.showTextDocument(document);
    const at = document.getText().indexOf('to="success"') + 'to="'.length;
    await editor.edit((b) => b.replace(new vscode.Range(document.positionAt(at), document.positionAt(at + 'success'.length)), 'sucess'));
    try {
      assert.equal((await problems(document.uri, (d) => d.length > 0))[0]?.severity, vscode.DiagnosticSeverity.Error);
      await settings().update(key, 'warning', vscode.ConfigurationTarget.Global);
      const warned = await problems(document.uri, (d) => d[0]?.severity === vscode.DiagnosticSeverity.Warning);
      assert.equal(warned[0]?.severity, vscode.DiagnosticSeverity.Warning);

      const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, warned[0]!.range);
      const titles = actions.map((a) => a.title);
      assert.ok(titles.includes(`Turn off this check (${key})`), titles.join(', '));
      assert.ok(titles.includes("Change this check's severity…"));

      await settings().update(key, 'off', vscode.ConfigurationTarget.Global);
      assert.deepEqual(await problems(document.uri, (d) => d.length === 0), []);
    } finally {
      await settings().update(key, undefined, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
  });
});

(isShop ? suite : suite.skip)('ImpEx formatting settings on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('Format Document follows them as soon as they change', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'impex', content: 'INSERT Warranty;code;years\n;a;1\n;bb;22\n' });
    const formatted = async () => {
      const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri, { tabSize: 4, insertSpaces: true });
      let text = document.getText();
      for (const edit of [...edits].sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start))) {
        text = text.slice(0, document.offsetAt(edit.range.start)) + edit.newText + text.slice(document.offsetAt(edit.range.end));
      }
      return text;
    };
    const key = 'hybris.impex.format.alignment';
    try {
      assert.equal(await formatted(), 'INSERT Warranty; code; years\n               ; a   ; 1\n               ; bb  ; 22\n');
      await vscode.workspace.getConfiguration().update(key, 'values', vscode.ConfigurationTarget.Global);
      let text = '';
      for (let i = 0; i < 50 && !text.startsWith('INSERT Warranty; code; years\n; a '); i++) {
        text = await formatted();
        if (!text.startsWith('INSERT Warranty; code; years\n; a ')) await new Promise((r) => setTimeout(r, 100));
      }
      assert.equal(text, 'INSERT Warranty; code; years\n; a ; 1\n; bb; 22\n');
    } finally {
      await vscode.workspace.getConfiguration().update(key, undefined, vscode.ConfigurationTarget.Global);
    }
  });
});

(isShop ? suite : suite.skip)('Problems of the whole project on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('lists the problems of closed ImpEx files when the scope asks for it, and clears them when it no longer does', async function () {
    this.timeout(60_000);
    const { writeFileSync, rmSync } = await import('node:fs');
    const file = custom('shopcore/resources/shopcore/import/zz-scope-test.impex');
    const uri = vscode.Uri.file(file);
    const ours = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');
    const wait = async (ready: () => boolean) => {
      for (let waited = 0; waited < 20_000 && !ready(); waited += 200) await new Promise((r) => setTimeout(r, 200));
    };
    const key = 'hybris.checks.scope';
    writeFileSync(file, 'INSERT Warranti;code\n;a\n');
    try {
      await vscode.workspace.getConfiguration().update(key, 'customExtensions', vscode.ConfigurationTarget.Global);
      await wait(() => ours().length > 0);
      assert.deepEqual(ours().map((d) => d.code), ['unknown-type']);
      await vscode.workspace.getConfiguration().update(key, undefined, vscode.ConfigurationTarget.Global);
      await wait(() => ours().length === 0);
      assert.deepEqual(ours(), []);
    } finally {
      await vscode.workspace.getConfiguration().update(key, undefined, vscode.ConfigurationTarget.Global);
      rmSync(file, { force: true });
    }
  });
});
