import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const isCustomOnly = root.endsWith(path.join('fixtures', 'custom-only'));
const hybris = path.join(root, 'hybris');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

/** Opens `file` and returns the position just inside the `nth` occurrence of `needle`. */
async function openAt(file: string, needle: string, nth = 0) {
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document);
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = document.getText().indexOf(needle, offset + 1);
  assert.ok(offset >= 0, `${needle} not found in ${file}`);
  return { document, position: document.positionAt(offset + 1) };
}

async function eventually<T>(probe: () => Promise<T | undefined>, what: string, timeoutMs = 5000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');

(isShop ? suite : suite.skip)('Navigation on fixtures/shop', () => {
  suiteSetup(api);

  test('go to definition from extends to the declaring items.xml', async () => {
    const { document, position } = await openAt(shopcoreItems, 'GenericItem');
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position);
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('core-items.xml')), JSON.stringify(locations));
  });

  test('hover shows the merged type', async () => {
    const { document, position } = await openAt(shopcoreItems, '"Product" autocreate');
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.match(text, /\*\*Product\*\*: item type/);
    assert.match(text, /warrantyYears/);
  });

  test('workspace symbols find types', async () => {
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'Warranty');
    assert.ok(symbols.some((s) => s.name === 'Warranty' && s.location.uri.fsPath === shopcoreItems));
  });

  test('extension names complete in extensioninfo.xml', async () => {
    const info = path.join(hybris, 'bin/custom/shop/shopfacades/extensioninfo.xml');
    const { document, position } = await openAt(info, 'shopcore');
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, position);
    assert.ok(list.items.some((i) => i.label === 'unusedservices'));
  });

  test('an unsaved edit in items.xml shows up in the index', async () => {
    const { document } = await openAt(shopcoreItems, 'code="Warranty"');
    const offset = document.getText().indexOf('code="Warranty"') + 'code="'.length;
    const range = new vscode.Range(document.positionAt(offset), document.positionAt(offset + 'Warranty'.length));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, range, 'Guarantee');
    await vscode.workspace.applyEdit(edit);
    try {
      const started = Date.now();
      await eventually(async () => {
        const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'Guarantee');
        return symbols.some((s) => s.name === 'Guarantee') ? true : undefined;
      }, 'the renamed type');
      console.log(`    edit indexed after ${Date.now() - started} ms`);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('the outline of items.xml and beans.xml uses type codes, qualifiers and bean names', async () => {
    const symbols = async (file: string) => {
      const document = await vscode.workspace.openTextDocument(file);
      return (await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri)) ?? [];
    };
    const items = await symbols(shopcoreItems);
    const warranty = items.find((s) => s.name === 'Item types')?.children.find((s) => s.name === 'Warranty')?.children[0];
    assert.equal(warranty?.detail, 'extends GenericItem · table Warranties');
    assert.ok(warranty?.children.some((s) => s.name === 'years'));
    const beans = await symbols(path.join(hybris, 'bin/custom/shop/shopfacades/resources/shopfacades-beans.xml'));
    assert.deepEqual(beans.map((s) => s.name), ['WarrantyData', 'ProductData', 'WarrantyBadge']);
  });

  test('the extensions tree groups extensions by area', async () => {
    assert.deepEqual((await api()).extensionTreeLabels(), ['Custom (5)', 'Modules (3)', 'Platform (2)']);
  });
});

(isCustomOnly ? suite : suite.skip)('Diagnostics on fixtures/custom-only', () => {
  test('missing SAP extensions are reported as information', async () => {
    await api();
    const file = vscode.Uri.file(path.join(root, 'core-customize/hybris/config/localextensions.xml'));
    const diagnostics = await eventually(async () => {
      const d = vscode.languages.getDiagnostics(file);
      return d.length ? d : undefined;
    }, 'diagnostics');
    assert.equal(diagnostics[0]?.severity, vscode.DiagnosticSeverity.Information);
    assert.match(diagnostics[0]!.message, /commercefacades/);
  });
});
