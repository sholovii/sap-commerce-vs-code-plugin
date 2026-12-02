import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);
const gensrc = (p: string) => path.join(hybris, 'bin/platform/bootstrap/gensrc', p);

async function activate() {
  await vscode.extensions.getExtension('local.vscode-hybris')!.activate();
}

/** Position just inside the first occurrence of `needle` in `document`. */
function positionOf(document: vscode.TextDocument, needle: string, inside = 1): vscode.Position {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found`);
  return document.positionAt(offset + inside);
}

async function definitionFiles(uri: vscode.Uri, position: vscode.Position): Promise<string[]> {
  const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', uri, position);
  return locations.map((l) => path.relative(hybris, ('targetUri' in l ? l.targetUri : l.uri).fsPath));
}

(isShop ? suite : suite.skip)('Phase 2 on fixtures/shop', () => {
  suiteSetup(activate);

  test('Spring: a ref goes to the bean that wins', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopfacades/resources/shopfacades-spring.xml'));
    const files = await definitionFiles(document.uri, positionOf(document, 'ref="warrantyService"', 7));
    assert.deepEqual(files, ['bin/custom/shop/shopcore/resources/shopcore-spring.xml']);
  });

  test('Spring: the hover explains an overridden alias', async () => {
    const file = path.join(hybris, 'bin/modules/commerce-services/commerceservices/resources/commerceservices-spring.xml');
    const document = await vscode.workspace.openTextDocument(file);
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, positionOf(document, 'alias="commercePriceService"', 8));
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.match(text, /shopCommercePriceService/);
    assert.match(text, /Replaces alias in \[commerceservices\]/);
  });

  test('Java: @Resource goes to the bean', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java'));
    assert.deepEqual(await definitionFiles(document.uri, positionOf(document, 'flexibleSearchService")', 3)), ['bin/platform/ext/core/resources/core-spring.xml']);
  });

  test('code lenses link Model classes and items.xml both ways', async () => {
    const titles = async (file: string) => {
      const document = await vscode.workspace.openTextDocument(file);
      const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri, 100);
      return lenses.map((l) => l.command?.title ?? '');
    };
    assert.ok((await titles(gensrc('com/example/shop/core/model/WarrantyModel.java'))).includes('items.xml: shopcore, shopextras'));
    assert.ok((await titles(custom('shopcore/resources/shopcore-items.xml'))).includes('WarrantyModel.java'));
    assert.ok((await titles(custom('shopfacades/resources/shopfacades-beans.xml'))).includes('ProductData.java'));
  });

  test('injected fields and setters have a lens to their bean, which the setting turns off', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopcore/src/com/example/shop/core/warranty/impl/WarrantyReminderJob.java'));
    const titles = async () => ((await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri, 100)) ?? []).map((l) => l.command?.title ?? '');
    const all = [
      'Spring bean: warrantyReminderJob',
      'Spring bean: defaultWarrantyService',
      'Spring bean: warrantyNotifier',
      'Spring bean: warrantyReminderSettings',
      // By type: no bean has the field's name; the bean of the other field's name is of another class.
      'Spring bean: defaultWarrantyService',
      'Spring bean: warrantyNotifier',
      'Spring bean: defaultWarrantyChecks',
      'Spring bean: warrantyChannels',
    ];
    // The first answer may come by name only, while the beans by type are read: asked again until they are.
    let first = await titles();
    for (let i = 0; i < 20 && first.length < all.length; i++) {
      await new Promise((r) => setTimeout(r, 100));
      first = await titles();
    }
    assert.deepEqual(first, all);
    const key = 'hybris.java.injectedBeanLens';
    try {
      await vscode.workspace.getConfiguration().update(key, false, vscode.ConfigurationTarget.Global);
      // The client sends the change on its own time: asked again until it has arrived.
      let shown = await titles();
      for (let i = 0; i < 20 && shown.length > 1; i++) {
        await new Promise((r) => setTimeout(r, 100));
        shown = await titles();
      }
      assert.deepEqual(shown, ['Spring bean: warrantyReminderJob']);
    } finally {
      await vscode.workspace.getConfiguration().update(key, undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('the location command opens a single target', async () => {
    const target = vscode.Uri.file(gensrc('com/example/shop/core/model/WarrantyModel.java'));
    const range = { start: { line: 5, character: 0 }, end: { line: 5, character: 0 } };
    await vscode.commands.executeCommand('hybris.showLocations', target.toString(), range.start, [{ uri: target.toString(), range }]);
    assert.equal(vscode.window.activeTextEditor?.document.uri.fsPath, target.fsPath);
  });

  test('Ctrl+T finds Spring beans and DTO beans', async () => {
    const names = async (query: string) =>
      (await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', query)).map((s) => s.name);
    assert.ok((await names('shopCommercePriceService')).includes('shopCommercePriceService'));
    assert.ok((await names('WarrantyData')).includes('WarrantyData'));
  });

  test('navigation works in documents of diff and PR views', async () => {
    const file = custom('shopcore/resources/shopcore-items.xml');
    const provider = vscode.workspace.registerTextDocumentContentProvider('hybris-test', {
      provideTextDocumentContent: () => readFileSync(file, 'utf8'),
    });
    try {
      // Like a git: diff side (absolute path) and a PR view (path relative to the repository).
      for (const uri of [
        vscode.Uri.from({ scheme: 'hybris-test', path: vscode.Uri.file(file).path, query: 'ref=HEAD~1' }),
        vscode.Uri.from({ scheme: 'hybris-test', path: `/${path.relative(root, file).split(path.sep).join('/')}` }),
      ]) {
        const document = await vscode.workspace.openTextDocument(uri);
        await vscode.languages.setTextDocumentLanguage(document, 'xml');
        const files = await definitionFiles(document.uri, positionOf(document, 'GenericItem'));
        assert.deepEqual(files, ['bin/platform/ext/core/resources/core-items.xml'], uri.toString());
      }
    } finally {
      provider.dispose();
    }
  });
});
