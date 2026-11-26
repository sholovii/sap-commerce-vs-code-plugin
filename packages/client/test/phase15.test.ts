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

const ours = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');

(isShop ? suite : suite.skip)('Spring XML checks on fixtures/shop', () => {
  suiteSetup(async () => (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!);
  teardown(() => vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor'));

  test('report a reference to a bean no context has, with the closest names as fixes, while editing', async () => {
    const document = await vscode.workspace.openTextDocument(facadesSpring);
    const editor = await vscode.window.showTextDocument(document);
    // The fixture has no problems.
    assert.deepEqual(ours(document.uri), []);
    const at = document.getText().indexOf('</beans>');
    await editor.edit((e) => e.insert(document.positionAt(at), '<bean id="brokenExample" class="java.lang.Object"><property name="x" ref="warrantyServise"/></bean>\n'));
    const problem = await eventually(() => ours(document.uri).find((d) => d.message.includes('warrantyServise')), 'the unknown bean');
    assert.equal(problem.message, 'No Spring bean or alias "warrantyServise" in the core context');
    assert.equal(problem.severity, vscode.DiagnosticSeverity.Error);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, problem.range);
    assert.ok(actions.some((a) => a.title === 'Change to "warrantyService"'), actions.map((a) => a.title).join(', '));
  });

  test('report a bean class that is nowhere, with the class of the same name as the fix', async () => {
    const document = await vscode.workspace.openTextDocument(facadesSpring);
    const editor = await vscode.window.showTextDocument(document);
    const at = document.getText().indexOf('</beans>');
    await editor.edit((e) => e.insert(document.positionAt(at), '<bean id="movedExample" class="com.example.shop.facades.warranty.DefaultWarrantyFacade"/>\n'));
    const problem = await eventually(() => ours(document.uri).find((d) => d.code === 'unknown-class'), 'the unknown class');
    assert.equal(problem.message, 'No class "com.example.shop.facades.warranty.DefaultWarrantyFacade" in the project\'s sources, jars or generated classes');
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, problem.range);
    assert.ok(actions.some((a) => a.title === 'Change to "com.example.shop.facades.warranty.impl.DefaultWarrantyFacade"'), actions.map((a) => a.title).join(', '));
  });

  test('warn about a property no setter of the class takes', async () => {
    const document = await vscode.workspace.openTextDocument(facadesSpring);
    const editor = await vscode.window.showTextDocument(document);
    const at = document.getText().indexOf('</beans>');
    await editor.edit((e) => e.insert(document.positionAt(at), '<bean id="typoExample" class="com.example.shop.facades.warranty.impl.DefaultWarrantyFacade"><property name="warrantyServise" ref="warrantyService"/></bean>\n'));
    const problem = await eventually(() => ours(document.uri).find((d) => d.code === 'unknown-property'), 'the unknown property');
    assert.equal(problem.message, 'No setter for "warrantyServise" in com.example.shop.facades.warranty.impl.DefaultWarrantyFacade or its supertypes');
    assert.equal(problem.severity, vscode.DiagnosticSeverity.Warning);
    assert.equal(document.getText(problem.range), 'warrantyServise');
  });

  test('report a bean name used twice in one <beans> element', async () => {
    const document = await vscode.workspace.openTextDocument(facadesSpring);
    const editor = await vscode.window.showTextDocument(document);
    const at = document.getText().indexOf('</beans>');
    await editor.edit((e) => e.insert(document.positionAt(at), '<bean id="shopWarrantyPopulator" class="com.example.shop.facades.populators.WarrantyPopulator"/>\n'));
    const problem = await eventually(() => ours(document.uri).find((d) => d.code === 'duplicate-bean'), 'the duplicate');
    assert.match(problem.message, /^"shopWarrantyPopulator" is already a bean of this <beans> element \(line \d+\): Spring stops here when it starts$/);
    assert.equal(problem.severity, vscode.DiagnosticSeverity.Error);
  });
});
