import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);
const gensrc = (p: string) => path.join(hybris, 'bin/platform/bootstrap/gensrc', p);

function positionOf(document: vscode.TextDocument, needle: string, inside = 1): vscode.Position {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found`);
  return document.positionAt(offset + inside);
}

(isShop ? suite : suite.skip)('Java navigation status on fixtures/shop', () => {
  test('tells that Red Hat Java is missing, or that the fixture has no setup', async () => {
    const api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    // The fixture profile disables other extensions; the Red Hat XML one has what .vscode-test holds.
    assert.equal(await api.javaNavigationState(), vscode.extensions.getExtension('redhat.java') ? 'not-set-up' : 'no-red-hat-java');
  });
});

(isShop ? suite : suite.skip)('Model classes from your own code on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('a Model class used in custom code goes to its generated class, without Red Hat Java', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java'));
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, positionOf(document, 'ProductModel source', 3));
    const files = found.map((l) => path.relative(hybris, ('targetUri' in l ? l.targetUri : l.uri).fsPath));
    assert.deepEqual(files, ['bin/platform/bootstrap/gensrc/de/hybris/platform/core/model/product/ProductModel.java']);
  });

  test('Go to items.xml or beans.xml opens the declaration of the class under the cursor', async () => {
    const document = await vscode.workspace.openTextDocument(gensrc('com/example/shop/core/model/ShopProductModel.java'));
    const editor = await vscode.window.showTextDocument(document);
    const position = positionOf(document, 'class ShopProductModel', 8);
    editor.selection = new vscode.Selection(position, position);
    await vscode.commands.executeCommand('hybris.java.goToDeclaration');
    assert.equal(path.basename(vscode.window.activeTextEditor!.document.uri.fsPath), 'shopcore-items.xml');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
