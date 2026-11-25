// Finds the queries in the Java files of the loaded extensions of HYBRIS_SMOKE_PROJECT (or the
// shop fixture), with Model constants resolved, and reports the problems found in them.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  buildTypeIndex,
  discoverProject,
  findJavaQueries,
  findLayoutsInFolder,
  javaSpanOf,
  LineIndex,
  modelConstantResolver,
  projectProperties,
  readProperties,
  validateJavaQuery,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);
const SKIPPED = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin', 'gensrc', 'resources']);

function javaFiles(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name) && !entry.name.startsWith('.')) javaFiles(full, found);
    } else if (entry.name.endsWith('.java')) found.push(full);
  }
  return found;
}

describe(`Queries in Java on ${project}`, () => {
  it('finds and checks them', () => {
    const codes = process.env.CODES?.split(',');
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const resolve = modelConstantResolver(types);
      const properties = new Map([...(layout.platformDir ? readProperties(path.join(layout.platformDir, 'project.properties')) : []), ...projectProperties(model)]);
      const packs = properties.get('lang.packs');
      const context = { types, platformInstalled: Boolean(layout.platformDir), ...(packs ? { languages: new Set(['en', ...packs.split(',').map((l) => l.trim().toLowerCase())]) } : {}) };
      const lines = ['', `Queries in Java on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (area === 'custom' ? e.area === 'custom' || e.area === 'other' : e.area === 'platform' || e.area === 'modules'));
        const files = extensions.flatMap((e) => javaFiles(e.dir));
        let queries = 0;
        let withConstants = 0;
        let incomplete = 0;
        let constants = 0;
        let unknown = 0;
        const unknownExpressions = new Map<string, number>();
        const byCode = new Map<string, string[]>();
        const started = performance.now();
        for (const file of files) {
          const text = readFileSync(file, 'utf8');
          if (!/select|GET/i.test(text)) continue;
          const found = findJavaQueries(text, resolve);
          if (!found.length) continue;
          const index = new LineIndex(text);
          for (const query of found) {
            queries++;
            if (query.segments.some((s) => s.kind !== 'literal')) withConstants++;
            if (query.incomplete) incomplete++;
            for (const s of query.segments) {
              if (s.kind === 'constant') constants++;
              if (s.kind === 'unknown') {
                unknown++;
                const key = s.expression!.replace(/^[\w$]+\./, '….').slice(0, 40);
                unknownExpressions.set(key, (unknownExpressions.get(key) ?? 0) + 1);
              }
            }
            for (const problem of validateJavaQuery(query, context)) {
              const span = javaSpanOf(query, problem.span);
              const line = index.positionAt(span.start).line;
              const key = `${problem.severity} ${problem.code}`;
              const sample = `${path.relative(layout.hybrisDir, file)}:${line + 1}: ${problem.message} | ${query.text.replace(/\s+/g, ' ').trim().slice(0, 110)}`;
              byCode.set(key, [...(byCode.get(key) ?? []), sample]);
            }
          }
        }
        lines.push(
          `  ${area}: ${files.length} Java files in ${Math.round(performance.now() - started)} ms; ${queries} queries, ${withConstants} with constants, ` +
            `${incomplete} incomplete; ${constants} constants resolved, ${unknown} not`,
          `    most common unresolved: ${[...unknownExpressions].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e, n]) => `${e} ×${n}`).join(', ')}`,
        );
        for (const [key, samples] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          if (codes && !codes.some((c) => key.endsWith(` ${c}`))) continue;
          lines.push(`    ${samples.length} × ${key}`, ...samples.slice(0, SAMPLES).map((s) => `        ${s}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
