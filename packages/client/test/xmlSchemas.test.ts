import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const enabled = root.endsWith(path.join('fixtures', 'shop')) && Boolean(vscode.extensions.getExtension('redhat.vscode-xml'));
const shopcoreItems = path.join(root, 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml');
const shopWidgets = path.join(root, 'hybris/bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml');

async function eventually<T>(probe: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 30000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** A `<bogus/>` at the top of a widgets file is reported with the elements the fixture's schema expects there. */
async function expectSchemaError(document: vscode.TextDocument): Promise<void> {
  const open = /<widgets[^>]*>/.exec(document.getText())!;
  const edit = new vscode.WorkspaceEdit();
  edit.insert(document.uri, document.positionAt(open.index + open[0].length), '<bogus/>');
  await vscode.workspace.applyEdit(edit);
  try {
    let seen: string[] = [];
    const found = await eventually(() => {
      seen = vscode.languages.getDiagnostics(document.uri).map((d) => d.message.replace(/\s+/g, ' '));
      return seen.find((m) => /bogus/.test(m) && /fixture-note/.test(m));
    }, `a schema error for <bogus/> in ${path.basename(document.uri.fsPath)} naming fixture-note`).catch((error: Error) => {
      throw new Error(`${error.message}; last problems: ${seen.join(' | ')}`);
    });
    console.log(`    ${path.basename(document.uri.fsPath)}: ${found}`);
    const others = vscode.languages.getDiagnostics(document.uri).filter((d) => !/bogus/.test(d.message));
    assert.deepEqual(others.map((d) => d.message), [], 'no other problems in the fixture file');
  } finally {
    await vscode.commands.executeCommand('workbench.action.files.revert');
  }
}

/** Completion at the top of a widgets file offers the schema's elements, fixture-note among them, which the file doesn't use. */
async function expectSchemaCompletion(document: vscode.TextDocument): Promise<void> {
  const end = document.getText().indexOf('</widgets>');
  const insert = new vscode.WorkspaceEdit();
  insert.insert(document.uri, document.positionAt(end), '<');
  await vscode.workspace.applyEdit(insert);
  try {
    let seen: string[] = [];
    await eventually(async () => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, document.positionAt(end + 1), '<');
      seen = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
      return seen.some((n) => n.includes('fixture-note')) && seen.some((n) => n.includes('widget-extension')) ? seen : undefined;
    }, 'schema completion in a widgets file').catch((error: Error) => {
      throw new Error(`${error.message}; last offered: ${seen.join(', ')}`);
    });
  } finally {
    await vscode.commands.executeCommand('workbench.action.files.revert');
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

  test('widgets files get the schema in the Backoffice\'s cockpit jar: by a catalog where they name it by URL, by their name where they don\'t', async () => {
    const api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    const document = await vscode.workspace.openTextDocument(shopWidgets);
    await vscode.window.showTextDocument(document);
    assert.equal(document.languageId, 'xml');
    assert.match(document.getText(), /xsi:noNamespaceSchemaLocation="http:\/\/www\.hybris\.com\/schema\/cockpitng\/widgets\.xsd"/);
    const schema = await api.widgetsSchema;
    assert.equal(schema.associations, 4);
    assert.ok(schema.catalog, 'a catalog was given to Red Hat XML');
    const catalog = readFileSync(schema.catalog, 'utf8');
    assert.match(catalog, /<system systemId="http:\/\/www\.hybris\.com\/schema\/cockpitng\/widgets\.xsd" uri="jar:file:\/\/\/.*cockpitcore-fixture\.jar!\/schemas\/widgets\.xsd"\/>/);
    const names = await eventually(async () => {
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
      const top = (symbols ?? []).map((s) => s.name);
      return top.includes('mainSlot') && !top.includes('widgets') ? top : undefined;
    }, 'our widgets outline alone');
    assert.deepEqual(names.slice(0, 3), ['shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml', 'mainSlot', 'editorArea']);

    // Only the fixture's schema knows fixture-note: no schema, or another one, can't name it.
    await expectSchemaError(document);
    await expectSchemaCompletion(document);
    // The Backoffice's own file names no schema: it gets it by the association.
    const main = await vscode.workspace.openTextDocument(path.join(root, 'hybris/bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets.xml'));
    await vscode.window.showTextDocument(main);
    assert.doesNotMatch(main.getText(), /schemaLocation/);
    await expectSchemaError(main);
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
