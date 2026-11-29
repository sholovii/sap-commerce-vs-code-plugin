// Screenshots for the README, of the synthetic fixture (fixtures/shop) only, never a real project:
// each scene opens files, makes its problems in the editor without saving, and captures this
// VS Code window alone (macOS: screencapture -l with the window scripts/window-id.js finds), then
// reverts. Run with HYBRIS_SCREENSHOTS set to the output folder (the `screenshots` profile).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const repository = path.resolve(__dirname, '../../../..');
// Relative to the repository (npm run screenshots writes into packages/client/images/screenshots).
const out = process.env.HYBRIS_SCREENSHOTS ? path.resolve(repository, process.env.HYBRIS_SCREENSHOTS) : undefined;
const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const custom = (p: string) => path.join(root, 'hybris/bin/custom/shop', p);
const windowIdScript = path.join(repository, 'scripts/window-id.js');

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function eventually<T>(probe: () => T | undefined | Promise<T | undefined>, what: string, timeoutMs = 20000): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await pause(200);
  }
}

/** This process and its parents: the VS Code window is one of theirs. */
function ancestors(): string[] {
  const pids = [String(process.pid)];
  let pid = process.ppid;
  for (let i = 0; i < 6 && pid > 1; i++) {
    pids.push(String(pid));
    pid = Number(execFileSync('ps', ['-o', 'ppid=', '-p', String(pid)]).toString().trim());
  }
  return pids;
}

/** The VS Code app this runs in (not your own VS Code): brought to the front, hovers and suggestions show only in the active window. */
const app = /^(.*?\.app)\//.exec(process.execPath)?.[1];

async function toFront(): Promise<void> {
  if (app) execFileSync('open', ['-a', app]);
  await pause(500);
}

async function capture(name: string): Promise<void> {
  await vscode.commands.executeCommand('notifications.clearAll');
  await pause(300);
  const id = execFileSync('osascript', ['-l', 'JavaScript', windowIdScript, ...ancestors()]).toString().trim();
  if (!id) throw new Error('No VS Code window found to capture');
  const file = path.join(out!, `${name}.png`);
  execFileSync('screencapture', ['-x', '-o', '-l', id, file]);
  // Retina captures are twice the size: 1600 pixels wide is plenty for a README.
  execFileSync('sips', ['--resampleWidth', '1600', file], { stdio: 'ignore' });
  stripMetadata(file);
}

/** Drops a PNG's metadata chunks (EXIF, XMP and other text): only the picture goes into the repository. */
function stripMetadata(file: string): void {
  const data = readFileSync(file);
  const kept = [data.subarray(0, 8)];
  for (let at = 8; at < data.length; ) {
    const length = data.readUInt32BE(at);
    const kind = data.toString('latin1', at + 4, at + 8);
    if (!['eXIf', 'iTXt', 'tEXt', 'zTXt'].includes(kind)) kept.push(data.subarray(at, at + 12 + length));
    at += 12 + length;
  }
  writeFileSync(file, Buffer.concat(kept));
}

async function open(file: string, needle?: string, inside = 0): Promise<vscode.TextEditor> {
  const document = await vscode.workspace.openTextDocument(file);
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  if (needle) {
    const offset = document.getText().indexOf(needle);
    if (offset < 0) throw new Error(`${needle} not in ${file}`);
    const position = document.positionAt(offset + inside);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }
  return editor;
}

async function hoverAt(editor: vscode.TextEditor): Promise<void> {
  await eventually(async () => {
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', editor.document.uri, editor.selection.active);
    return hovers?.length ? true : undefined;
  }, 'a hover');
  await vscode.commands.executeCommand('editor.action.showHover');
  await pause(1200);
}

async function problemAt(editor: vscode.TextEditor, code: string): Promise<vscode.Diagnostic> {
  const problem = await eventually(() => vscode.languages.getDiagnostics(editor.document.uri).find((d) => d.code === code || (typeof d.code === 'object' && d.code.value === code)), code);
  editor.selection = new vscode.Selection(problem.range.start.translate(0, 1), problem.range.start.translate(0, 1));
  return problem;
}

/** A clean window: no editors, no panel, the side bar as asked. */
async function reset(sideBar: boolean): Promise<void> {
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await vscode.commands.executeCommand('workbench.action.closePanel');
  await vscode.commands.executeCommand(sideBar ? 'workbench.view.explorer' : 'workbench.action.closeSidebar');
  await toFront();
}

(out ? suite : suite.skip)('Screenshots of fixtures/shop', () => {
  suiteSetup(async () => {
    mkdirSync(out!, { recursive: true });
    await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate();
    // The jars are read in the background after the project loads; and the window settles: an
    // editor it opens late, or another app in front, takes the first scenes' hover and suggestions.
    await pause(6000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await toFront();
    await pause(1000);
    // A window's first hover comes later than a scene waits for one: one before the scenes.
    await hoverAt(await open(custom('shopcore/resources/shopcore-items.xml'), 'type="Product" qualifier', 7));
    await pause(1500);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  teardown(() => reset(false));

  test('items.xml: a hover with where a type comes from', async () => {
    await reset(false);
    const editor = await open(path.join(custom('shopcore/resources/shopcore-items.xml')), 'type="Product" qualifier', 7);
    await hoverAt(editor);
    await capture('items-xml-hover');
  });

  test('ImpEx: attributes to complete in a header', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/shopcore/import/essentialdata-warranties.impex'), 'product(code,$catalogVersion)', 'product(code,$catalogVersion)'.length);
    await editor.edit((e) => e.insert(editor.selection.active, ';'));
    await vscode.commands.executeCommand('editor.action.triggerSuggest');
    await pause(1500);
    await capture('impex-completion');
  });

  test('ImpEx: a problem and its quick fix', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/shopcore/import/essentialdata-warranties.impex'), 'UPDATE Product;');
    await editor.edit((e) => e.insert(new vscode.Position(editor.selection.active.line, 0), 'INSERT_UPDATE Warranty;code[unique=true];yeers\n;premium;7\n\n'));
    await problemAt(editor, 'unknown-attribute');
    await vscode.commands.executeCommand('editor.action.quickFix');
    await pause(1500);
    await capture('impex-quick-fix');
  });

  test('Spring XML: an unknown bean, with the closest names', async () => {
    await reset(false);
    const editor = await open(custom('shopfacades/resources/shopfacades-spring.xml'), '</beans>');
    await editor.edit((e) => e.insert(editor.selection.active, '\t<bean id="warrantyExporter" class="com.example.shop.facades.warranty.impl.DefaultWarrantyFacade">\n\t\t<property name="warrantyService" ref="warrantyServise"/>\n\t</bean>\n\n'));
    await problemAt(editor, 'unknown-bean');
    await vscode.commands.executeCommand('editor.action.quickFix');
    await pause(1500);
    await capture('spring-quick-fix');
  });

  test('FlexibleSearch: a hover on a type', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/queries/warranties-by-type.fxs'), 'Warranty AS w', 3);
    await hoverAt(editor);
    await capture('flexiblesearch-hover');
  });

  test('Java: Model classes, and the beans a class is', async () => {
    await reset(false);
    const editor = await open(custom('shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java'), 'final ProductModel source', 'final '.length + 3);
    await pause(1500);
    await hoverAt(editor);
    await capture('java-model-hover');
  });

  test('Business process: the bean of an action', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/shopcore/processes/warranty-process.xml'), 'bean="checkWarrantyAction"', 'bean="'.length + 3);
    await hoverAt(editor);
    await capture('business-process-hover');
  });

  test('Business process: the flow beside the file', async () => {
    await reset(false);
    await open(custom('shopcore/resources/shopcore/processes/warranty-claim-process.xml'), '<action id="checkClaim"');
    await vscode.commands.executeCommand('hybris.process.showFlow');
    await pause(3000);
    await capture('process-flow');
  });

  test('Spring: the populators a converter runs', async () => {
    await reset(false);
    const editor = await open(custom('shopfacades/resources/shopfacades-spring.xml'), 'ref="productSearchConverter"', 'ref="'.length + 3);
    await hoverAt(editor);
    await capture('spring-populators-hover');
  });

  test('Type Hierarchy: an item type and its subtypes', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/shopcore-items.xml'), 'extends="GenericItem"', 'extends="'.length + 3);
    await eventually(async () => {
      const items = await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.prepareTypeHierarchy', editor.document.uri, editor.selection.active);
      return items?.length ? true : undefined;
    }, 'a type hierarchy item');
    await vscode.commands.executeCommand('references-view.showTypeHierarchy');
    await pause(1500);
    await vscode.commands.executeCommand('references-view.tree.focus');
    await vscode.commands.executeCommand('list.focusFirst');
    for (let i = 0; i < 8; i++) {
      await vscode.commands.executeCommand('list.expand');
      await pause(300);
      await vscode.commands.executeCommand('list.focusDown');
    }
    await vscode.commands.executeCommand('list.focusFirst');
    await pause(800);
    await capture('type-hierarchy');
  });

  test('Review Type System Changes: the branch against its base', async () => {
    await reset(false);
    const editor = await open(custom('shopcore/resources/shopcore-items.xml'), 'qualifier="years" type="java.lang.Integer"');
    const document = editor.document;
    const text = document.getText();
    // Unsaved, as every scene's changes: an attribute of another type, and one removed.
    const type = text.indexOf('type="java.lang.Integer"', text.indexOf('qualifier="years"'));
    const removed = document.positionAt(text.indexOf('<attribute qualifier="aliases"')).line;
    const removedEnd = document.positionAt(text.indexOf('</attribute>', text.indexOf('<attribute qualifier="aliases"'))).line;
    await editor.edit((e) => {
      e.replace(new vscode.Range(document.positionAt(type), document.positionAt(type + 'type="java.lang.Integer"'.length)), 'type="java.lang.String"');
      e.delete(new vscode.Range(removed, 0, removedEnd + 1, 0));
    });
    await problemAt(editor, 'attribute-type-changed');
    await vscode.commands.executeCommand('hybris.review.typeSystemChanges');
    await pause(1500);
    await vscode.commands.executeCommand('workbench.action.moveEditorToNextGroup');
    await pause(2500);
    await capture('type-system-review');
    // The teardown reverts the active editor: the file's, not the page's.
    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
  });

  test('The extensions, and file icons', async () => {
    await reset(true);
    await open(custom('shopcore/resources/shopcore-items.xml'), '<itemtype code="Warranty"');
    await vscode.commands.executeCommand('workbench.files.action.showActiveFileInExplorer');
    await vscode.commands.executeCommand('hybris.extensions.focus');
    await pause(1500);
    await capture('extensions-view');
  });

  test('Tests in the Test Explorer', async () => {
    await reset(false);
    await open(custom('shopcore/testsrc/com/example/shop/core/warranty/impl/DefaultWarrantyServiceTest.java'));
    await vscode.commands.executeCommand('workbench.view.testing.focus');
    await pause(1500);
    // The fixture's fake ant runs them, as the extension's own tests do.
    await vscode.commands.executeCommand('testing.runAll');
    await pause(4000);
    await vscode.commands.executeCommand('workbench.view.testing.focus');
    for (let i = 0; i < 4; i++) {
      await vscode.commands.executeCommand('list.focusLast');
      await vscode.commands.executeCommand('list.expand');
    }
    await vscode.commands.executeCommand('list.focusFirst');
    await vscode.commands.executeCommand('list.expand');
    // The run's output shows paths of this machine (the working folder, JAVA_HOME): not in the picture.
    await vscode.commands.executeCommand('workbench.action.closePanel');
    await pause(1500);
    await capture('test-explorer');
  });

  test('Get Started', async () => {
    await reset(false);
    await vscode.commands.executeCommand('hybris.getStarted');
    await pause(2500);
    await capture('get-started');
  });
});
