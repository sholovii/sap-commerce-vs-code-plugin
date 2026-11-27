import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);
const processFile = custom('shopcore/resources/shopcore/processes/warranty-process.xml');

function positionOf(document: vscode.TextDocument, needle: string, inside = 1): vscode.Position {
  const offset = document.getText().indexOf(needle);
  assert.ok(offset >= 0, `${needle} not found`);
  return document.positionAt(offset + inside);
}

async function definitions(uri: vscode.Uri, position: vscode.Position): Promise<{ file: string; line: number }[]> {
  const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', uri, position);
  return locations.map((l) => ('targetUri' in l ? { file: l.targetUri.fsPath, line: l.targetRange.start.line } : { file: l.uri.fsPath, line: l.range.start.line })).map((l) => ({ ...l, file: path.relative(hybris, l.file) }));
}

/** Our diagnostics for a document once `ready` holds for them, or after a few seconds. */
async function diagnostics(uri: vscode.Uri, ready: (d: vscode.Diagnostic[]) => boolean): Promise<vscode.Diagnostic[]> {
  const ours = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');
  for (let waited = 0; waited < 10_000 && !ready(ours()); waited += 100) await new Promise((r) => setTimeout(r, 100));
  return ours();
}

(isShop ? suite : suite.skip)('Business processes and component scanning on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('a transition goes to its node, an action bean to the class the component scan found', async () => {
    const document = await vscode.workspace.openTextDocument(processFile);
    const [node] = await definitions(document.uri, positionOf(document, 'to="waitForExpiry"', 5));
    assert.equal(node?.line, document.positionAt(document.getText().indexOf('id="waitForExpiry"')).line);
    assert.deepEqual(await definitions(document.uri, positionOf(document, 'bean="checkWarrantyAction"', 7)), [
      { file: 'bin/custom/shop/shopcore/src/com/example/shop/core/process/actions/CheckWarrantyAction.java', line: 6 },
    ]);
  });

  test('an unknown node is reported while the file is open, and the report goes away when fixed', async () => {
    const document = await vscode.workspace.openTextDocument(processFile);
    const editor = await vscode.window.showTextDocument(document);
    assert.deepEqual(await diagnostics(document.uri, (d) => d.length === 0), []);
    const at = document.getText().indexOf('to="success"') + 'to="'.length;
    await editor.edit((b) => b.replace(new vscode.Range(document.positionAt(at), document.positionAt(at + 'success'.length)), 'sucess'));
    try {
      const reported = await diagnostics(document.uri, (d) => d.length > 0);
      assert.deepEqual(reported.map((d) => d.message), ['No node "sucess" in this process']);
      assert.equal(reported[0]!.severity, vscode.DiagnosticSeverity.Error);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    }
  });

  test("the servlet XML a configuration class imports is read in the web module's context", async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopocc/web/webroot/WEB-INF/config/v2/shopocc-v2-servlet.xml'));
    assert.deepEqual((await definitions(document.uri, positionOf(document, 'name="warrantyFacade"', 7))).map((d) => d.file), [
      'bin/custom/shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml',
    ]);
  });

  test('a bean of a compiled class names its jar in the hover', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopfacades/resources/shopfacades-spring.xml'));
    const position = positionOf(document, 'name="sampleWarrantyHelper"', 7);
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, position);
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    assert.match(text, /`commercefacadesserver\.jar` of commercefacades \(compiled, no source\)/);
    // Without the Java extension there's nowhere to go: never into the jar file itself.
    assert.deepEqual(await definitions(document.uri, position), []);
  });

  test('a Spring alias goes to a controller the web context scans', async () => {
    const document = await vscode.workspace.openTextDocument(custom('shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml'));
    assert.deepEqual((await definitions(document.uri, positionOf(document, 'name="warrantyPageController"', 7))).map((d) => d.file), [
      'bin/custom/shop/shopocc/web/src/com/example/shop/occ/controllers/pages/WarrantyPageController.java',
    ]);
  });
});
