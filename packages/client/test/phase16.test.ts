import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const facadesSpring = path.join(root, 'hybris/bin/custom/shop/shopfacades/resources/shopfacades-spring.xml');

async function eventually<T>(probe: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 15000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

(isShop ? suite : suite.skip)('Spring XML inside jars on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);

  test('a bean declared in a jar\'s Spring XML opens there, read-only', async () => {
    const document = await vscode.workspace.openTextDocument(facadesSpring);
    const position = document.positionAt(document.getText().indexOf('name="sampleJarFormatter"') + 'name="'.length + 2);
    // The jars are read after the project loads.
    const target = await eventually(async () => {
      const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
      const first = found?.[0];
      const uri = first && ('targetUri' in first ? first.targetUri : first.uri);
      return uri?.scheme === 'hybris-jar' ? uri : undefined;
    }, 'the definition in the jar');
    assert.match(target.path, /commercefacadesserver\.jar!\/META-INF\/commercefacades-jar-spring\.xml$/);
    const inJar = await vscode.workspace.openTextDocument(target);
    assert.ok(inJar.getText().includes('<bean id="sampleJarFormatter"'), inJar.getText().slice(0, 200));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.match(text, /commercefacadesserver\.jar/);
  });
});

(isShop ? suite : suite.skip)('Read-only views of a Java file on fixtures/shop', () => {
  test('Go to Definition and hover are answered from the working copy, by line', async () => {
    await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate();
    const file = path.join(root, 'hybris/bin/custom/shop/shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java');
    // Like Git's view of the index: another scheme, the same path, the text a little different.
    const registration = vscode.workspace.registerTextDocumentContentProvider('hybris-test-view', {
      provideTextDocumentContent: async (uri) => `// A view of ${path.basename(uri.path)}\n${(await vscode.workspace.openTextDocument(file)).getText()}`,
    });
    try {
      const view = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'hybris-test-view', path: vscode.Uri.file(file).path }));
      assert.equal(view.languageId, 'java');
      const position = view.positionAt(view.getText().indexOf('final ProductModel source') + 'final '.length + 3);
      const found = await eventually(async () => {
        const result = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', view.uri, position);
        return result?.length ? result : undefined;
      }, 'the definition from the working copy');
      const target = 'targetUri' in found[0]! ? found[0].targetUri : found[0]!.uri;
      assert.match(target.path, /bootstrap\/gensrc\/de\/hybris\/platform\/core\/model\/product\/ProductModel\.java$/);
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', view.uri, position);
      const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
      assert.match(text, /Product/);
    } finally {
      registration.dispose();
    }
  });
});
