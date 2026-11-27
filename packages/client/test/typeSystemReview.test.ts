import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

// The fixture is in this repository's own git repository, so what the page says depends on the
// branch it's run on; the server tests cover the comparison in a repository of their own.
(isShop ? suite : suite.skip)('Review Type System Changes on fixtures/shop', () => {
  test('opens a Markdown page with the review (no file: a document of its own scheme), and the server info says where it stands', async () => {
    const extension = await api();
    const document = await extension.reviewTypeSystemChanges();
    assert.ok(document, 'no page');
    assert.equal(document.uri.scheme, 'hybris-review');
    assert.equal(document.languageId, 'markdown');
    assert.match(document.getText(), /^# Type system changes against the base branch\n/);
    assert.match(document.getText(), /Compared with `|Not available: /);
    const review = (await extension.serverInfo()).projects[0]?.review;
    assert.ok(review && ['ready', 'off', 'reading'].includes(review.state), JSON.stringify(review));
  });
});
