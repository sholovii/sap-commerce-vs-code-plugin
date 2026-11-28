import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const shopcore = path.join(hybris, 'bin/custom/shop/shopcore/resources');
const localizationEn = path.join(shopcore, 'localization/shopcore-locales_en.properties');
const items = path.join(shopcore, 'shopcore-items.xml');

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

const hoverText = (hovers: vscode.Hover[]) => hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
const targetOf = (l: vscode.Location | vscode.LocationLink) => ('targetUri' in l ? { uri: l.targetUri, range: l.targetRange } : l);

(isShop ? suite : suite.skip)('Type localization files on fixtures/shop', () => {
  suiteSetup(api);

  test('a key goes to its attribute in items.xml, and its hover shows the names in each language', async () => {
    const at = await openAt(localizationEn, 'type.Warranty.years.name', 15);
    const found = await eventually(async () => {
      const result = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', at.document.uri, at.position);
      return result?.length ? result.map(targetOf) : undefined;
    }, `a definition from a localization key (language ${at.document.languageId})`);
    assert.equal(found[0]!.uri.fsPath, items);
    assert.equal(found[0]!.range.start.line, 45);
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.document.uri, at.position);
    assert.match(hoverText(hovers), /Names: \[de\]\(.*\) Jahre · \[en\]\(.*\) Years/);
  });

  test('the hover of a type in items.xml shows its names', async () => {
    const at = await openAt(items, 'code="Warranty"', 7);
    const text = await eventually(async () => {
      const value = hoverText(await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.document.uri, at.position));
      return value.includes('Names:') ? value : undefined;
    }, 'the names in the hover of a type');
    assert.match(text, /Names: \[de\]\(.*\) Garantie · \[en\]\(.*\) Warranty/);
  });
});
