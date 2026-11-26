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
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses', '.git'].includes(entry.name)) {
      const found = findFile(full, accept);
      if (found) return found;
    } else if (entry.isFile() && (entry.name.endsWith('.xml') || entry.name.endsWith('.java'))) {
      const text = readFileSync(full, 'utf8');
      if (accept(entry.name, entry.name.endsWith('.xml') ? withoutComments(text) : text)) return full;
    }
  }
  return undefined;
}

/** Every file below `dir` whose name `accept`s, sorted. */
function findFiles(dir: string, accept: (name: string) => boolean, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses', '.git'].includes(entry.name)) findFiles(full, accept, found);
    else if (entry.isFile() && accept(entry.name)) found.push(full);
  }
  return found;
}

/** The first match of `find` over several folders. */
function firstIn<T>(dirs: readonly string[], find: (dir: string) => T | undefined): T | undefined {
  for (const dir of dirs) {
    const found = find(dir);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Item types that a file creates (not autocreate="false") and generates a Model for. */
function createdTypes(itemsXml: string): string[] {
  const text = withoutComments(readFileSync(itemsXml, 'utf8'));
  return [...text.matchAll(/<itemtype\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => !/autocreate="false"/.test(tag) && !/generate="false"/.test(tag))
    .flatMap((tag) => /\scode="([A-Z]\w*)"/.exec(tag)?.[1] ?? []);
}

/** Types every installation has, for picking an ImpEx header that resolves. */
const COMMON_TYPES = new Set(['Product', 'Category', 'Catalog', 'CatalogVersion', 'UserGroup', 'Employee', 'Customer', 'Address', 'Media', 'MediaFolder', 'CronJob', 'ServicelayerJob', 'Trigger', 'Language', 'Currency', 'Country', 'Unit', 'Title', 'BaseStore', 'BaseSite', 'CMSSite', 'ContentPage', 'ContentSlot', 'PriceRow', 'StockLevel', 'Warehouse', 'SearchRestriction', 'Usergroup']);

/** A custom items.xml with an `extends="…"` outside comments. */
function findCustomItemsXml(dir: string): string | undefined {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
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
  /** The folders of the loaded custom extensions: files of extensions that aren't loaded aren't part of the project. */
  let customDirs: string[] = [];
  let platformInstalled = false;
  suiteSetup(async () => {
    api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    customDirs = (await api.extensions()).filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.dir).sort();
    platformInstalled = Boolean(api.layouts[0]?.platformDir);
  });

  test('navigates from a custom items.xml into the platform', async function () {
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    const file = firstIn(customDirs, findCustomItemsXml);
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

  test('finds Product in the platform', async function () {
    if (!platformInstalled) return this.skip();
    const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', 'Product');
    // Red Hat Java, when installed, finds Java classes named Product too.
    const product = symbols.find((s) => s.name === 'Product' && s.location.uri.fsPath.endsWith('.xml'));
    assert.ok(product?.location.uri.fsPath.endsWith('core-items.xml'), JSON.stringify(symbols.filter((s) => s.name === 'Product').map((s) => s.location.uri.fsPath)));
  });

  test('resolves Spring references and @Resource names in custom code', async function () {
    // Without the platform, the referenced beans are mostly SAP's.
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    const springFile = firstIn(customDirs, (dir) => findFile(dir, (name, text) => name.endsWith('-spring.xml') && /\sref="[a-zA-Z]/.test(text)));
    assert.ok(springFile, 'a custom Spring file with a ref');
    const spring = await vscode.workspace.openTextDocument(springFile);
    const refOffset = withoutComments(spring.getText()).search(/\sref="[a-zA-Z]/);
    const refTargets = await definitions(spring.uri, spring.positionAt(refOffset + ' ref="'.length + 1));
    console.log(`    ${path.relative(hybris, springFile)}: ref → ${refTargets.map((l) => path.relative(hybris, l.uri.fsPath)).join(', ')}`);
    assert.ok(refTargets.length > 0, 'the ref resolves');

    // Not commented out. Names of beans found by component scanning (@Component) aren't in
    // the Spring index, so the first of a few that resolves counts.
    const resource = /^\s*@Resource\(name\s*=\s*"/gm;
    const javaFiles = customDirs.flatMap((dir) => findFiles(dir, (name) => name.endsWith('.java'))).filter((f) => new RegExp(resource.source, 'm').test(readFileSync(f, 'utf8'))).slice(0, 5);
    assert.ok(javaFiles.length, 'a custom Java file with @Resource(name=…)');
    let resolved: string | undefined;
    const tried: string[] = [];
    for (const javaFile of javaFiles) {
      const java = await vscode.workspace.openTextDocument(javaFile);
      const match = new RegExp(resource.source, 'm').exec(java.getText())!;
      const name = /"([^"]*)"/.exec(java.getText().slice(match.index + match[0].length - 1))?.[1];
      const javaTargets = await definitions(java.uri, java.positionAt(match.index + match[0].length + 1));
      tried.push(`${path.basename(javaFile)}: ${name} → ${javaTargets.map((l) => path.basename(l.uri.fsPath)).join(', ') || 'nothing'}`);
      if (javaTargets.length) {
        resolved = `${path.relative(hybris, javaFile)}: @Resource ${name} → ${javaTargets.map((l) => path.relative(hybris, l.uri.fsPath)).join(', ')}`;
        break;
      }
    }
    console.log(`    ${resolved ?? tried.join('; ')}`);
    assert.ok(resolved, `@Resource resolves: ${tried.join('; ')}`);
  });

  test('explains an alias in the hover, and whether its winner is certain', async function () {
    const file = firstIn(customDirs, (dir) => findFile(dir, (name, text) => name.endsWith('-spring.xml') && text.includes('alias="calculationService"')));
    if (!file) this.skip();
    const document = await vscode.workspace.openTextDocument(file!);
    const offset = document.getText().indexOf('alias="calculationService"') + 'alias="'.length + 1;
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, document.positionAt(offset));
    const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
    console.log(`    calculationService: ${text.split('\n')[0]}${/Not certain/.test(text) ? ' (not certain)' : ''}`);
    assert.match(text, /\*\*calculationService\*\* →/);
  });

  test('links a custom Model class back to items.xml', async function () {
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    const gensrc = path.join(hybris, 'bin', 'platform', 'bootstrap', 'gensrc');
    // A Model of a type that a loaded custom extension creates; gensrc holds them once built.
    const itemsFiles = customDirs.flatMap((dir) => {
      try {
        return readdirSync(path.join(dir, 'resources')).filter((f) => f.endsWith('-items.xml')).map((f) => path.join(dir, 'resources', f));
      } catch {
        return [];
      }
    });
    const generated = new Set(findFiles(gensrc, (name) => name.endsWith('Model.java')).map((f) => path.basename(f, 'Model.java')));
    const code = itemsFiles.flatMap(createdTypes).find((c) => generated.has(c));
    if (!code) return this.skip();
    const model = findFile(gensrc, (name) => name === `${code}Model.java`);
    assert.ok(model, `${code}Model.java is generated`);
    const document = await vscode.workspace.openTextDocument(model);
    const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri, 10);
    const titles = lenses.map((l) => l.command?.title ?? '');
    console.log(`    ${code}Model: ${titles.join(', ')}`);
    assert.ok(titles.some((t) => t.startsWith('items.xml:')));
  });

  test('validates a custom ImpEx file and goes from its header type to items.xml', async function () {
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    // A header of a type every installation has, so that it resolves.
    const headerOf = (text: string) => [...text.matchAll(/^(INSERT_UPDATE|INSERT|UPDATE) ([A-Z]\w+)[;[ ]/gm)].find((m) => COMMON_TYPES.has(m[2]!));
    const impex = firstIn(customDirs, (dir) => findFiles(path.join(dir, 'resources'), (name) => name.endsWith('.impex')).find((f) => headerOf(readFileSync(f, 'utf8'))));
    if (!impex) return this.skip();
    const document = await vscode.workspace.openTextDocument(impex);
    await vscode.window.showTextDocument(document);
    const header = headerOf(document.getText())!;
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

  test('checks an unsaved FlexibleSearch query against the platform types', async function () {
    if (!platformInstalled) return this.skip();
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

  test('goes from an attribute in a Java query to items.xml', async function () {
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    // An attribute of a type every installation has, such as {p.code} FROM {Product AS p}.
    const pattern = new RegExp(`"SELECT \\{(\\w+)\\.(\\w+)\\}[^"]*FROM \\{(?:${[...COMMON_TYPES].join('|')}) AS \\1\\b`);
    const file = firstIn(customDirs, (dir) => findFile(dir, (name, text) => name.endsWith('.java') && pattern.test(text)));
    if (!file) return this.skip();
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
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    const file = firstIn(customDirs, (dir) => findFile(path.join(dir, 'resources'), (name, text) => name.endsWith('-backoffice-config.xml') && /:attribute\s+qualifier="\w+"/.test(text)));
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

  test('goes from an action of a custom business process to its Spring bean', async function () {
    if (!platformInstalled) return this.skip();
    this.timeout(60_000);
    const hybris = api.layouts[0]!.hybrisDir;
    const files = customDirs
      .flatMap((dir) => findFiles(path.join(dir, 'resources'), (name) => name.endsWith('.xml')))
      .filter((f) => !f.split(path.sep).includes('test') && /<process\b[^>]*xsd\/processdefinition/.test(readFileSync(f, 'utf8').slice(0, 4000)));
    if (!files.length) return this.skip();
    const ours = (uri: vscode.Uri) => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'SAP Commerce');
    // The first file the core context loads (its problems include no not-loaded note).
    for (const file of files.slice(0, 8)) {
      const document = await vscode.workspace.openTextDocument(file);
      await vscode.window.showTextDocument(document);
      for (let i = 0; i < 30 && !ours(document.uri).length; i++) await new Promise((r) => setTimeout(r, 100));
      const problems = ours(document.uri);
      if (problems.some((d) => d.code === 'not-loaded')) continue;
      const match = /<action\b[^>]*\bbean="([^"]+)"/.exec(document.getText());
      if (!match) continue;
      const position = document.positionAt(match.index + match[0].indexOf('bean="') + 7);
      const locations = await definitions(document.uri, position);
      const byCode = new Map<string, number>();
      for (const d of problems) byCode.set(String(d.code), (byCode.get(String(d.code)) ?? 0) + 1);
      console.log(
        `    ${files.length} custom process files; ${path.relative(hybris, file)}: ${match[1]} → ${locations.map((l) => l.uri.fsPath.split(path.sep).at(-1)).join(', ')}; ` +
          `problems: ${[...byCode].map(([code, n]) => `${code} ×${n}`).join(', ') || 'none'}`,
      );
      assert.ok(locations.length > 0, `${match[1]} resolves`);
      const references = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position);
      console.log(`    find references on ${match[1]}: ${references.length}, in ${[...new Set(references.map((r) => r.uri.fsPath.split(path.sep).at(-1)))].slice(0, 4).join(', ')}`);
      assert.ok(references.some((r) => r.uri.fsPath === file), 'the action itself is listed');
      return;
    }
    console.log(`    ${files.length} custom process files, none of the first 8 loaded by the core context`);
  });

  test('goes from a process name in custom Java code to the process file', async function () {
    if (!platformInstalled) return this.skip();
    const hybris = api.layouts[0]!.hybrisDir;
    const call = /\b(?:createProcess|startProcess)\s*\([^;"]*"([\w-]+)"/;
    const javaFiles = customDirs.flatMap((dir) => findFiles(path.join(dir, 'src'), (name) => name.endsWith('.java')));
    for (const file of javaFiles) {
      const text = readFileSync(file, 'utf8');
      const match = call.exec(text);
      if (!match) continue;
      const document = await vscode.workspace.openTextDocument(file);
      const position = document.positionAt(match.index + match[0].lastIndexOf(match[1]!) + 1);
      const locations = await definitions(document.uri, position);
      // Only a process the core context loads goes anywhere.
      if (!locations.length) continue;
      console.log(`    ${path.relative(hybris, file)}: "${match[1]}" → ${locations.map((l) => path.relative(hybris, l.uri.fsPath)).join(', ')}`);
      assert.ok(locations[0]!.uri.fsPath.endsWith('.xml'));
      return;
    }
    console.log('    no createProcess/startProcess with a loaded process name in custom code');
  });

  test('shows the extension areas in the tree', () => {
    const labels = api.extensionTreeLabels();
    console.log(`    tree: ${labels.join(', ')}`);
    assert.ok(labels.some((l) => l.startsWith('Custom (')));
  });
});
