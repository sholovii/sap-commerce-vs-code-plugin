// Validates every .impex file of the loaded extensions of HYBRIS_SMOKE_PROJECT (or the shop
// fixture) and summarizes the problems by kind, separately for custom and SAP extensions.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildTypeIndex, discoverProject, findLayoutsInFolder, parseImpex, projectProperties, readProperties, validateImpex } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

function impexFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses'].includes(entry.name)) impexFiles(full, found);
    else if (entry.name.endsWith('.impex')) found.push(full);
  }
  return found;
}

describe(`ImpEx validation on ${project}`, () => {
  it('summarizes problems', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const keys = new Set(projectProperties(model).keys());
      if (layout.platformDir) for (const k of readProperties(path.join(layout.platformDir, 'project.properties')).keys()) keys.add(k);
      const context = { types, propertyKeys: keys, platformInstalled: Boolean(layout.platformDir) };
      const lines = ['', `ImpEx validation on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (area === 'custom' ? e.area === 'custom' || e.area === 'other' : e.area === 'platform' || e.area === 'modules'));
        const files = extensions.flatMap((e) => impexFiles(path.join(e.dir, 'resources')));
        const byCode = new Map<string, string[]>();
        const started = performance.now();
        for (const file of files) {
          const text = readFileSync(file, 'utf8');
          const doc = parseImpex(text);
          for (const p of validateImpex(doc, context)) {
            const line = doc.lines.positionAt(p.span.start).line;
            const key = `${p.severity} ${p.code}`;
            byCode.set(key, [...(byCode.get(key) ?? []), `${path.relative(layout.hybrisDir, file)}:${line + 1}: ${p.message} | ${text.split(/\r?\n/)[line]?.trim().slice(0, 90)}`]);
          }
        }
        lines.push(`  ${area}: ${files.length} files in ${Math.round(performance.now() - started)} ms`);
        // CODES=unknown-type,unknown-macro prints only those.
        const codes = process.env.CODES?.split(',');
        for (const [key, samples] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          if (codes && !codes.some((c) => key.endsWith(` ${c}`))) continue;
          lines.push(`    ${samples.length} × ${key}`, ...samples.slice(0, Number(process.env.SAMPLES ?? 3)).map((s) => `        ${s}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
