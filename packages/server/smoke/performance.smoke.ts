// What the server spends on HYBRIS_SMOKE_PROJECT (or the shop fixture): startup with and without
// the cache, memory, the work done on every configuration change, and typical requests.
// Run with node --expose-gc for steadier memory numbers (NODE_OPTIONS=--expose-gc).
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FieldMappingIndex, findJavaQueries, findLayoutsInFolder, impexCompletionAt, jarEntryOf, modelConstantResolver, parseImpex, parseItemsXml, readText, validateImpex } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { backofficeDiagnosticsByFile } from '../src/features/backoffice';
import { widgetDiagnosticsByFile } from '../src/features/backofficeWidgets';
import { diagnosticsByFile } from '../src/features/extensionConfig';
import { fxsContext } from '../src/features/flexibleSearch';
import { beansDiagnosticsByFile, itemsDiagnosticsByFile } from '../src/features/itemsChecks';
import { javaQueryDiagnostics } from '../src/features/javaQueries';
import { localizationDiagnosticsByFile } from '../src/features/localization';
import { beanSymbols, typeSymbols } from '../src/features/symbols';
import { attributeCompletionItems, typeCompletionItems } from '../src/features/typeItems';
import { springDiagnosticsByFile } from '../src/features/springChecks';
import { CheckSettings } from '../src/checkSettings';
import type { Cache } from '../src/fileCache';
import { projectProblemsByFile } from '../src/projectProblems';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const gc = (globalThis as { gc?: () => void }).gc;
const heapMb = () => {
  gc?.();
  return Math.round(process.memoryUsage().heapUsed / 1e6);
};
const time = <T>(run: () => T): [T, number] => {
  const started = performance.now();
  const value = run();
  return [value, Math.round((performance.now() - started) * 10) / 10];
};
/** Median of five runs, for steps that are fast enough to repeat. */
const median = (run: () => unknown): number => {
  const times = Array.from({ length: 5 }, () => time(run)[1]).sort((a, b) => a - b);
  return times[2]!;
};

function largest(dir: string, suffix: string, count: number, found: { file: string; size: number }[] = []): { file: string; size: number }[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'classes', 'testclasses', 'gensrc', '.git'].includes(entry.name)) largest(full, suffix, count, found);
    } else if (entry.name.endsWith(suffix)) found.push({ file: full, size: statSync(full).size });
  }
  return found.sort((a, b) => b.size - a.size).slice(0, count);
}

/** Wall time of background work, and the longest stretch it kept the event loop to itself. */
async function inBackground(run: () => Promise<unknown>): Promise<{ ms: number; longest: number }> {
  const started = performance.now();
  let last = started;
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 1);
  await run();
  clearInterval(timer);
  longest = Math.max(longest, performance.now() - last);
  return { ms: Math.round(performance.now() - started), longest: Math.round(longest) };
}

/** Caches that only the smoke reaches into: forgetting an entry makes the next read parse the file again, as after a change on disk. */
type CachesOf = { caches: Record<'items' | 'beans' | 'spring', Cache<unknown>> };

describe(`performance on ${project}`, () => {
  it('measures', async () => {
    const storage = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-perf-'));
    try {
      await measure(storage);
    } finally {
      rmSync(storage, { recursive: true, force: true });
    }
  });
});

async function measure(storage: string): Promise<void> {
  const lines = ['', `Performance on ${project}${gc ? '' : ' (no --expose-gc: memory is approximate)'}`];
  // What the editor has open: the edit below is made here, never on disk.
  const open = new Map<string, string>();
  const before = heapMb();
  const [cold, coldMs] = time(() => new Workspace(findLayoutsInFolder(project), storage, 'perf', (file) => open.get(file)).projects.map((p) => (p.load(), p)));
  const afterLoad = heapMb();
  const [warm, warmMs] = time(() => new Workspace(findLayoutsInFolder(project), storage, 'perf', () => undefined).projects.map((p) => (p.load(), p)));
  // What the projects loaded from the cache hold, besides the ones loaded without it; then let go.
  const warmHeap = heapMb() - afterLoad;
  warm.length = 0;
  lines.push(`  startup: ${coldMs} ms without cache, ${warmMs} ms with it; heap ${before} → ${afterLoad} MB (${warmHeap} MB loaded from the cache)`);
  // What a start reads: the cache files the load wrote.
  const cacheFiles = () => readdirSync(storage).filter((name) => name.endsWith('.json')).sort().map((name) => ({ name, size: statSync(path.join(storage, name)).size, mtimeMs: statSync(path.join(storage, name)).mtimeMs }));
  const sizes = cacheFiles();
  const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;
  lines.push(`  caches on disk: ${mb(sizes.reduce((n, f) => n + f.size, 0))} (${sizes.map((f) => `${f.name} ${f.size < 1e5 ? `${Math.round(f.size / 1024)} KB` : mb(f.size)}`).join(', ')})`);

  for (const p of cold) {
    const types = p.types;
    lines.push(`  ${p.layout.hybrisDir}: ${p.model.extensions.length} extensions, ${types.size} types, ${p.beans.size} beans, ${p.spring.files.size} Spring files`);
    // After a Java file in a scanned package changed: contexts, scans (from the cache) and the index.
    lines.push(`  Spring index rebuilt with component scans, before the jars are read: ${median(() => p.rebuildSpringIndex())} ms`);

    // What the server reads after loading, as it does it: a few files per turn of the event loop.
    const compiled = await inBackground(() => p.readCompiledInBackground());
    const jars = await inBackground(() => p.readJarsInBackground());
    lines.push(
      `  after loading: jars and class folders without sources ${compiled.ms} ms (longest stretch ${compiled.longest} ms), ` +
        `what the jars hold ${jars.ms} ms (longest stretch ${jars.longest} ms, ${p.jarContents?.classCount ?? 0} classes); ${p.spring.files.size} Spring files now`,
    );
    // The type localization files, read in the background after loading too.
    const heapBeforeLocalizations = heapMb();
    const localizations = await inBackground(() => p.localizations.warmInBackground());
    const localizationIndex = p.localizations.index();
    lines.push(
      `  type localization files read in the background: ${localizations.ms} ms (longest stretch ${localizations.longest} ms), ${localizationIndex.files.length} files, ` +
        `${localizationIndex.keyCount} keys; heap ${heapBeforeLocalizations} → ${heapMb()} MB; their checks ${median(() => localizationDiagnosticsByFile(p, false))} ms, ` +
        `with missing-name ${median(() => localizationDiagnosticsByFile(p, true))} ms`,
    );
    // The Backoffice widgets files and the widget definitions (on disk and in the jars): built when
    // first asked for (the first publish of problems) and again after the jars are read.
    const heapBeforeWidgets = heapMb();
    const [widgetIndex, widgetsColdMs] = time(() => p.widgets.index());
    const widgetsHeap = heapMb() - heapBeforeWidgets;
    const ownWidgets = widgetIndex.files.filter((f) => p.model.extensions.some((e) => e.name === f.source.extension && (e.area === 'custom' || e.area === 'other')));
    const rebuiltAfterEdit = median(() => {
      if (ownWidgets[0]) p.widgets.changed(ownWidgets[0].source.file, 'changed');
      p.widgets.index();
    });
    lines.push(
      `  Backoffice widgets: ${widgetIndex.files.length} widgets files, ${widgetIndex.definitions.length} definitions (${widgetIndex.definitions.filter((d) => d.file.includes('.jar!/')).length} in jars) read in ${widgetsColdMs} ms, ` +
        `heap +${widgetsHeap} MB; again after an edit ${rebuiltAfterEdit} ms; their checks ${median(() => widgetDiagnosticsByFile(p))} ms`,
    );
    // From here on as the server is once it's done reading.
    lines.push(`  Spring index rebuilt: ${median(() => p.rebuildSpringIndex())} ms`);
    const profiles = Array.from({ length: 5 }, () => p.profileSpringRebuild());
    const part = (key: keyof (typeof profiles)[number]) => Math.round(profiles.map((pr) => pr[key]).sort((a, b) => a - b)[2]! * 10) / 10;
    lines.push(`    of which contexts (properties, web.xml, imports, load order) ${part('contextsMs')} ms, component scans and configuration classes ${part('scansMs')} ms, registrations ${part('registrationsMs')} ms`);
    // A properties change lays the contexts out again; the index is the same either way.
  const signature = () =>
    JSON.stringify(
      p.spring.contexts.map((c) => [
        c.id,
        c.files,
        c.configClasses ?? [],
        c.unresolvedRoots ?? [],
        p.spring.namesIn(c.id).sort().map((name) => {
          const resolved = p.spring.resolve(c.id, name);
          return [name, resolved?.bean?.location.file, resolved?.bean?.location.range.start.line, resolved?.replaced.length];
        }),
      ]),
    );
  const kept = signature();
  const localProperties = path.join(p.layout.configDir, 'local.properties');
  lines.push(`  Spring index rebuilt after a properties change (contexts laid out again): ${median(() => p.updateFile(localProperties))} ms; same index as with the contexts kept: ${signature() === kept ? 'yes' : 'NO'}`);
  lines.push(`  Spring checks: ${median(() => springDiagnosticsByFile(p))} ms`);
  // OCC's field-level mappings, made again after each Spring rebuild (their classes' fields stay read).
  const fieldMappings = p.fieldMappings();
  lines.push(
    `  OCC field-level mappings: ${median(() => new FieldMappingIndex(p.spring, p.beans, (n) => p.classMembers.declaredFieldsOf(n)))} ms for ${fieldMappings.mappings.length} mappings, ` +
      `${fieldMappings.mappings.reduce((n, m) => n + m.levels.length, 0)} levels`,
  );
    const checks = new CheckSettings();
    const openText = (file: string) => open.get(file);
    lines.push(`  every check of the project (what publishing problems computes): ${median(() => projectProblemsByFile(p, checks, openText))} ms`);

    // Changes on disk, through the path the server takes for watched files. Nothing is written:
    // forgetting a file's cache entry makes it read and parsed again, as a changed file would be.
    const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
    const { caches } = p as unknown as CachesOf;
    const ownSpring = [...p.spring.files.values()].filter((f) => own.has(f.extension) && !jarEntryOf(f.file)).sort((a, b) => b.beans.length - a.beans.length);
    const batch = async (kind: 'items' | 'spring', files: string[]) => {
      for (const file of files) caches[kind].forget(file);
      const [, ms] = time(() => p.takeChanges(files.map((file) => ({ file, change: 'changed' as const }))));
      const [, saveMs] = time(() => p.saveCaches());
      return `${ms} ms, then saving the caches ${saveMs} ms`;
    };
    // One own Spring file changed, and the save that follows: which cache files it writes, and how long.
    const one = ownSpring[0];
    if (one) {
      p.saveCaches();
      const saves = Array.from({ length: 5 }, () => {
        const files = cacheFiles();
        caches.spring.forget(one.file);
        p.takeChanges([{ file: one.file, change: 'changed' }]);
        const [, ms] = time(() => p.saveCaches());
        const written = cacheFiles().filter((f) => files.find((g) => g.name === f.name)?.mtimeMs !== f.mtimeMs);
        return { ms, written };
      });
      const { written } = saves[0]!;
      lines.push(`  one own Spring file changed (${path.basename(one.file)}): the save after it ${saves.map((s) => s.ms).sort((a, b) => a - b)[2]} ms, writing ${written.map((f) => `${f.name} (${mb(f.size)})`).join(', ') || 'nothing'}`);
    }
    const springBatch = ownSpring.slice(0, 30).map((f) => f.file);
    lines.push(`  a batch of ${springBatch.length} changed Spring files on disk: ${await batch('spring', springBatch)}; same index after it: ${signature() === kept ? 'yes' : 'NO'}`);
    const itemsBatch = p.types.files.filter((f) => own.has(f.extension)).slice(0, 30).map((f) => f.file);
    lines.push(`  a batch of ${itemsBatch.length} changed items.xml files on disk: ${await batch('items', itemsBatch)}`);

    // An edit of an own Spring file, after the pause: the index updated, then the problems.
    const edited = ownSpring[0];
    if (edited) {
      const text = readText(edited.file);
      let n = 0;
      const update = median(() => {
        open.set(edited.file, `${text}${'\n'.repeat(++n % 2)}`);
        p.updateFile(edited.file);
      });
      const all = median(() => {
        open.set(edited.file, `${text}${'\n'.repeat(++n % 2)}`);
        p.updateFile(edited.file);
        projectProblemsByFile(p, checks, openText);
      });
      lines.push(`  an edit of ${path.basename(edited.file)} (${edited.beans.length} beans), no other file open: index updated ${update} ms; with every check after it ${all} ms`);
      open.delete(edited.file);
      p.updateFile(edited.file);
    }

    // Done on every configuration change (publishDiagnostics).
    lines.push(
      `  on each change: config ${median(() => diagnosticsByFile(p.model))} ms, items.xml checks ${median(() => itemsDiagnosticsByFile(p))} ms, ` +
        `beans.xml checks ${median(() => beansDiagnosticsByFile(p))} ms, Backoffice checks ${median(() => backofficeDiagnosticsByFile(p, () => undefined))} ms`,
    );
    const items = p.types.files.filter((f) => p.model.extensions.find((e) => e.name === f.extension)?.area === 'custom').sort((a, b) => b.attributes.length - a.attributes.length)[0];
    if (items) {
      const text = readText(items.file);
      lines.push(
        `  editing the largest custom items.xml (${items.attributes.length} attributes, ${Math.round(text.length / 1024)} KB): parse ${median(() => parseItemsXml(text, items.file, items.extension))} ms, ` +
          `rebuild the types ${median(() => p.updateFile(items.file))} ms`,
      );
    }

    const [, warm] = time(() => p.impex.warm(p.types));
    lines.push(`  ImpEx usage index: ${warm} ms for ${p.impex.impexFiles().length} files; heap now ${heapMb()} MB`);
    // In the background the longest stretch without giving way is one batch.
    const longest = { ms: 0 };
    const batches = async () => {
      const fresh = new (p.impex.constructor as new (...args: never[]) => typeof p.impex)(...([p.model, () => undefined] as never[]));
      let last = performance.now();
      const timer = setInterval(() => {
        const now = performance.now();
        longest.ms = Math.max(longest.ms, now - last);
        last = now;
      }, 1);
      await fresh.warmInBackground(p.types);
      clearInterval(timer);
    };
    void batches;
    await batches();
    lines.push(`    in the background: the server waits at most ${Math.round(longest.ms)} ms between batches`);

    const custom = p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other');
    const impex = custom.flatMap((e) => largest(path.join(e.dir, 'resources'), '.impex', 1)).sort((a, b) => b.size - a.size)[0];
    if (impex) {
      const text = readText(impex.file);
      const context = { types, propertyKeys: new Set(p.propertyMap().keys()), platformInstalled: Boolean(p.layout.platformDir) };
      lines.push(`  largest custom ImpEx (${Math.round(impex.size / 1024)} KB): parse ${median(() => parseImpex(text))} ms, parse and validate ${median(() => validateImpex(parseImpex(text), context))} ms`);
      const doc = parseImpex(text);
      const header = doc.blocks[0]?.header;
      if (header) lines.push(`    completion after the first header's ";": ${median(() => impexCompletionAt(doc, types, header.typeSpan.end + 1))} ms`);
    }
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
    const product = types.get('Product');
    lines.push(
      `  completion lists: all types ${median(() => typeCompletionItems(types, range))} ms (${typeCompletionItems(types, range).length} items)` +
        (product ? `, Product's attributes ${median(() => attributeCompletionItems(types, product, range))} ms (${attributeCompletionItems(types, product, range).length})` : ''),
    );
    lines.push(`  workspace symbols "Product": ${median(() => [...typeSymbols(types, 'Product'), ...beanSymbols(p.beans, p.spring, 'Product')])} ms`);

    const java = custom.flatMap((e) => largest(path.join(e.dir, 'src'), 'DaoImpl.java', 3)).sort((a, b) => b.size - a.size).slice(0, 3);
    for (const { file, size } of java) {
      const text = readText(file);
      const queries = findJavaQueries(text, modelConstantResolver(types));
      lines.push(
        `  Java ${path.basename(file)} (${Math.round(size / 1024)} KB, ${queries.length} queries): find ${median(() => findJavaQueries(text, modelConstantResolver(types)))} ms, ` +
          `check ${median(() => javaQueryDiagnostics(p, queries, text))} ms`,
      );
    }
    void fxsContext;
  }
  console.log(lines.join('\n') + '\n');
}
