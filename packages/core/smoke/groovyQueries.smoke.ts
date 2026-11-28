// Finds the queries in the Groovy files of the loaded extensions of HYBRIS_SMOKE_PROJECT (or the
// shop fixture), with Model constants resolved, and reports the problems found in them: own
// extensions first, then SAP's (platform and modules). Every problem of own files is listed
// (SAMPLES limits SAP's).
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  buildTypeIndex,
  discoverProject,
  findGroovyQueries,
  findLayoutsInFolder,
  groovyFilesIn,
  javaSpanOf,
  LineIndex,
  modelConstantResolver,
  projectProperties,
  readProperties,
  validateJavaQuery,
  readText,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);

describe(`Queries in Groovy on ${project}`, () => {
  it('finds and checks them', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const resolve = modelConstantResolver(types);
      const properties = new Map([...(layout.platformDir ? readProperties(path.join(layout.platformDir, 'project.properties')) : []), ...projectProperties(model)]);
      const packs = properties.get('lang.packs');
      const context = { types, platformInstalled: Boolean(layout.platformDir), ...(packs ? { languages: new Set(['en', ...packs.split(',').map((l) => l.trim().toLowerCase())]) } : {}) };
      const lines = ['', `Queries in Groovy on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (area === 'custom' ? e.area === 'custom' || e.area === 'other' : e.area === 'platform' || e.area === 'modules'));
        const files = [...new Set(extensions.flatMap((e) => groovyFilesIn(e.dir)))];
        let queries = 0;
        let incomplete = 0;
        let constants = 0;
        let unknown = 0;
        let withQueries = 0;
        const unknownExpressions = new Map<string, number>();
        const byCode = new Map<string, string[]>();
        const timings: number[] = [];
        for (let run = 0; run < 3; run++) {
          const started = performance.now();
          for (const file of files) findGroovyQueries(readText(file), resolve);
          timings.push(performance.now() - started);
        }
        for (const file of files) {
          const text = readText(file);
          const found = findGroovyQueries(text, resolve);
          if (!found.length) continue;
          withQueries++;
          const index = new LineIndex(text);
          for (const query of found) {
            queries++;
            if (query.incomplete) incomplete++;
            for (const s of query.segments) {
              if (s.kind === 'constant') constants++;
              if (s.kind === 'unknown') {
                unknown++;
                const key = s.expression!.slice(0, 40);
                unknownExpressions.set(key, (unknownExpressions.get(key) ?? 0) + 1);
              }
            }
            for (const problem of validateJavaQuery(query, context)) {
              const span = javaSpanOf(query, problem.span);
              const line = index.positionAt(span.start).line;
              const key = `${problem.severity} ${problem.code}`;
              const sample = `${path.relative(layout.hybrisDir, file)}:${line + 1}: ${problem.message} [${text.slice(span.start, span.end)}] | ${query.text.replace(/\s+/g, ' ').trim().slice(0, 140)}`;
              byCode.set(key, [...(byCode.get(key) ?? []), sample]);
            }
          }
        }
        lines.push(
          `  ${area}: ${files.length} Groovy files (${withQueries} with queries), read and scanned in ${timings.map((t) => Math.round(t)).join(' / ')} ms; ` +
            `${queries} queries, ${incomplete} incomplete; ${constants} constants resolved, ${unknown} unknown parts`,
          `    most common unknown: ${[...unknownExpressions].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e, n]) => `${e} ×${n}`).join(', ')}`,
        );
        for (const [key, samples] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          lines.push(`    ${samples.length} × ${key}`, ...(area === 'custom' ? samples : samples.slice(0, SAMPLES)).map((s) => `        ${s}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
