import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const fxs = path.join(hybris, 'bin/custom/shop/shopcore/resources/queries/warranties-by-type.fxs');
const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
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

async function untitled(language: string, content: string): Promise<vscode.TextDocument> {
  const document = await vscode.workspace.openTextDocument({ language, content });
  await vscode.window.showTextDocument(document);
  return document;
}

const labels = (list: vscode.CompletionList) => list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));

(isShop ? suite : suite.skip)('FlexibleSearch and Polyglot Query on fixtures/shop', () => {
  suiteSetup(api);

  test('reports an unknown alias and attribute in an unsaved query', async () => {
    const document = await untitled('flexiblesearch', 'SELECT {x.code}, {w.colour} FROM {Warranty AS w}');
    const diagnostics = await eventually(() => {
      const found = vscode.languages.getDiagnostics(document.uri);
      return found.length >= 2 ? found : undefined;
    }, 'FlexibleSearch diagnostics');
    assert.deepEqual(diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`).sort(), ['unknown-alias x', 'unknown-attribute colour']);
  });

  test('goes from a type in FROM to items.xml', async () => {
    const document = await vscode.workspace.openTextDocument(fxs);
    await vscode.window.showTextDocument(document);
    const position = document.positionAt(document.getText().indexOf('Warranty AS') + 1);
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position);
    assert.deepEqual(
      locations.map((l) => l.uri.fsPath),
      [shopcoreItems],
    );
  });

  test('completes the attributes of an alias', async () => {
    const document = await untitled('flexiblesearch', 'SELECT {w.} FROM {Warranty AS w}');
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(0, 10));
    for (const expected of ['code', 'years', 'product']) assert.ok(labels(list).includes(expected), labels(list).join(', '));
  });

  test('formats a query', async () => {
    const document = await untitled('flexiblesearch', 'select {pk} from {Warranty} where {code} = ?c');
    const edits = await eventually(async () => {
      const found = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri, { tabSize: 2, insertSpaces: true });
      return found?.length ? found : undefined;
    }, 'formatting edits');
    const edit = new vscode.WorkspaceEdit();
    edit.set(document.uri, edits);
    await vscode.workspace.applyEdit(edit);
    assert.equal(document.getText(), 'SELECT {pk}\nFROM {Warranty}\nWHERE {code} = ?c');
  });

  test('checks, navigates and completes queries in Java strings', async () => {
    const dao = path.join(hybris, 'bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');
    const document = await vscode.workspace.openTextDocument(dao);
    await vscode.window.showTextDocument(document);
    const anchor = document.positionAt(document.getText().indexOf('\t@Resource'));
    const added =
      '\tprivate static final String CHECK = "SELECT {w.code} FROM {" + WarrantyModel._TYPECODE + " AS w} WHERE {w.colour} IS NULL";\n' +
      '\tprivate static final String PARTIAL = "SELECT {w.} FROM {Warranty AS w}";\n';
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, anchor, added);
    await vscode.workspace.applyEdit(edit);
    try {
      const diagnostics = await eventually(() => {
        const found = vscode.languages.getDiagnostics(document.uri).filter((d) => d.source === 'SAP Commerce');
        return found.length ? found : undefined;
      }, 'diagnostics in the Java file');
      // {w.} is there for completion, and is reported too.
      assert.deepEqual(diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`).sort(), ['syntax {w.}', 'unknown-attribute colour']);

      const text = document.getText();
      const code = document.positionAt(text.indexOf('w.code}') + 3);
      const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, code);
      assert.ok(locations.some((l) => l.uri.fsPath === shopcoreItems), JSON.stringify(locations.map((l) => l.uri.fsPath)));

      const cursor = document.positionAt(text.indexOf('{w.}') + 3);
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, cursor);
      for (const expected of ['code', 'years']) assert.ok(labels(list).includes(expected), labels(list).join(', '));
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('checks a Polyglot query and completes its attributes', async () => {
    const document = await untitled('polyglotquery', "GET {Warranty} WHERE {code} = 'w1' AND {}");
    const diagnostics = await eventually(() => {
      const found = vscode.languages.getDiagnostics(document.uri);
      return found.length ? found : undefined;
    }, 'Polyglot diagnostics');
    assert.ok(diagnostics.some((d) => d.code === 'polyglot-unsupported'), JSON.stringify(diagnostics.map((d) => d.code)));
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(0, 40));
    assert.ok(labels(list).includes('years'), labels(list).join(', '));
  });
});
