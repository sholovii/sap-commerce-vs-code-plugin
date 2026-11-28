import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const importDir = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore/import');
const warranties = path.join(importDir, 'essentialdata-warranties.impex');
const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

async function openAt(file: string, needle: string) {
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document);
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found in ${file}`);
  return { document, position: document.positionAt(offset + 1) };
}

async function eventually<T>(probe: () => Promise<T | undefined> | T | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

(isShop ? suite : suite.skip)('ImpEx on fixtures/shop', () => {
  suiteSetup(api);

  test('reports problems in an unsaved ImpEx document, with unused macros faded', async () => {
    const document = await vscode.workspace.openTextDocument({
      language: 'impex',
      content: '$unused=1\nINSERT_UPDATE Warranty;code[unique=true];colour\n',
    });
    await vscode.window.showTextDocument(document);
    const diagnostics = await eventually(() => {
      const found = vscode.languages.getDiagnostics(document.uri);
      return found.length >= 2 ? found : undefined;
    }, 'ImpEx diagnostics');
    const unknown = diagnostics.find((d) => d.code === 'unknown-attribute');
    assert.equal(unknown?.severity, vscode.DiagnosticSeverity.Error);
    assert.equal(document.getText(unknown!.range), 'colour');
    const unused = diagnostics.find((d) => d.code === 'unused-macro');
    assert.equal(unused?.severity, vscode.DiagnosticSeverity.Hint);
    assert.deepEqual(unused?.tags, [vscode.DiagnosticTag.Unnecessary]);
  });

  test('reports a value that the enum of the column does not have', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'impex', content: 'INSERT_UPDATE Warranty;code[unique=true];type(code)\n;w1;STANDARD\n;w2;GOLD\n' });
    await vscode.window.showTextDocument(document);
    const diagnostics = await eventually(() => {
      const found = vscode.languages.getDiagnostics(document.uri).filter((d) => d.code === 'unknown-enum-value');
      return found.length ? found : undefined;
    }, 'the enum value problem');
    assert.deepEqual(diagnostics.map((d) => document.getText(d.range)), ['GOLD']);
  });

  test('goes from a header type to items.xml', async () => {
    const { document, position } = await openAt(warranties, 'Warranty;code');
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position);
    assert.deepEqual(
      locations.map((l) => l.uri.fsPath),
      [shopcoreItems],
    );
  });

  test('finds ImpEx usages of an attribute from items.xml', async () => {
    const { document, position } = await openAt(shopcoreItems, 'qualifier="refurbished"');
    const shifted = position.translate(0, 'qualifier="'.length);
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, shifted);
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('sampledata-products.impex')), JSON.stringify(locations.map((l) => l.uri.fsPath)));
  });

  test('formats a block, aligning the separators', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'impex', content: 'INSERT Warranty;code;years\n;a;1\n;bbb;22\n' });
    await vscode.window.showTextDocument(document);
    const edits = await eventually(
      async () => {
        const found = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri, { tabSize: 2, insertSpaces: true });
        return found?.length ? found : undefined;
      },
      'formatting edits',
    );
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.set(document.uri, edits);
    await vscode.workspace.applyEdit(workspaceEdit);
    assert.equal(document.getText(), 'INSERT Warranty; code; years\n               ; a   ; 1\n               ; bbb ; 22\n');
  });

  test('opens the FlexibleSearch query of a data row', async () => {
    const products = path.join(importDir, 'sampledata-products.impex');
    const { position } = await openAt(products, ';P-1001');
    vscode.window.activeTextEditor!.selection = new vscode.Selection(position, position);
    await vscode.commands.executeCommand('hybris.impex.rowToFlexibleSearch');
    const query = await eventually(() => {
      const editor = vscode.window.activeTextEditor;
      return editor?.document.languageId === 'flexiblesearch' ? editor.document.getText() : undefined;
    }, 'the query editor');
    assert.match(query, /^SELECT \{pk\} FROM \{ShopProduct\}\nWHERE \{code\} = 'P-1001'/);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });

  test('moves, inserts and removes a column, the cursor following it, and says why when it cannot', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'impex', content: 'INSERT Warranty;code;years\n;a;1\n;b;"two;\nlines"\n' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 17, 0, 17);
    assert.equal(await vscode.commands.executeCommand('hybris.impex.moveColumnRight'), true);
    assert.equal(document.getText(), 'INSERT Warranty;years;code\n;1;a\n;"two;\nlines";b\n');
    assert.deepEqual([editor.selection.active.line, editor.selection.active.character], [0, 22]);
    assert.equal(await vscode.commands.executeCommand('hybris.impex.moveColumnRight'), 'This is the last column already.');
    assert.equal(await vscode.commands.executeCommand('hybris.impex.insertColumn'), true);
    assert.equal(document.getText(), 'INSERT Warranty;years;code;\n;1;a\n;"two;\nlines";b\n');
    assert.equal(await vscode.commands.executeCommand('hybris.impex.removeColumn'), true);
    // One undo step each.
    await vscode.commands.executeCommand('undo');
    await vscode.commands.executeCommand('undo');
    await vscode.commands.executeCommand('undo');
    assert.equal(document.getText(), 'INSERT Warranty;code;years\n;a;1\n;b;"two;\nlines"\n');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });

  test('highlights script lines in their language, with VS Code\'s grammars', async () => {
    const scripts = vscode.Uri.file(path.join(importDir, 'sampledata-scripts.impex'));
    await vscode.window.showTextDocument(scripts);
    const tokens = await vscode.commands.executeCommand<{ c: string; t: string }[]>('_workbench.captureSyntaxTokens', scripts);
    const scopes = (text: string) => tokens.find((t) => t.c.trim() === text)?.t ?? '';
    assert.match(scopes('if'), /meta\.embedded\.line\.groovy .*keyword\.control\.groovy/);
    assert.match(scopes('def'), /meta\.embedded\.block\.groovy/);
    assert.match(scopes('getBoolean'), /meta\.embedded\.line\.beanshell .*\.java/);
    assert.match(scopes('JavaScript runs too'), /meta\.embedded\.line\.javascript .*string\.quoted\.single\.js/);
    // The rows after a script are ImpEx again.
    assert.doesNotMatch(scopes('scripted-2'), /meta\.embedded/);
    assert.doesNotMatch(scopes('scripted-3'), /meta\.embedded/);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  test('completes attributes after ;', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'impex', content: 'INSERT_UPDATE Warranty;' });
    await vscode.window.showTextDocument(document);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(0, 23));
    const labels = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    for (const expected of ['code', 'years', 'product']) assert.ok(labels.includes(expected), labels.join(', '));
  });
});
