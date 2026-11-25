// Runs only in the smoke profile (HYBRIS_SMOKE_PROJECT), on a real project.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isFixture = root.includes(`${path.sep}fixtures${path.sep}`);

/** Blanks out XML comments, keeping offsets. */
const withoutComments = (text: string) => text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));

/** A custom items.xml with an `extends="…"` outside comments. */
function findCustomItemsXml(dir: string): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'gensrc', 'src', 'testsrc', 'web'].includes(entry.name)) {
      const found = findCustomItemsXml(full);
      if (found) return found;
    } else if (entry.name.endsWith('-items.xml') && dir.endsWith('resources') && withoutComments(readFileSync(full, 'utf8')).includes('extends="')) {
      return full;
    }
  }
  return undefined;
}

(isFixture ? suite.skip : suite)('Real project', () => {
  let api: HybrisExtensionApi;
  suiteSetup(async () => {
    api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
  });

  test('navigates from a custom items.xml into the platform', async () => {
    const hybris = api.layouts[0]!.hybrisDir;
    const file = findCustomItemsXml(path.join(hybris, 'bin', 'custom'));
    assert.ok(file, 'a custom items.xml exists');
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    const offset = withoutComments(document.getText()).indexOf('extends="');
    assert.ok(offset >= 0, 'the file has an extends attribute');
    const position = document.positionAt(offset + 'extends="'.length + 1);

    const started = Date.now();
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position);
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
    const hoverText = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    console.log(`    ${path.relative(hybris, file)}: definition ${path.relative(hybris, locations[0]?.uri.fsPath ?? '?')}, ${Date.now() - started} ms`);
    assert.ok(locations.length > 0, 'definition found');
    assert.match(hoverText, /\*\*\w+\*\*: item type/);
  });

  test('finds Product in the platform', async () => {
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'Product');
    const product = symbols.find((s) => s.name === 'Product');
    assert.ok(product?.location.uri.fsPath.endsWith('core-items.xml'));
  });

  test('shows the extension areas in the tree', () => {
    const labels = api.extensionTreeLabels();
    console.log(`    tree: ${labels.join(', ')}`);
    assert.ok(labels.some((l) => l.startsWith('Custom (')));
  });
});
