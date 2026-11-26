// What the server spends on HYBRIS_SMOKE_PROJECT (or the shop fixture): startup with and without
// the cache, memory, the work done on every configuration change, and typical requests.
// Run with node --expose-gc for steadier memory numbers (NODE_OPTIONS=--expose-gc).
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findJavaQueries, findLayoutsInFolder, impexCompletionAt, modelConstantResolver, parseImpex, parseItemsXml, readText, validateImpex } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { backofficeDiagnosticsByFile } from '../src/features/backoffice';
import { diagnosticsByFile } from '../src/features/extensionConfig';
import { fxsContext } from '../src/features/flexibleSearch';
import { beansDiagnosticsByFile, itemsDiagnosticsByFile } from '../src/features/itemsChecks';
import { javaQueryDiagnostics } from '../src/features/javaQueries';
import { beanSymbols, typeSymbols } from '../src/features/symbols';
import { attributeCompletionItems, typeCompletionItems } from '../src/features/typeItems';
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

describe(`performance on ${project}`, () => {
  it('measures', async () => {
    const storage = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-perf-'));
    const lines = ['', `Performance on ${project}${gc ? '' : ' (no --expose-gc: memory is approximate)'}`];
    const before = heapMb();
    const [cold, coldMs] = time(() => new Workspace(findLayoutsInFolder(project), storage, 'perf', () => undefined).projects.map((p) => (p.load(), p)));
    const afterLoad = heapMb();
    const [, warmMs] = time(() => new Workspace(findLayoutsInFolder(project), storage, 'perf', () => undefined).projects.map((p) => p.load()));
    rmSync(storage, { recursive: true, force: true });
    lines.push(`  startup: ${coldMs} ms without cache, ${warmMs} ms with it; heap ${before} → ${afterLoad} MB`);

    for (const p of cold) {
      const types = p.types;
      lines.push(`  ${p.layout.hybrisDir}: ${p.model.extensions.length} extensions, ${types.size} types, ${p.beans.size} beans, ${p.spring.files.size} Spring files`);
      // After a Java file in a scanned package changed: contexts, scans (from the cache) and the index.
      lines.push(`  Spring index rebuilt with component scans: ${median(() => p.rebuildSpringIndex())} ms`);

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
  });
});
