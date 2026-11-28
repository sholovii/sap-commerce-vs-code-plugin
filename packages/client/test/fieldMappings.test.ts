import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const mappings = path.join(root, 'hybris/bin/custom/shop/shopocc/web/webroot/WEB-INF/config/v2/dto-level-mappings-v2-spring.xml');

async function eventually<T>(probe: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 15000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

const ours = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');

async function open() {
  const document = await vscode.workspace.openTextDocument(mappings);
  const editor = await vscode.window.showTextDocument(document);
  const at = (needle: string, inside: number) => {
    const offset = document.getText().indexOf(needle);
    assert.ok(offset >= 0, `${needle} not found`);
    return document.positionAt(offset + inside);
  };
  return { document, editor, at };
}

(isShop ? suite : suite.skip)('OCC field-level mappings on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);
  teardown(() => vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor'));

  test('a field\'s hover links to its property in beans.xml, and Go to Definition goes there', async () => {
    const { document, at } = await open();
    const position = at('BASIC,years,type', 7);
    const text = await eventually(async () => {
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
      const joined = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
      return joined.includes('WarrantyWsDTO.years') ? joined : undefined;
    }, 'the hover of a field');
    assert.match(text, /Declared in \[shopocc\]\(file:[^)]+shopocc-beans\.xml#L\d+\)/);
    const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
    const uri = locations.map((l) => ('uri' in l ? l.uri : l.targetUri))[0];
    assert.ok(uri?.fsPath.endsWith('shopocc-beans.xml'), String(uri));
  });

  test('a value completes with the fields and levels of the DTO in the parentheses', async () => {
    const { document, at } = await open();
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, at('warranties(BASIC,years)', 17));
    const labels = list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
    for (const expected of ['code', 'name', 'years', 'type', 'BASIC', 'DEFAULT', 'FULL']) assert.ok(labels.includes(expected), `${expected} in ${labels.join(', ')}`);
  });

  test('report a field the DTO lacks while editing, with the closest fields as fixes', async () => {
    const { document, editor, at } = await open();
    assert.deepEqual(ours(document.uri), []);
    const start = at('BASIC,years,type', 6);
    await editor.edit((e) => e.replace(new vscode.Range(start, start.translate(0, 5)), 'yeers'));
    const problem = await eventually(() => ours(document.uri).find((d) => d.code === 'unknown-field'), 'the unknown field');
    assert.match(problem.message, /^No field "yeers" in WarrantyWsDTO or its superclasses: /);
    assert.equal(problem.severity, vscode.DiagnosticSeverity.Warning);
    assert.equal(document.getText(problem.range), 'yeers');
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, problem.range);
    assert.ok(actions.some((a) => a.title === 'Change to "years"'), actions.map((a) => a.title).join(', '));
  });
});
