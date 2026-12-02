// The lenses on injected fields and setters on HYBRIS_SMOKE_PROJECT (or the shop fixture): the
// injections of the own Java (src and web code; test folders apart), and of them the ones whose
// lens resolves, by annotation; how many @Autowired ones the type check leaves without a lens;
// and the time of the lens request on the file with the most injections (RUNS=n runs, 5 by default).
// SAMPLES=n names without a bean shown.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, injectedBeanName, parseJavaInjections, readText, type JavaInjection } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { javaCodeLenses, type JavaProject } from '../src/features/java';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const RUNS = Number(process.env.RUNS ?? 5);
const SAMPLES = Number(process.env.SAMPLES ?? 0);

function javaFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) javaFiles(full, found);
    else if (entry.name.endsWith('.java')) found.push(full);
  }
  return found;
}

const kindOf = (i: JavaInjection) =>
  `${i.annotation === 'Inject' ? '@Inject' : `@${i.annotation}`}${i.annotation === 'Resource' ? (i.resourceName ? ' (name)' : '') : i.qualifier ? ' (@Qualifier)' : ''} ${i.member}`;
const key = (r: { start: { line: number; character: number } }) => `${r.start.line}:${r.start.character}`;

describe(`Injected beans on ${project}`, () => {
  it('counts the injections and the lenses that resolve', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const out = ['', `Injected beans of ${p.layout.hybrisDir}`];
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      // The same project without the supertypes: every bean of the name gets its lens.
      const untyped: JavaProject = {
        model: p.model,
        types: p.types,
        beans: p.beans,
        spring: p.spring,
        java: p.java,
      };

      // The first lens request on the busiest file, before anything else asked for its classes.
      let first: number | undefined;
      const sources = (tests: boolean) =>
        p.java.roots.filter((r) => r.extension && own.has(r.extension) && !r.folder?.includes('gensrc') && r.folder?.includes('testsrc') === tests).flatMap((r) => javaFiles(r.dir));
      const ownFiles = sources(false);
      const busiestFirst = ownFiles
        .map((file) => ({
          file,
          n: parseJavaInjections(readText(file)).length,
        }))
        .reduce((a, b) => (b.n > a.n ? b : a), { file: '', n: 0 });
      if (busiestFirst.n) {
        const started = performance.now();
        javaCodeLenses(p, busiestFirst.file, readText(busiestFirst.file));
        first = performance.now() - started;
      }

      for (const tests of [false, true]) {
        const counts = new Map<string, { read: number; shown: number; untyped: number }>();
        let busiest: { file: string; injections: number } | undefined;
        const missing: string[] = [];
        let files = 0;
        for (const file of tests ? sources(true) : ownFiles) {
          const text = readText(file);
          const injections = parseJavaInjections(text);
          if (!injections.length) continue;
          files++;
          if (!busiest || injections.length > busiest.injections) busiest = { file, injections: injections.length };
          const shown = new Set(javaCodeLenses(p, file, text).map((l) => key(l.range)));
          const shownUntyped = new Set(javaCodeLenses(untyped, file, text).map((l) => key(l.range)));
          for (const injection of injections) {
            const count = counts.get(kindOf(injection)) ?? {
              read: 0,
              shown: 0,
              untyped: 0,
            };
            count.read++;
            if (shown.has(key(injection.annotationRange))) count.shown++;
            else if (missing.length < SAMPLES) missing.push(`${path.relative(p.layout.hybrisDir, file)}:${injection.annotationRange.start.line + 1} ${injectedBeanName(injection)}`);
            if (shownUntyped.has(key(injection.annotationRange))) count.untyped++;
            counts.set(kindOf(injection), count);
          }
        }
        const total = [...counts.values()].reduce(
          (t, c) => ({
            read: t.read + c.read,
            shown: t.shown + c.shown,
            untyped: t.untyped + c.untyped,
          }),
          { read: 0, shown: 0, untyped: 0 },
        );
        out.push(`  ${tests ? 'test folders' : 'own code'}: ${total.read} injections in ${files} files, ${total.shown} lenses (${total.untyped - total.shown} more without the type check)`);
        for (const [kind, c] of [...counts].sort((a, b) => b[1].read - a[1].read)) {
          out.push(`    ${kind}: ${c.read} read, ${c.shown} lenses (${((100 * c.shown) / c.read).toFixed(0)}%)${c.untyped !== c.shown ? `, ${c.untyped - c.shown} left out by the type check` : ''}`);
        }
        out.push(...missing.map((m) => `      no lens: ${m}`));
        if (busiest && !tests) {
          const text = readText(busiest.file);
          const ms: number[] = [];
          for (let i = 0; i < RUNS; i++) {
            const started = performance.now();
            javaCodeLenses(p, busiest.file, text);
            ms.push(performance.now() - started);
          }
          out.push(`  lens request on the file with the most injections (${busiest.injections}): ${first?.toFixed(1)} ms the first time, then ${ms.map((m) => m.toFixed(1)).join(', ')} ms`);
        }
      }
      console.log(out.join('\n') + '\n');
    }
  });
});
