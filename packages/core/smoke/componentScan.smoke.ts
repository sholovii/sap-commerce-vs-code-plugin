// Component scanning on HYBRIS_SMOKE_PROJECT (or the shop fixture): how long the Spring index
// takes with and without it, how many beans scans add, and how many @Resource/@Qualifier names
// of custom Java code resolve before and after. SAMPLES=n unresolved names shown.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildSpringIndex, ComponentScanner, discoverProject, findLayoutsInFolder, JavaFiles, parseJavaOutline, readText, type SpringIndex } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 5);

function javaFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) javaFiles(full, found);
    else if (entry.name.endsWith('.java')) found.push(full);
  }
  return found;
}

describe(`Component scanning on ${project}`, () => {
  it('summarizes what scans add', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const java = new JavaFiles(model);
      const timed = <T>(f: () => T): [T, number] => {
        const started = performance.now();
        const value = f();
        return [value, Math.round(performance.now() - started)];
      };
      const [without, withoutMs] = timed(() => buildSpringIndex(model, { beans: () => [] }));
      const scanner = new ComponentScanner(model, java);
      const [withScans, withMs] = timed(() => buildSpringIndex(model, scanner));
      const [, againMs] = timed(() => buildSpringIndex(model, scanner));
      const scans = [...withScans.files.values()].reduce((n, f) => n + f.scans.length, 0);
      const lines = [
        '',
        `Component scanning on ${layout.hybrisDir}`,
        `  Spring index: ${withoutMs} ms without scans, ${withMs} ms with (${againMs} ms again, listings kept); ${scans} scans, ${scanner.seen.size} Java files read, ${scanner.found.size} components`,
      ];
      // What Java adds, per kind, over all contexts.
      const kinds = new Map<string, number>();
      const seenBeans = new Set<unknown>();
      for (const context of withScans.contexts) {
        for (const name of withScans.namesIn(context.id)) {
          const bean = withScans.resolve(context.id, name)?.bean;
          if (!bean || seenBeans.has(bean) || !(bean.scanned || bean.beanMethod)) continue;
          seenBeans.add(bean);
          const kind = `${bean.beanMethod ? '@Bean' : 'scanned'}${bean.compiled ? ' (compiled)' : ''}`;
          kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        }
      }
      lines.push(`  beans from Java: ${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}; ${scanner.compiledRootsRead.size} jars and class folders read`);
      const custom = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      // As the server picks it: the context with a bean of the class (or a scan of its package),
      // a web module's own context for its web code, a storefront's for an addon's.
      const contextOf = (spring: SpringIndex, root: { extension?: string; folder?: string }, file: string) => {
        const contexts = spring.contextsOfClass(java.qualifiedNameOf(file) ?? '');
        const web = contexts.find((c) => c.startsWith('web:'));
        if (web && !contexts.some((c) => c === 'core' || c === 'global')) return web;
        if (root.folder === 'src') return 'core';
        // A Backoffice extension's code: the Backoffice's context, with the modules' beans.
        if (root.folder?.startsWith('backoffice')) return spring.contexts.find((c) => c.backofficeModules)?.id ?? 'core';
        if (spring.context(`web:${root.extension}`)) return `web:${root.extension}`;
        const storefront = model.extensions.find((e) => e.webModule && root.extension && e.requires.includes(root.extension));
        return storefront && spring.context(`web:${storefront.name}`) ? `web:${storefront.name}` : 'core';
      };
      let names = 0;
      const unresolved = { before: [] as string[], after: [] as string[] };
      for (const root of java.roots.filter((r) => r.extension && custom.has(r.extension) && !r.folder?.includes('testsrc') && !r.folder?.includes('gensrc'))) {
        for (const file of javaFiles(root.dir)) {
          const text = readText(file);
          if (!text.includes('@Resource') && !text.includes('@Qualifier')) continue;
          for (const bean of parseJavaOutline(text).beanNames) {
            names++;
            const at = `${path.relative(layout.hybrisDir, file)}:${bean.valueRange.start.line + 1} ${bean.name}`;
            if (!without.resolve(contextOf(without, root, file), bean.name)) unresolved.before.push(at);
            if (!withScans.resolve(contextOf(withScans, root, file), bean.name)) unresolved.after.push(at);
          }
        }
      }
      lines.push(`  @Resource/@Qualifier names in custom code: ${names}; unresolved ${unresolved.before.length} without scans, ${unresolved.after.length} with`);
      lines.push(...unresolved.after.slice(0, SAMPLES).map((s) => `      ${s}`));
      console.log(lines.join('\n') + '\n');
    }
  });
});
