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

async function definitions(uri: vscode.Uri, position: vscode.Position): Promise<vscode.Location[]> {
  const result = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', uri, position);
  return result.map((l) => ('targetUri' in l ? new vscode.Location(l.targetUri, l.targetRange) : l));
}

/** The first file below `dir` (depth first, sorted) matching `accept`. */
function findFile(dir: string, accept: (name: string, text: string) => boolean): string | undefined {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses', '.git'].includes(entry.name)) {
      const found = findFile(full, accept);
      if (found) return found;
    } else if (entry.isFile() && (entry.name.endsWith('.xml') || entry.name.endsWith('.java')) && accept(entry.name, readFileSync(full, 'utf8'))) {
      return full;
    }
  }
  return undefined;
}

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

  test('resolves Spring references and @Resource names in custom code', async () => {
    const hybris = api.layouts[0]!.hybrisDir;
    const springFile = findFile(path.join(hybris, 'bin', 'custom'), (name, text) => name.endsWith('-spring.xml') && /\sref="[a-zA-Z]/.test(text));
    assert.ok(springFile, 'a custom Spring file with a ref');
    const spring = await vscode.workspace.openTextDocument(springFile);
    const refOffset = withoutComments(spring.getText()).search(/\sref="[a-zA-Z]/);
    const refTargets = await definitions(spring.uri, spring.positionAt(refOffset + ' ref="'.length + 1));
    console.log(`    ${path.relative(hybris, springFile)}: ref → ${refTargets.map((l) => path.relative(hybris, l.uri.fsPath)).join(', ')}`);
    assert.ok(refTargets.length > 0, 'the ref resolves');

    const javaFile = findFile(path.join(hybris, 'bin', 'custom'), (name, text) => name.endsWith('.java') && /@Resource\(name\s*=\s*"/.test(text));
    assert.ok(javaFile, 'a custom Java file with @Resource(name=…)');
    const java = await vscode.workspace.openTextDocument(javaFile);
    const match = /@Resource\(name\s*=\s*"/.exec(java.getText())!;
    const javaTargets = await definitions(java.uri, java.positionAt(match.index + match[0].length + 1));
    console.log(`    ${path.relative(hybris, javaFile)}: @Resource → ${javaTargets.map((l) => path.relative(hybris, l.uri.fsPath)).join(', ')}`);
    assert.ok(javaTargets.length > 0, '@Resource resolves');
  });

  test('flags an uncertain alias in the hover', async function () {
    const hybris = api.layouts[0]!.hybrisDir;
    const file = findFile(path.join(hybris, 'bin', 'custom'), (name, text) => name.endsWith('-spring.xml') && text.includes('alias="calculationService"'));
    if (!file) this.skip();
    const document = await vscode.workspace.openTextDocument(file!);
    const offset = document.getText().indexOf('alias="calculationService"') + 'alias="'.length + 1;
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(offset));
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    console.log(`    calculationService: ${text.split('\n')[0]}`);
    assert.match(text, /Not certain/);
  });

  test('links a custom Model class back to items.xml', async () => {
    const hybris = api.layouts[0]!.hybrisDir;
    const itemsFile = findCustomItemsXml(path.join(hybris, 'bin', 'custom'))!;
    const code = /<itemtype[^>]*\scode="([A-Z]\w*)"[^>]*\sextends="/.exec(withoutComments(readFileSync(itemsFile, 'utf8')))?.[1];
    assert.ok(code, 'a custom item type');
    const model = findFile(path.join(hybris, 'bin', 'platform', 'bootstrap', 'gensrc'), (name) => name === `${code}Model.java`);
    assert.ok(model, `${code}Model.java is generated`);
    const document = await vscode.workspace.openTextDocument(model);
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri, 10);
    const titles = lenses.map((l) => l.command?.title ?? '');
    console.log(`    ${code}Model: ${titles.join(', ')}`);
    assert.ok(titles.some((t) => t.startsWith('items.xml:')));
  });

  test('validates a custom ImpEx file and goes from its header type to items.xml', async () => {
    const hybris = api.layouts[0]!.hybrisDir;
    const impex = (await vscode.workspace.findFiles(new vscode.RelativePattern(path.join(hybris, 'bin', 'custom'), '**/resources/**/*.impex'), '**/node_modules/**', 200))
      .map((u) => u.fsPath)
      .sort()
      .find((f) => /^(INSERT_UPDATE|INSERT|UPDATE) [A-Z]\w+[;[ ]/m.test(readFileSync(f, 'utf8')));
    assert.ok(impex, 'a custom ImpEx file with a header exists');
    const document = await vscode.workspace.openTextDocument(impex);
    await vscode.window.showTextDocument(document);
    const header = /^(INSERT_UPDATE|INSERT|UPDATE) ([A-Z]\w+)/m.exec(document.getText())!;
    const position = document.positionAt(header.index + header[1]!.length + 2);
    const started = Date.now();
    const locations = await definitions(document.uri, position);
    // Diagnostics arrive on their own; give them a moment.
    await new Promise((r) => setTimeout(r, 1500));
    const diagnostics = vscode.languages.getDiagnostics(document.uri);
    console.log(
      `    ${path.relative(hybris, impex)}: ${header[2]} → ${path.relative(hybris, locations[0]?.uri.fsPath ?? '?')} in ${Date.now() - started - 1500} ms; ` +
        `${diagnostics.length} diagnostics${diagnostics.length ? ` (${[...new Set(diagnostics.map((d) => d.code))].join(', ')})` : ''}`,
    );
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('-items.xml')), `definition of ${header[2]} found`);
  });

  test('checks an unsaved FlexibleSearch query against the platform types', async () => {
    const document = await vscode.workspace.openTextDocument({
      language: 'flexiblesearch',
      content: 'SELECT {p.pk} FROM {Product AS p JOIN CatalogVersion AS cv ON {p.catalogVersion} = {cv.pk}} WHERE {cv.version} = ?v AND {p.nosuch} IS NULL',
    });
    await vscode.window.showTextDocument(document);
    const started = Date.now();
    let diagnostics: vscode.Diagnostic[] = [];
    for (let i = 0; i < 50 && !diagnostics.length; i++) {
      await new Promise((r) => setTimeout(r, 100));
      diagnostics = vscode.languages.getDiagnostics(document.uri);
    }
    const locations = await definitions(document.uri, document.positionAt(document.getText().indexOf('CatalogVersion AS') + 1));
    console.log(`    query: ${diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`).join(', ')}; CatalogVersion → ${locations[0]?.uri.fsPath.split(path.sep).at(-1)} (${Date.now() - started} ms)`);
    assert.deepEqual(diagnostics.map((d) => `${d.code} ${document.getText(d.range)}`), ['unknown-attribute nosuch']);
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('catalog-items.xml')));
  });

  test('goes from an attribute in a Java query to items.xml', async () => {
    const hybris = api.layouts[0]!.hybrisDir;
    const pattern = /"SELECT \{(\w+)\.(\w+)\}[^"]*FROM \{\w+ AS \1/i;
    const file = findFile(path.join(hybris, 'bin', 'custom'), (name, text) => name.endsWith('.java') && pattern.test(text));
    assert.ok(file, 'a custom Java file with a query exists');
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    const match = pattern.exec(document.getText())!;
    const position = document.positionAt(match.index + match[0].indexOf(`.${match[2]}`) + 2);
    const started = Date.now();
    const locations = await definitions(document.uri, position);
    await new Promise((r) => setTimeout(r, 1500));
    const diagnostics = vscode.languages.getDiagnostics(document.uri).filter((d) => d.source === 'SAP Commerce');
    console.log(
      `    ${path.relative(hybris, file)}: ${match[1]}.${match[2]} → ${locations.map((l) => l.uri.fsPath.split(path.sep).at(-1)).join(', ')} ` +
        `in ${Date.now() - started - 1500} ms; ${diagnostics.length} query problems`,
    );
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('-items.xml')));
  });

  test('publishes the items.xml and beans.xml checks of custom extensions', async () => {
    const isChecked = (uri: vscode.Uri) => /-(items|beans)\.xml$/.test(uri.fsPath);
    const itemsProblems = () => vscode.languages.getDiagnostics().flatMap(([uri, list]) => (isChecked(uri) ? list.filter((d) => d.source === 'SAP Commerce') : []));
    for (let i = 0; i < 30 && !itemsProblems().length; i++) await new Promise((r) => setTimeout(r, 100));
    const byCode = new Map<string, number>();
    for (const d of itemsProblems()) byCode.set(String(d.code), (byCode.get(String(d.code)) ?? 0) + 1);
    console.log(`    items.xml and beans.xml problems: ${[...byCode].map(([code, n]) => `${code} ×${n}`).join(', ') || 'none'}`);
    const sap = vscode.languages
      .getDiagnostics()
      .filter(([uri, list]) => isChecked(uri) && !uri.fsPath.includes(`${path.sep}custom${path.sep}`) && list.some((d) => d.source === 'SAP Commerce'));
    assert.deepEqual(sap.map(([uri]) => uri.fsPath), [], 'no problems in SAP files');
  });

  test('goes from a qualifier in a custom Backoffice config to items.xml', async function () {
    const hybris = api.layouts[0]!.hybrisDir;
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(path.join(hybris, 'bin', 'custom'), '**/*-backoffice-config.xml'), '**/node_modules/**', 20);
    const file = files.map((u) => u.fsPath).sort().find((f) => /:attribute\s+qualifier="\w+"/.test(readFileSync(f, 'utf8')));
    if (!file) return this.skip();
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    const match = /:attribute\s+qualifier="(\w+)"/.exec(document.getText())!;
    const position = document.positionAt(match.index + match[0].indexOf('"') + 2);
    const started = Date.now();
    const locations = await definitions(document.uri, position);
    const problems = vscode.languages.getDiagnostics(document.uri).filter((d) => d.source === 'SAP Commerce');
    console.log(`    ${path.relative(hybris, file)}: ${match[1]} → ${locations.map((l) => l.uri.fsPath.split(path.sep).at(-1)).join(', ')} in ${Date.now() - started} ms; ${problems.length} problems`);
    assert.ok(locations.some((l) => l.uri.fsPath.endsWith('-items.xml')));
  });

  test('shows the extension areas in the tree', () => {
    const labels = api.extensionTreeLabels();
    console.log(`    tree: ${labels.join(', ')}`);
    assert.ok(labels.some((l) => l.startsWith('Custom (')));
  });
});
