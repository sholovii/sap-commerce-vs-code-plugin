// Document ids in the ImpEx files of the own extensions of HYBRIS_SMOKE_PROJECT (or the shop
// fixture): how many are defined and used, how many uses no row of the file defines (and of
// those, how many are defined in a later row, or in another file), and ids defined twice; with
// examples. What the two id checks report comes from here.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildTypeIndex, discoverProject, documentIdRepeats, documentIds, findLayoutsInFolder, parseImpex, readText, validateImpex } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 5);

function impexFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses'].includes(entry.name)) impexFiles(full, found);
    else if (entry.name.endsWith('.impex')) found.push(full);
  }
  return found;
}

describe(`ImpEx document ids on ${project}`, () => {
  it('counts definitions, uses and what the checks report', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      for (const area of ['custom', 'sap'] as const) {
      const files = model.extensions
        .filter((e) => (area === 'custom' ? e.area === 'custom' || e.area === 'other' : e.area === 'platform' || e.area === 'modules'))
        .flatMap((e) => impexFiles(path.join(e.dir, 'resources')));
      const counts = { files: files.length, withIds: 0, columns: 0, definitions: 0, uses: 0, earlier: 0, later: 0, otherFile: 0, nowhere: 0, noColumn: 0, repeats: 0 };
      const verdicts = new Map<string, number>();
      const samples = new Map<string, string[]>();
      const sample = (key: string, text: string) => samples.set(key, [...(samples.get(key) ?? []), text]);
      const parsed = files.map((file) => ({ file, text: readText(file) })).map(({ file, text }) => ({ file, text, doc: parseImpex(text) }));
      // Every id defined in any of the files, to tell an id from another file from one defined nowhere.
      const everywhere = new Map<string, Set<string>>();
      for (const { file, doc } of parsed) {
        for (const d of documentIds(doc, types).definitions) {
          const key = `${d.qualifier}\u0000${d.value}`;
          everywhere.set(key, (everywhere.get(key) ?? new Set()).add(file));
        }
      }
      const problems = new Map<string, number>();
      const started = performance.now();
      for (const { file, text, doc } of parsed) {
        const ids = documentIds(doc, types);
        if (!ids.columns.length) continue;
        counts.withIds++;
        counts.columns += ids.columns.length;
        counts.definitions += ids.definitions.length;
        counts.uses += ids.uses.length;
        const lines = text.split(/\r?\n/);
        const where = (offset: number) => {
          const line = doc.lines.positionAt(offset).line;
          return `${path.relative(layout.hybrisDir, file)}:${line + 1}: ${lines[line]?.trim().slice(0, 100)}`;
        };
        const qualifiers = new Set(ids.columns.filter((c) => c.role === 'definition').map((c) => c.qualifier));
        const byKey = new Map<string, number[]>();
        for (const d of ids.definitions) {
          const key = `${d.qualifier}\u0000${d.value}`;
          byKey.set(key, [...(byKey.get(key) ?? []), d.span.start]);
        }
        for (const use of ids.uses) {
          const defined = byKey.get(`${use.qualifier}\u0000${use.value}`) ?? [];
          if (defined.some((start) => start < use.span.start)) counts.earlier++;
          else if (defined.length) {
            counts.later++;
            sample('defined in a later row', where(use.span.start));
          } else if (everywhere.has(`${use.qualifier}\u0000${use.value}`)) {
            counts.otherFile++;
            sample('defined in another file only', where(use.span.start));
          } else {
            counts.nowhere++;
            if (!qualifiers.has(use.qualifier)) counts.noColumn++;
            sample('defined nowhere', `&${use.qualifier} "${use.value}" ${where(use.span.start)}`);
          }
        }
        for (const { first, second } of documentIdRepeats(doc, types)) {
          counts.repeats++;
          verdicts.set(second.verdict, (verdicts.get(second.verdict) ?? 0) + 1);
          const firstLine = doc.lines.positionAt(first.span.start).line + 1;
          sample(`defined again: ${second.verdict}`, `&${first.qualifier} "${first.value}" ${where(second.value.span.start)} (first on line ${firstLine})`);
        }
        for (const p of validateImpex(doc, { types, platformInstalled: Boolean(layout.platformDir) })) {
          if (p.code.includes('document-id')) problems.set(`${p.severity} ${p.code}`, (problems.get(`${p.severity} ${p.code}`) ?? 0) + 1);
        }
      }
      const lines = ['', `Document ids in ${area === 'custom' ? 'the own' : "SAP's"} extensions of ${layout.hybrisDir}`, `  ${JSON.stringify(counts)} (${Math.round(performance.now() - started)} ms)`];
      lines.push(`  ids defined again: ${[...verdicts].map(([k, n]) => `${n} ${k}`).join(', ') || 'none'}`);
      lines.push(`  checks: ${[...problems].map(([k, n]) => `${n} × ${k}`).join(', ') || 'none'}`);
      for (const [key, list] of samples) lines.push(`  ${key}: ${list.length}`, ...list.slice(0, SAMPLES).map((s) => `      ${s}`));
      console.log(lines.join('\n') + '\n');
      }
    }
  });
});
