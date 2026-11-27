import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');
const shopcoreSpring = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-spring.xml');

async function openAt(file: string, needle: string, inside = 1) {
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document);
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found in ${file}`);
  return { document, position: document.positionAt(offset + inside) };
}

async function eventually<T>(probe: () => Promise<T | undefined> | T | undefined, what: string, timeoutMs = 10_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const targetOf = (l: vscode.Location | vscode.LocationLink) => ('targetUri' in l ? { uri: l.targetUri, range: l.targetRange } : l);

(isShop ? suite : suite.skip)('Interceptors on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);

  test('the hover of a type in items.xml lists its interceptors by kind', async () => {
    const at = await openAt(shopcoreItems, 'code="ShopProduct"', 7);
    const text = await eventually(async () => {
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.document.uri, at.position);
      const joined = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
      return joined.includes('**Interceptors**') ? joined : undefined;
    }, 'a hover with interceptors');
    assert.match(text, /- Prepare: `shopProductPrepareInterceptor`/);
    assert.match(text, /- Not run: `mandatoryAttributesValidator` \(validate\), replaced by `shopProductValidator`/);
  });

  test('Go to Definition from an interceptor mapping\'s typeCode lands on the type', async () => {
    const at = await openAt(shopcoreSpring, 'value="Warranty"', 8);
    const found = await eventually(async () => {
      const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', at.document.uri, at.position);
      return locations?.length ? locations.map(targetOf) : undefined;
    }, 'a definition from the typeCode');
    assert.equal(found[0]!.uri.fsPath, shopcoreItems);
    assert.equal(found[0]!.range.start.line, 31);
  });
});
