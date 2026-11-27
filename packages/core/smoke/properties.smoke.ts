// Configuration properties of HYBRIS_SMOKE_PROJECT (or the shop fixture), with the optional
// config folder of HYBRIS_OPT_CONFIG_DIR: the files read, in order; the keys; where the own
// extensions read properties (Java, Spring XML, ImpEx); keys defined twice in one file; and keys
// read without a default that no file defines. KEYS=a,b,c prints each key's chain of files.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  buildPropertyIndex,
  discoverProject,
  findLayoutsInFolder,
  impexPropertyUses,
  javaPropertyUses,
  JavaFiles,
  LineIndex,
  readText,
  setByPlatform,
  springPropertyUses,
  type PropertyUse,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SKIPPED = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin', '.git']);

function filesUnder(dir: string, accept: (name: string) => boolean, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name) && !entry.name.startsWith('.')) filesUnder(full, accept, found);
    } else if (accept(entry.name)) found.push(full);
  }
  return found;
}

describe(`Configuration properties on ${project}`, () => {
  it('indexes them and finds where they are read', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const times: number[] = [];
      let index = buildPropertyIndex({ layout, extensions: model.extensions, optionalConfigDir: process.env.HYBRIS_OPT_CONFIG_DIR });
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        index = buildPropertyIndex({ layout, extensions: model.extensions, optionalConfigDir: process.env.HYBRIS_OPT_CONFIG_DIR });
        times.push(Math.round(performance.now() - started));
      }
      const byKind = new Map<string, number>();
      for (const s of index.sources) byKind.set(s.kind, (byKind.get(s.kind) ?? 0) + 1);
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const ownExtensions = model.extensions.filter((e) => own.has(e.name));
      const ownDefinitions = [...index.keys()].flatMap((k) => index.definitions(k)).filter((d) => (d.extension && own.has(d.extension)) || d.kind === 'local' || d.kind === 'optional');
      const lines = [
        '',
        `Properties of ${layout.hybrisDir}: built in ${times.join(', ')} ms`,
        `  files read: ${index.sources.length} (${[...byKind].map(([k, n]) => `${k} ${n}`).join(', ')}); optional folder: ${index.optionalConfig ? `${index.optionalConfig.dir} (from ${index.optionalConfig.from})` : 'none'}`,
        `  keys: ${[...index.keys()].length}; defined in own extensions, local.properties and the optional folder: ${ownDefinitions.length}`,
      ];
      for (const s of index.sources.filter((s) => s.kind !== 'extension' || own.has(s.extension!))) lines.push(`    ${s.kind}${s.extension ? ` ${s.extension}` : ''}: ${path.relative(layout.hybrisDir, s.file)}`);

      // Defined twice in one file.
      const duplicates: string[] = [];
      for (const source of index.sources) {
        if (source.kind !== 'local' && source.kind !== 'optional' && !(source.extension && own.has(source.extension))) continue;
        const seen = new Map<string, number>();
        for (const d of index.definitionsIn(source.file)) {
          if (seen.has(d.key)) duplicates.push(`${path.relative(layout.hybrisDir, source.file)}:${d.keyRange.start.line + 1}: ${d.key} (first on line ${seen.get(d.key)! + 1})`);
          else seen.set(d.key, d.keyRange.start.line);
        }
      }
      lines.push(`  defined twice in one file: ${duplicates.length}`, ...duplicates.map((d) => `    ${d}`));

      // Uses in the own extensions.
      const started = performance.now();
      const roots = new JavaFiles(model).roots.filter((r) => r.extension && own.has(r.extension) && !r.folder?.endsWith('gensrc'));
      const javaFiles = roots.flatMap((r) => filesUnder(r.dir, (n) => n.endsWith('.java')));
      const springFiles = ownExtensions.flatMap((e) => [
        ...filesUnder(path.join(e.dir, 'resources'), (n) => n.endsWith('.xml')),
        ...filesUnder(path.join(e.dir, 'web', 'webroot', 'WEB-INF'), (n) => n.endsWith('.xml')),
        ...filesUnder(path.join(e.dir, 'acceleratoraddon', 'web', 'webroot', 'WEB-INF'), (n) => n.endsWith('.xml')),
      ]);
      const impexFiles = ownExtensions.flatMap((e) => filesUnder(path.join(e.dir, 'resources'), (n) => n.endsWith('.impex')));
      const uses: { kind: string; file: string; text: string; use: PropertyUse }[] = [];
      for (const file of javaFiles) {
        const text = readText(file);
        for (const use of javaPropertyUses(text)) uses.push({ kind: 'java', file, text, use });
      }
      for (const file of springFiles) {
        const text = readText(file);
        if (!/<beans\b|<beans:beans\b/.test(text)) continue;
        for (const use of springPropertyUses(text)) uses.push({ kind: 'springXml', file, text, use });
      }
      for (const file of impexFiles) {
        const text = readText(file);
        for (const use of impexPropertyUses(text)) uses.push({ kind: 'impex', file, text, use });
      }
      const scanMs = Math.round(performance.now() - started);
      const count = (kind: string, test: (u: PropertyUse) => boolean = () => true) => uses.filter((u) => u.kind === kind && test(u.use)).length;
      lines.push(
        `  files scanned: ${javaFiles.length} Java, ${springFiles.length} XML, ${impexFiles.length} ImpEx, in ${scanMs} ms`,
        `  uses: Java ${count('java')} (${count('java', (u) => Boolean(u.constant))} through a constant, ${count('java', (u) => u.hasDefault)} with a default), Spring XML ${count('springXml')} (${count('springXml', (u) => u.hasDefault)} with a default), ImpEx ${count('impex')}`,
        `  uses whose key no file defines: ${uses.filter((u) => !index.has(u.use.key)).length}`,
      );
      const inTests = (file: string) => /[\\/]testsrc[\\/]/.test(file);
      const unknown = uses.filter((u) => u.kind !== 'impex' && !u.use.hasDefault && !index.has(u.use.key) && !setByPlatform(u.use.key) && !inTests(u.file));
      lines.push(`  read without a default, defined nowhere (Java and Spring XML, not in tests): ${unknown.length}, ${new Set(unknown.map((u) => u.use.key)).size} keys`);
      for (const u of unknown) {
        const line = new LineIndex(u.text).positionAt(u.use.span.start).line + 1;
        lines.push(`    ${u.kind} ${path.basename(u.file)}:${line}: ${u.use.key}${u.use.constant ? ` (${u.use.constant})` : ''}`);
      }
      for (const key of process.env.KEYS?.split(',') ?? []) {
        lines.push(`  ${key} = ${index.value(key) ?? '(not defined)'}`);
        for (const d of index.definitions(key)) lines.push(`    ${d.kind}${d.extension ? ` ${d.extension}` : ''} ${path.relative(layout.hybrisDir, d.file)}:${d.keyRange.start.line + 1} = ${d.value}`);
      }
      console.log(lines.join('\n'));
    }
  });
});
