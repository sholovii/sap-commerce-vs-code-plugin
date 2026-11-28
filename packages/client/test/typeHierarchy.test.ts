import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { ItemTypeAtAnswer } from '@vscode-hybris/server/protocol';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const shopcore = (p: string) => path.join(hybris, 'bin/custom/shop/shopcore', p);
const gensrc = (p: string) => path.join(hybris, 'bin/platform/bootstrap/gensrc', p);

function positionOf(document: vscode.TextDocument, needle: string, inside = 1): vscode.Position {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found`);
  return document.positionAt(offset + inside);
}

/** The items VS Code's Type Hierarchy view starts from, once the server has registered its provider. */
async function prepare(uri: vscode.Uri, position: vscode.Position): Promise<vscode.TypeHierarchyItem[]> {
  const until = Date.now() + 10_000;
  for (;;) {
    const items = (await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.prepareTypeHierarchy', uri, position)) ?? [];
    if (items.length || Date.now() > until) return items;
    await new Promise((r) => setTimeout(r, 200));
  }
}

(isShop ? suite : suite.skip)('Type Hierarchy on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('the view starts from a type in items.xml and gives its supertypes and subtypes', async () => {
    const document = await vscode.workspace.openTextDocument(shopcore('resources/shopcore-items.xml'));
    const [product] = await prepare(document.uri, positionOf(document, '"Product" autocreate', 2));
    assert.ok(product, 'no item');
    assert.equal(product.name, 'Product');
    assert.equal(product.detail, 'core · extended in catalog, commerceservices, shopcore');
    assert.equal(path.basename(product.uri.fsPath), 'core-items.xml');
    const supertypes = await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.provideSupertypes', product);
    assert.deepEqual(supertypes.map((i) => i.name), ['GenericItem']);
    const subtypes = await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.provideSubtypes', product);
    assert.deepEqual(subtypes.map((i) => i.name), ['ShopProduct']);
  });

  test('the view starts from an ImpEx header and a query file', async () => {
    const impex = await vscode.workspace.openTextDocument(shopcore('resources/shopcore/import/sampledata-products.impex'));
    assert.deepEqual((await prepare(impex.uri, positionOf(impex, 'ShopProduct;code'))).map((i) => i.name), ['ShopProduct']);
    const query = await vscode.workspace.openTextDocument(shopcore('resources/queries/warranties-by-type.fxs'));
    assert.deepEqual((await prepare(query.uri, positionOf(query, 'Warranty AS w'))).map((i) => i.name), ['Warranty']);
  });

  test('Java gets no items of ours, and Show Item Type Hierarchy opens the view on the type of the Model class', async () => {
    const document = await vscode.workspace.openTextDocument(gensrc('com/example/shop/core/model/ShopProductModel.java'));
    const editor = await vscode.window.showTextDocument(document);
    const position = positionOf(document, 'class ShopProductModel', 8);
    // Red Hat Java's own Type Hierarchy stays the only one on Java files.
    const items = (await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.prepareTypeHierarchy', document.uri, position)) ?? [];
    assert.ok(!items.some((i) => i.name === 'ShopProduct' && i.uri.fsPath.endsWith('-items.xml')), JSON.stringify(items));

    editor.selection = new vscode.Selection(position, position);
    const answer = await vscode.commands.executeCommand<ItemTypeAtAnswer | undefined>('hybris.java.showItemTypeHierarchy');
    assert.equal(answer?.code, 'ShopProduct');
    // The Java editor stays; the view's item is the type's declaration in items.xml.
    assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, document.uri.fsPath);
    const location = vscode.Uri.parse(answer!.location.uri);
    assert.equal(path.basename(location.fsPath), 'shopcore-items.xml');
    const start = new vscode.Position(answer!.location.range.start.line, answer!.location.range.start.character);
    assert.deepEqual((await prepare(location, start)).map((i) => i.name), ['ShopProduct']);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
