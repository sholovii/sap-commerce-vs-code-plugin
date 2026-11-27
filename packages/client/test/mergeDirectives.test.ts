import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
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

async function hoverWith(file: string, needle: string, inside: number, heading: string): Promise<string> {
  const at = await openAt(file, needle, inside);
  return eventually(async () => {
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.document.uri, at.position);
    const joined = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    return joined.includes(heading) ? joined : undefined;
  }, `a hover with ${heading}`);
}

(isShop ? suite : suite.skip)('Merge directives on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);

  test('the hover of a list lists what directives added, with links to them', async () => {
    const text = await hoverWith(shopcoreSpring, 'id="defaultWarrantyChecks"', 5, '**Merged by list merge directives**');
    assert.match(text, /2\. \[`shopProductPrepareInterceptor`\]\(file:[^)]+shopcore-spring\.xml#L\d+\) \(added by \[shopcore\]\([^)]+shopcore-spring\.xml#L\d+\), moved in front of `productCodePrepareInterceptor`\)/);
    assert.match(text, /\*\*Order not certain:\*\*/);
  });

  test('the hover on a name in a directive\'s depends-on says what the directive adds', async () => {
    const text = await hoverWith(shopcoreSpring, 'depends-on="warrantyNotifier"', 13, '**List merge directive**');
    assert.match(text, /adds "sms" to the property `channels` of:/);
  });
});
