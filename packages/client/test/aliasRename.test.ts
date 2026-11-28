import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const shopcore = path.join(hybris, 'bin/custom/shop/shopcore');
const fxs = path.join(shopcore, 'resources/queries/warranties-by-type.fxs');
const script = path.join(shopcore, 'resources/scripts/warrantyCleanup.groovy');
const javaFile = path.join(shopcore, 'src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');

const at = (document: vscode.TextDocument, needle: string, inside = 1) => {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found`);
  return document.positionAt(offset + inside);
};

/** The text of the document with a rename's edits applied, without applying them. */
function withEdits(document: vscode.TextDocument, edit: vscode.WorkspaceEdit): string {
  const edits = edit.get(document.uri).sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
  let text = document.getText();
  for (const e of edits) text = text.slice(0, document.offsetAt(e.range.start)) + e.newText + text.slice(document.offsetAt(e.range.end));
  return text;
}

async function eventually<T>(probe: () => Promise<T | undefined>, what: string, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

(isShop ? suite : suite.skip)('Rename of FlexibleSearch aliases on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());
  teardown(() => vscode.commands.executeCommand('workbench.action.closeAllEditors'));

  test('renames an alias in a query file, and refuses elsewhere in the query', async () => {
    const document = await vscode.workspace.openTextDocument(fxs);
    const prepared = await vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string }>('vscode.prepareRename', document.uri, at(document, 'w:name'));
    assert.equal(prepared.placeholder, 'w');
    assert.equal(document.getText(prepared.range), 'w');
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, at(document, 'w JOIN', 0), 'warranty');
    assert.equal(withEdits(document, edit), document.getText().replace(/\bw\b/g, 'warranty'));
    await assert.rejects(Promise.resolve(vscode.commands.executeCommand('vscode.prepareRename', document.uri, at(document, '?type'))), /Only a table alias can be renamed here/);
    await assert.rejects(
      Promise.resolve(vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', document.uri, at(document, 'w JOIN', 0), 'p')),
      /would clash with the alias "p" of Product/,
    );
  });

  test('renames an alias in a Java string held whole over several literals', async () => {
    const document = await vscode.workspace.openTextDocument(javaFile);
    await vscode.window.showTextDocument(document);
    const query = [
      'package com.example.shop.core.warranty.impl;',
      '',
      'public class DefaultWarrantyService',
      '{',
      '	private static final String BY_PRODUCT = "SELECT {w.pk} FROM {" + WarrantyModel._TYPECODE + " AS w JOIN Product AS p ON {w.product} = {p.pk}} "',
      '			+ "WHERE {p.code} = ?code";',
      '}',
      '',
    ].join('\n');
    const replace = new vscode.WorkspaceEdit();
    replace.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), query);
    await vscode.workspace.applyEdit(replace);
    try {
      // The server takes the edit in a moment later.
      const prepared = await eventually(
        () => Promise.resolve(vscode.commands.executeCommand<{ range: vscode.Range; placeholder: string } | undefined>('vscode.prepareRename', document.uri, at(document, 'p.code'))),
        'the rename location in the Java string',
      );
      assert.equal(prepared.placeholder, 'p');
      const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, at(document, 'p.code'), 'prod');
      assert.equal(
        withEdits(document, edit),
        query.replace(' AS p ON', ' AS prod ON').replace('{p.pk}}', '{prod.pk}}').replace('{p.code}', '{prod.code}'),
      );
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('refuses the Groovy fixture script, whose query has an unknown part', async () => {
    const document = await vscode.workspace.openTextDocument(script);
    await assert.rejects(Promise.resolve(vscode.commands.executeCommand('vscode.prepareRename', document.uri, at(document, 'w.years'))), /Part of this query isn't known \(`prefix`\)/);
  });
});
