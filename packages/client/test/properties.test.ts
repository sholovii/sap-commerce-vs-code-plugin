import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const settingsJava = path.join(hybris, 'bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/WarrantyReminderSettings.java');
const shopcoreSpring = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-spring.xml');
const local = path.join(hybris, 'config/local.properties');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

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

(isShop ? suite : suite.skip)('Configuration properties on fixtures/shop', () => {
  suiteSetup(api);

  test('Go to Definition from Java and Spring XML lands on the definition that wins', async () => {
    const java = await openAt(settingsJava, '"shop.warranty.default.years"', 3);
    const fromJava = await eventually(async () => {
      const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', java.document.uri, java.position);
      return found?.length ? found.map(targetOf) : undefined;
    }, 'a definition from Java');
    assert.equal(fromJava[0]!.uri.fsPath, local);
    assert.equal(fromJava[0]!.range.start.line, 0);
    const spring = await openAt(shopcoreSpring, '${shop.warranty.reminder.days}', 4);
    const fromSpring = (await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', spring.document.uri, spring.position)).map(targetOf);
    assert.equal(path.basename(fromSpring[0]!.uri.fsPath), 'project.properties');
  });

  test('the hover of a key in local.properties shows the files that define it', async () => {
    const at = await openAt(local, 'shop.warranty.default.years');
    const hovers = await eventually(async () => {
      const found = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.document.uri, at.position);
      return found?.length ? found : undefined;
    }, `a hover in local.properties (language ${at.document.languageId})`);
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.match(text, /Defined 2 times, the last one wins/);
    assert.match(text, /\(wins\)/);
  });
});
