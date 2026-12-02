// The lenses on injected fields and setters on HYBRIS_SMOKE_PROJECT (or the shop fixture): the
// injections of the own Java (src and web code; test folders apart), and of them the ones whose
// lens resolves by name, by annotation; how many @Autowired ones the type check leaves without a
// lens; and the time of the lens request on the file with the most injections (RUNS=n runs, 5 by
// default). Then the beans by type: how long reading them takes (RUNS times, from cold class
// caches and from the project's), how big they are, and of the injections the name leaves, how
// many have one candidate, several or none, or aren't looked up (and why); the lenses then.
// SAMPLES=n names without a bean shown, and n injections of each outcome by type.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  buildBeanTypeIndexNow,
  chooseByType,
  findLayoutsInFolder,
  injectedBeanName,
  javaCode,
  noTypeLookup,
  parseJavaInjections,
  parseJavaOutline,
  readText,
  type BeanTypeIndex,
  type JavaInjection,
} from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { ClassMembersIndex } from '../src/classMembers';
import { contextOf, javaCodeLenses, qualifiedTypes, type JavaProject } from '../src/features/java';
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
      // By name only, as 20.1 had it: the supertypes, no beans by type.
      const byName: JavaProject = { ...untyped, supertypesOf: (c) => p.supertypesOf(c) };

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
        javaCodeLenses(byName, busiestFirst.file, readText(busiestFirst.file));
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
          const shown = new Set(javaCodeLenses(byName, file, text).map((l) => key(l.range)));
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
            javaCodeLenses(byName, busiest.file, text);
            ms.push(performance.now() - started);
          }
          out.push(`  lens request on the file with the most injections (${busiest.injections}): ${first?.toFixed(1)} ms the first time, then ${ms.map((m) => m.toFixed(1)).join(', ')} ms`);
        }
      }

      // The beans by type as the server reads them, the first time: a few classes per turn of the event loop.
      const asServer = performance.now();
      await p.buildBeanTypesInBackground();
      const asServerMs = performance.now() - asServer;
      // Then from cold class caches (a new ClassMembersIndex each run), and from the project's.
      const fresh = () => new ClassMembersIndex(p.java, () => p.jarContents, () => p.sourceClassIndex().names, (c) => p.sourceFileOf(c));
      const timedBuild = (supertypes: (c: string) => readonly string[] | undefined): [BeanTypeIndex, number] => {
        const started = performance.now();
        const index = buildBeanTypeIndexNow(p.spring, supertypes);
        return [index, performance.now() - started];
      };
      const cold: number[] = [];
      for (let i = 0; i < Math.max(RUNS, 3); i++) {
        const members = fresh();
        cold.push(timedBuild(members.supertypesReader())[1]);
      }
      const warm: number[] = [];
      let index: BeanTypeIndex | undefined;
      for (let i = 0; i < Math.max(RUNS, 3); i++) {
        const [built, ms] = timedBuild(p.classMembers.supertypesReader());
        index = built;
        warm.push(ms);
      }
      // With NODE_OPTIONS=--expose-gc: what the class cache keeps of a build, and what one index takes.
      const gc = (globalThis as { gc?: () => void }).gc;
      let heap = '';
      if (gc) {
        const settle = async () => {
          for (let i = 0; i < 3; i++) {
            await new Promise((resolve) => setImmediate(resolve));
            gc();
          }
          return process.memoryUsage().heapUsed;
        };
        const members = fresh();
        const empty = await settle();
        const first = buildBeanTypeIndexNow(p.spring, members.supertypesReader());
        const filled = await settle();
        const second = buildBeanTypeIndexNow(p.spring, members.supertypesReader());
        const more = await settle();
        heap = `; on the heap: ${((filled - empty) / 1e6).toFixed(1)} MB for the first (the class cache filled), ${((more - filled) / 1e6).toFixed(1)} MB for one more`;
        if (first.stats.entries !== second.stats.entries) heap += ' (not the same)';
      }
      const stats = index!.stats;
      out.push(
        `  beans by type: ${stats.beans} bean definitions in ${p.spring.contexts.length} contexts; left out ${stats.withoutClass} without a class (or made by a factory), ${stats.factoryBeans} FactoryBeans, ${stats.notCandidates} not autowire candidates`,
        `    ${stats.classesRead} classes read (${stats.unreadable} unreadable), ${stats.entries} entries (a bean under each of its types)${heap}`,
        `    read as the server does, the first time: ${asServerMs.toFixed(0)} ms; at once from cold class caches in ${cold.map((m) => m.toFixed(0)).join(', ')} ms; again from the project's in ${warm.map((m) => m.toFixed(0)).join(', ')} ms`,
      );
      const withTypes: JavaProject = { ...byName, beanTypes: () => index };

      for (const tests of [false, true]) {
        const outcomes = new Map<string, number>();
        const samples = new Map<string, string[]>();
        const note = (outcome: string, sample: string) => {
          outcomes.set(outcome, (outcomes.get(outcome) ?? 0) + 1);
          const list = samples.get(outcome) ?? [];
          if (list.length < SAMPLES) list.push(sample);
          samples.set(outcome, list);
        };
        let lensesByName = 0;
        let lensesNow = 0;
        let changed = 0;
        let left = 0;
        for (const file of tests ? sources(true) : ownFiles) {
          const text = readText(file);
          const injections = parseJavaInjections(text);
          if (!injections.length) continue;
          const prepared = javaCode(text);
          const outline = parseJavaOutline(text, prepared);
          const typeOf = qualifiedTypes(file, outline);
          const context = contextOf(p, file);
          const before = new Map(javaCodeLenses(byName, file, text).map((l) => [key(l.range), l.command?.title]));
          const after = new Map(javaCodeLenses(withTypes, file, text).map((l) => [key(l.range), l.command?.title]));
          for (const injection of injections) {
            const at = key(injection.annotationRange);
            const where = `${path.relative(p.layout.hybrisDir, file)}:${injection.annotationRange.start.line + 1} ${injection.type} ${injectedBeanName(injection)}`;
            if (before.has(at)) lensesByName++;
            if (after.has(at)) lensesNow++;
            if (before.has(at) && after.has(at) && before.get(at) !== after.get(at)) note('by name before, another bean now (a primary bean of the type)', `${where} ${before.get(at)} -> ${after.get(at)}`);
            if (before.has(at)) continue;
            left++;
            const type = typeOf(injection.type);
            const reason = noTypeLookup(injection, type);
            if (reason) {
              note(`not looked up: ${reason}${injection.annotation === 'Resource' ? ' (@Resource)' : ''}`, where);
              continue;
            }
            const choice = chooseByType(index!.candidates(context, type!));
            const outcome = !choice ? 'none' : choice.how === 'several' ? 'several' : `one (${choice.how})`;
            note(`${outcome}${after.has(at) ? '' : ', no lens'}`, `${where} ${choice?.beans.map((b) => b.bean.id ?? b.className).join(' ') ?? ''}`);
          }
          if ([...after].some(([k, t]) => before.get(k) !== t)) changed++;
        }
        out.push(`  ${tests ? 'test folders' : 'own code'}: ${left} injections without a lens by name; ${lensesByName} lenses by name, ${lensesNow} now (${changed} files changed)`);
        for (const [outcome, n] of [...outcomes].sort((a, b) => b[1] - a[1])) {
          out.push(`    ${outcome}: ${n}`);
          out.push(...(samples.get(outcome) ?? []).map((s) => `      ${s}`));
        }
      }
      if (busiestFirst.n) {
        const text = readText(busiestFirst.file);
        const ms: number[] = [];
        for (let i = 0; i < RUNS; i++) {
          const started = performance.now();
          javaCodeLenses(withTypes, busiestFirst.file, text);
          ms.push(performance.now() - started);
        }
        out.push(`  lens request with the beans by type on the file with the most injections: ${ms.map((m) => m.toFixed(1)).join(', ')} ms`);
      }
      console.log(out.join('\n') + '\n');
    }
  });
});
