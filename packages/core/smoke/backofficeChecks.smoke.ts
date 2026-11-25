// Runs the Backoffice config checks on HYBRIS_SMOKE_PROJECT (or the shop fixture): problems in
// custom extensions, and as a false-positive check, in SAP's. SAMPLES=n samples per kind.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { backofficeConfigPath, buildTypeIndex, checkBackoffice, discoverProject, findLayoutsInFolder, parseBackofficeConfig } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);

describe(`Backoffice config checks on ${project}`, () => {
  it('summarizes the problems', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const files = model.extensions
        .map((e) => ({ e, f: backofficeConfigPath(e.dir, e.name) }))
        .filter((x) => existsSync(x.f))
        .map((x) => parseBackofficeConfig(readFileSync(x.f, 'utf8'), x.f, x.e.name));
      const custom = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const extensions = new Set(model.extensions.map((e) => e.name));
      const lines = ['', `Backoffice config checks on ${layout.hybrisDir}: ${files.length} files`];
      for (const area of ['custom', 'sap'] as const) {
        const started = performance.now();
        const problems = checkBackoffice(files, types, { platformInstalled: Boolean(layout.platformDir), extensions, isOwn: (e) => custom.has(e) === (area === 'custom') });
        lines.push(`  ${area}: ${problems.length} problems in ${Math.round(performance.now() - started)} ms`);
        const byCode = new Map<string, typeof problems>();
        for (const p of problems) byCode.set(`${p.severity} ${p.code}`, [...(byCode.get(`${p.severity} ${p.code}`) ?? []), p]);
        for (const [key, list] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          lines.push(`    ${list.length} × ${key}`, ...list.slice(0, SAMPLES).map((p) => `        ${path.relative(layout.hybrisDir, p.location.file)}:${p.location.range.start.line + 1}: ${p.message}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
