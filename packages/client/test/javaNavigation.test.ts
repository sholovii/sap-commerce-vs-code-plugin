// Runs only in the smoke-java profile: Red Hat Java on a real project, with the classpath
// settings this extension generates. Two runs on the same .code-workspace:
// 1. HYBRIS_SMOKE_JAVA_SETUP=1 runs Set Up Java Navigation, which writes the settings into it.
// 2. A fresh Java server reads them. HYBRIS_SMOKE_JAVA_PROBES is JSON:
//    [{ "file": "/abs/Some.java", "symbols": ["FlexibleSearchService", "ProductModel"] }];
//    HYBRIS_SMOKE_JAVA_XML, HYBRIS_SMOKE_JAVA_BEAN and HYBRIS_SMOKE_JAVA_UNIT_TEST are described below.
// Between them, delete .vscode-test/user-data/User/workspaceStorage/*/redhat.java so that the
// second run imports from scratch.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const probes = process.env.HYBRIS_SMOKE_JAVA_PROBES ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_PROBES) as { file: string; symbols: string[] }[]) : undefined;
/** HYBRIS_SMOKE_JAVA_XML: a Spring XML file and an SAP class in it that only a jar has. */
const xmlProbe = process.env.HYBRIS_SMOKE_JAVA_XML ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_XML) as { file: string; className: string }) : undefined;
/** HYBRIS_SMOKE_JAVA_BEAN: a Spring XML file and a bean name in it whose bean is a compiled class, without source. */
const beanProbe = process.env.HYBRIS_SMOKE_JAVA_BEAN ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_BEAN) as { file: string; name: string; className: string }) : undefined;
/** HYBRIS_SMOKE_JAVA_MODEL: a custom Java file and a Model class used in it. */
const modelProbe = process.env.HYBRIS_SMOKE_JAVA_MODEL ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_MODEL) as { file: string; className: string }) : undefined;
/** HYBRIS_SMOKE_JAVA_LIBRARIES: library classes used in custom files, to see whether they open with sources or decompiled. */
const libraryProbes = process.env.HYBRIS_SMOKE_JAVA_LIBRARIES ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_LIBRARIES) as { file: string; className: string; after?: boolean }[]) : undefined;
/** HYBRIS_SMOKE_JAVA_DOWNLOAD_SOURCES=1: between the two rounds of library probes, Download Library Sources (from Maven Central). */
const downloadSources = Boolean(process.env.HYBRIS_SMOKE_JAVA_DOWNLOAD_SOURCES);
/** HYBRIS_SMOKE_JAVA_GIT_VIEW: a Java file and names in it, Cmd+clicked in Git's view of the index (as Source Control opens a staged file). */
const gitViewProbe = process.env.HYBRIS_SMOKE_JAVA_GIT_VIEW ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_GIT_VIEW) as { file: string; symbols: string[] }) : undefined;
/** HYBRIS_SMOKE_JAVA_UNIT_TEST: a unit test class of a custom extension, to run on Red Hat Java's classpath. */
const unitTest = process.env.HYBRIS_SMOKE_JAVA_UNIT_TEST ? (JSON.parse(process.env.HYBRIS_SMOKE_JAVA_UNIT_TEST) as { file: string; className: string }) : undefined;

interface TestConfig {
  name?: string;
  workingDirectory?: string;
  classPaths?: string[];
  vmArgs?: string[];
}

/** The JDK that Test Runner for Java launches with: the default runtime, else Red Hat Java's own. */
function launchJava(): string {
  const runtimes = vscode.workspace.getConfiguration('java').get<{ path: string; default?: boolean }[]>('configuration.runtimes') ?? [];
  const home = runtimes.find((r) => r.default)?.path;
  if (home) return path.join(home, 'bin', 'java');
  const jre = path.join(vscode.extensions.getExtension('redhat.java')!.extensionPath, 'jre');
  return path.join(jre, readdirSync(jre)[0]!, 'bin', 'java');
}

/** Resident memory of Red Hat Java's language server, in MB. */
function serverMemoryMb(): number | undefined {
  try {
    const lines = execFileSync('ps', ['-axo', 'rss=,command='], { encoding: 'utf8' }).split('\n');
    // This window's server: the one from the Red Hat Java installed into .vscode-test.
    const extension = vscode.extensions.getExtension('redhat.java')!.extensionPath;
    const server = lines.find((l) => l.includes('org.eclipse.equinox.launcher') && l.includes(extension));
    return server ? Math.round(Number(server.trim().split(/\s+/)[0]) / 1024) : undefined;
  } catch {
    return undefined;
  }
}

// HYBRIS_SMOKE_JAVA_SETUP=1: run the setup command on the workspace and check what it wrote.
(process.env.HYBRIS_SMOKE_JAVA_SETUP && vscode.extensions.getExtension('redhat.java') ? suite : suite.skip)('Set Up Java Navigation', () => {
  test('writes the classpath settings into the workspace', async () => {
    await vscode.extensions.getExtension('local.vscode-hybris')!.activate();
    const started = Date.now();
    const done = await vscode.commands.executeCommand<boolean>('hybris.java.setUp', { confirm: false, restart: false });
    assert.equal(done, true);
    const java = vscode.workspace.getConfiguration('java');
    const libraries = java.get<{ include: string[]; sources: Record<string, string> }>('project.referencedLibraries');
    console.log(
      `    setup in ${Math.round((Date.now() - started) / 1000)} s: ${java.get<string[]>('project.sourcePaths')?.length} source paths, ` +
        `${libraries?.include.length} libraries, ${Object.keys(libraries?.sources ?? {}).length} with sources; exclusions ${JSON.stringify(java.get('import.exclusions'))}; vmargs ${java.get('jdt.ls.vmargs')}`,
    );
    console.log(`    runtimes ${JSON.stringify(java.get('configuration.runtimes'))}; test config ${JSON.stringify(java.get('test.config')).slice(0, 200)}…`);
    assert.ok((java.get<string[]>('project.sourcePaths')?.length ?? 0) > 0);
    assert.ok(java.get<string[]>('import.exclusions')?.includes('**/hybris/**'));
    // The status bar item: the classpath it works out matches what the setup wrote.
    const api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    assert.equal(await api.javaNavigationState(), 'set-up');
  });
});

(probes && vscode.extensions.getExtension('redhat.java') ? suite : suite.skip)('Java navigation through Red Hat Java', () => {
  test('resolves SAP classes from custom code', async () => {
    const started = Date.now();
    const java = vscode.extensions.getExtension<{ serverReady(): Promise<boolean> }>('redhat.java')!;
    const first = await vscode.workspace.openTextDocument(probes![0]!.file);
    await vscode.window.showTextDocument(first);
    const api = await java.activate();
    await api.serverReady();
    console.log(`    Java server ready after ${Math.round((Date.now() - started) / 1000)} s, ${serverMemoryMb() ?? '?'} MB`);

    const results: string[] = [];
    for (const probe of probes!) {
      const document = await vscode.workspace.openTextDocument(probe.file);
      await vscode.window.showTextDocument(document);
      for (const symbol of probe.symbols) {
        // The first use after the imports, not the import itself.
        const text = document.getText();
        const body = text.indexOf('\n', text.lastIndexOf('\nimport '));
        const word = new RegExp(`\\b${symbol}\\b`, 'g');
        word.lastIndex = body;
        const index = word.exec(text)?.index ?? text.search(new RegExp(`\\b${symbol}\\b`));
        const position = document.positionAt(index + 1);
        let target = '';
        const until = Date.now() + 5 * 60_000;
        while (!target && Date.now() < until) {
          const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
          const location = found?.[0];
          const uri = location && ('targetUri' in location ? location.targetUri : location.uri);
          if (uri) target = `${uri.scheme}:${decodeURIComponent(uri.toString()).slice(0, 160)}`;
          else await new Promise((r) => setTimeout(r, 3000));
        }
        results.push(`${symbol} → ${target || 'not resolved'}`);
        console.log(`    ${symbol} → ${target || 'not resolved'} (${Math.round((Date.now() - started) / 1000)} s)`);
      }
    }
    // 2.6: our links in Red Hat Java's hover over a Model class.
    const dao = await vscode.workspace.openTextDocument(probes![0]!.file);
    const model = /\b[A-Z]\w*Model\b/.exec(dao.getText().slice(dao.getText().indexOf('\n', dao.getText().lastIndexOf('\nimport '))));
    if (model) {
      const offset = dao.getText().indexOf(model[0], dao.getText().indexOf('\n', dao.getText().lastIndexOf('\nimport ')));
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', dao.uri, dao.positionAt(offset + 1));
      const text = hovers.flatMap((h) => h.contents.map((c) => (typeof c === 'string' ? c : c.value))).join('\n');
      results.push(`hover on ${model[0]} ${/Open in items\.xml/.test(text) ? 'has' : 'lacks'} the items.xml link`);
      console.log(`    hover on ${model[0]}: ${/Open in items\.xml/.test(text) ? 'has "Open in items.xml"' : 'no items.xml link'} (${hovers.length} hovers)`);
    }
    // 2.5: an SAP class in Spring XML that only a jar has goes to the jar, through Red Hat Java.
    if (xmlProbe) {
      const xml = await vscode.workspace.openTextDocument(xmlProbe.file);
      await vscode.window.showTextDocument(xml);
      const offset = xml.getText().indexOf(xmlProbe.className);
      const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', xml.uri, xml.positionAt(offset + 5));
      const location = found?.[0];
      const uri = location && ('targetUri' in location ? location.targetUri : location.uri);
      results.push(`Spring class ${uri ? `→ ${uri.scheme}` : 'not resolved'}`);
      console.log(`    Spring class ${xmlProbe.className} → ${uri ? decodeURIComponent(uri.toString()).slice(0, 140) : 'not resolved'}`);
    }
    // 2.6: a bean name whose bean is a compiled class goes to that class, through Red Hat Java.
    if (beanProbe) {
      const xml = await vscode.workspace.openTextDocument(beanProbe.file);
      await vscode.window.showTextDocument(xml);
      const offset = xml.getText().indexOf(`"${beanProbe.name}"`);
      const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', xml.uri, xml.positionAt(offset + 3));
      const location = found?.[0];
      const uri = location && ('targetUri' in location ? location.targetUri : location.uri);
      const shown = uri ? decodeURIComponent(uri.toString()) : '';
      const simple = beanProbe.className.slice(beanProbe.className.lastIndexOf('.') + 1);
      results.push(`compiled bean ${shown.includes(simple) ? `→ ${uri!.scheme}` : 'not resolved'}`);
      console.log(`    bean ${beanProbe.name} → ${shown.slice(0, 160) || 'not resolved'}`);
    }
    // 2.7: a Model class in custom code: one result (Red Hat Java's), and from the class it opens
    // (models.jar, as a jdt: document) a lens back to items.xml.
    if (modelProbe) {
      const document = await vscode.workspace.openTextDocument(modelProbe.file);
      await vscode.window.showTextDocument(document);
      const offset = document.getText().indexOf(modelProbe.className, document.getText().indexOf('class '));
      const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, document.positionAt(offset + 2));
      const uris = found.map((l) => ('targetUri' in l ? l.targetUri : l.uri));
      let lenses: string[] = [];
      if (uris[0]) {
        const model = await vscode.workspace.openTextDocument(uris[0]);
        await vscode.window.showTextDocument(model);
        for (let i = 0; i < 20 && !lenses.length; i++) {
          lenses = ((await vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', model.uri, 100)) ?? []).map((l) => l.command?.title ?? '');
          if (!lenses.some((l) => l.startsWith('items.xml'))) await new Promise((r) => setTimeout(r, 500));
        }
      }
      results.push(`Model class: ${uris.length} result(s)${uris.length === 1 ? '' : ' not resolved'}`);
      results.push(`Model class lens ${lenses.some((l) => l.startsWith('items.xml')) ? 'has' : 'lacks'} items.xml`);
      console.log(`    ${modelProbe.className} → ${uris.map((u) => decodeURIComponent(u.toString()).slice(0, 120)).join(' | ')}; lenses there: ${lenses.join(', ')}`);
    }
    // 2.8: library classes: their sources, or a decompiled stub? Asked twice, the second time after
    // Red Hat Java had time to download sources in the background.
    if (libraryProbes) {
      const classify = (text: string) => (/decompil|disassembl|stub sources|source code is unavailable/i.test(text.slice(0, 800)) ? 'decompiled' : 'source');
      const open = async (probe: { file: string; className: string }) => {
        const document = await vscode.workspace.openTextDocument(probe.file);
        const offset = document.getText().indexOf(`.${probe.className};`) + 2;
        const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, document.positionAt(offset));
        const location = found?.[0];
        const uri = location && ('targetUri' in location ? location.targetUri : location.uri);
        if (!uri) return 'not resolved';
        const text = (await vscode.workspace.openTextDocument(uri)).getText();
        return `${classify(text)} (${decodeURIComponent(uri.toString()).replace(/\?.*$/, '').slice(0, 90)}; ${text.split('\n').slice(0, 2).join(' | ').slice(0, 120)})`;
      };
      // Probes marked `after` only in the second round: VS Code may keep a document it showed, decompiled.
      const first = await Promise.all(libraryProbes.map((p) => (p.after ? Promise.resolve('-') : open(p))));
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      if (downloadSources) {
        const started = Date.now();
        const result = await vscode.commands.executeCommand<{ candidates: number; downloaded: number; missing: number; unknown: number; pending: number; sources: Record<string, string> } | undefined>('hybris.java.downloadSources', { confirm: false });
        console.log(`    Download Library Sources in ${Date.now() - started} ms: ${result ? `${Object.keys(result.sources).length} attached of ${result.candidates}, ${result.downloaded} downloaded, ${result.missing} without sources, ${result.unknown} unknown, ${result.pending} pending` : 'nothing'}`);
      }
      await new Promise((r) => setTimeout(r, downloadSources ? 40_000 : 20_000));
      const second = await Promise.all(libraryProbes.map(open));
      libraryProbes.forEach((p, i) => console.log(`    library ${p.className}: first ${first[i]}\n      again ${second[i]}`));
    }
    // Git's read-only view of the index: forwarded to the working copy.
    if (gitViewProbe) {
      const file = vscode.Uri.file(gitViewProbe.file);
      const view = await vscode.workspace.openTextDocument(file.with({ scheme: 'git', query: JSON.stringify({ path: file.fsPath, ref: '~' }) }));
      for (const symbol of gitViewProbe.symbols) {
        const text = view.getText();
        const word = new RegExp(`\\b${symbol}\\b`, 'g');
        word.lastIndex = text.indexOf('\n', text.lastIndexOf('\nimport '));
        const position = view.positionAt((word.exec(text)?.index ?? 0) + 1);
        const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', view.uri, position);
        const location = found?.[0];
        const uri = location && ('targetUri' in location ? location.targetUri : location.uri);
        results.push(`git view ${symbol} → ${uri ? uri.scheme : 'not resolved'}`);
        console.log(`    git view (${view.uri.scheme}) ${symbol} → ${uri ? decodeURIComponent(uri.toString()).slice(0, 120) : 'not resolved'}`);
      }
    }
    console.log(`    memory after resolving: ${serverMemoryMb() ?? '?'} MB`);
    assert.ok(results.every((r) => !r.endsWith('not resolved') && !r.includes('lacks')), results.join('\n'));
  });

  // What Test Runner for Java does with our configuration: Red Hat Java's test classpath with
  // the configuration's folders in front, in its working directory, on the project's JDK.
  test('runs a unit test with the Test Runner for Java configuration', async function () {
    if (!unitTest) return this.skip();
    const started = Date.now();
    const document = await vscode.workspace.openTextDocument(unitTest.file);
    await vscode.window.showTextDocument(document);
    const status = await vscode.commands.executeCommand<number>('java.workspace.compile', false);
    console.log(`    build status ${status} after ${Math.round((Date.now() - started) / 1000)} s`);
    const { classpaths } = await vscode.commands.executeCommand<{ classpaths: string[] }>(
      'java.execute.workspaceCommand',
      'java.project.getClasspaths',
      document.uri.toString(),
      JSON.stringify({ scope: 'test' }),
    );
    const configs = vscode.workspace.getConfiguration('java').get<TestConfig[] | TestConfig>('test.config');
    const ours = (Array.isArray(configs) ? configs : []).find((c) => c.name === 'SAP Commerce unit tests');
    assert.ok(ours, `no unit test configuration in ${JSON.stringify(configs)}`);
    const java = launchJava();
    // For trying other settings without VS Code: the classpath Red Hat Java resolved, one per line.
    if (process.env.HYBRIS_SMOKE_JAVA_CLASSPATH_OUT) writeFileSync(process.env.HYBRIS_SMOKE_JAVA_CLASSPATH_OUT, `${classpaths.join('\n')}\n`);
    const run = spawnSync(java, [...(ours.vmArgs ?? []), '-cp', [...(ours.classPaths ?? []), ...classpaths].join(path.delimiter), 'org.junit.runner.JUnitCore', unitTest.className], {
      cwd: ours.workingDirectory,
      encoding: 'utf8',
      timeout: 5 * 60_000,
    });
    const output = `${run.stdout}${run.stderr}`;
    console.log(`    ${java}: ${classpaths.length} classpath entries, ${ours.classPaths?.length ?? 0} added, in ${ours.workingDirectory}`);
    console.log(output.split('\n').filter((l) => l.trim()).slice(-12).map((l) => `      ${l}`).join('\n'));
    assert.match(output, /^OK \(\d+ tests?\)/m);
  });
});
