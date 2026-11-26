// Runs the items.xml checks on HYBRIS_SMOKE_PROJECT (or the shop fixture) and summarizes the
// problems in custom extensions by kind. CODES=a,b prints only those; SAMPLES=n samples each.
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildTypeIndex, checkItems, dependencyChecker, discoverProject, findLayoutsInFolder, isSapExtension } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);

describe(`items.xml checks on ${project}`, () => {
  it('summarizes the problems', () => {
    const codes = process.env.CODES?.split(',');
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const started = performance.now();
      const problems = checkItems(types, { platformInstalled: Boolean(layout.platformDir), isOwn: (e) => own.has(e), requires: dependencyChecker(model), isSap: (e) => model.extensions.some((x) => x.name === e && isSapExtension(x)) });
      const lines = ['', `items.xml checks on ${layout.hybrisDir}: ${problems.length} problems in ${own.size} custom extensions, ${Math.round(performance.now() - started)} ms`];
      const byCode = new Map<string, typeof problems>();
      for (const p of problems) byCode.set(`${p.severity} ${p.code}`, [...(byCode.get(`${p.severity} ${p.code}`) ?? []), p]);
      for (const [key, list] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
        if (codes && !codes.some((c) => key.endsWith(` ${c}`))) continue;
        lines.push(`  ${list.length} × ${key}`, ...list.slice(0, SAMPLES).map((p) => `      ${path.relative(layout.hybrisDir, p.location.file)}:${p.location.range.start.line + 1}: ${p.message}`));
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
