// Counts the values in queries of Java and Groovy strings where a `?parameter` could stand, on
// the loaded extensions of HYBRIS_SMOKE_PROJECT (or the shop fixture): literals compared with an
// attribute (by kind and operator) and values joined into the text, and what the two checks
// (`literal-value`, `joined-value`) would report. Own extensions first, then SAP's (platform and
// modules). SAMPLES samples of each sort (every nth, so they spread over the files); TIMINGS=1
// also times checking the queries, three runs.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  buildTypeIndex,
  discoverProject,
  findGroovyQueries,
  findJavaQueries,
  findLayoutsInFolder,
  groovyFilesIn,
  javaSpanOf,
  LineIndex,
  modelConstantResolver,
  onLiteral,
  onUnknown,
  queryValues,
  readText,
  validateFlexibleSearch,
  validateJavaQuery,
  valueProblems,
  type JavaQuery,
  type QueryValue,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 5);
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

/** `{code} = 'abc'` as the query has it, for a sample. */
function around(query: JavaQuery, value: QueryValue): string {
  return query.text.slice(value.column.span.start, Math.max(value.span.end, value.column.span.end) + 1).replace(/\s+/g, ' ').slice(0, 90);
}

function spread<T>(items: T[], n: number): T[] {
  if (items.length <= n) return items;
  const step = items.length / n;
  return Array.from({ length: n }, (_, k) => items[Math.floor(k * step)]!);
}

describe(`Values in queries on ${project}`, () => {
  it('counts literals and joined values', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const resolve = modelConstantResolver(types);
      const context = { types, platformInstalled: Boolean(layout.platformDir) };
      const lines = ['', `Values in queries on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (area === 'custom' ? e.area === 'custom' || e.area === 'other' : e.area === 'platform' || e.area === 'modules'));
        for (const host of ['java', 'groovy'] as const) {
          const files = host === 'java' ? [...new Set(extensions.flatMap((e) => javaFiles(e.dir)))] : [...new Set(extensions.flatMap((e) => groovyFilesIn(e.dir)))];
          const found: { file: string; text: string; queries: JavaQuery[] }[] = [];
          let templates = 0;
          for (const file of files) {
            const text = readText(file);
            if (!/select|GET/i.test(text)) continue;
            // String.format templates aren't read as queries: count those with a value in a %s.
            templates += [...text.matchAll(/"[^"\n]*\bselect\b[^"\n]*"/gi)].filter((m) => /(=|<>|like|in\s*\()\s*'?%[sd]/i.test(m[0])).length;
            const queries = host === 'java' ? findJavaQueries(text, resolve) : findGroovyQueries(text, resolve);
            if (queries.length) found.push({ file, text, queries });
          }
          const queryCount = found.reduce((n, f) => n + f.queries.length, 0);
          const sorts = new Map<string, string[]>();
          const reported = new Map<string, number>();
          const add = (key: string, sample: string) => sorts.set(key, [...(sorts.get(key) ?? []), sample]);
          for (const { file, text, queries } of found) {
            const index = new LineIndex(text);
            for (const query of queries) {
              for (const value of queryValues(query)) {
                const line = index.positionAt(javaSpanOf(query, value.span).start).line + 1;
                const where = `${path.relative(layout.hybrisDir, file)}:${line}`;
                if (value.source === 'literal') add(`literal ${value.literal} ${value.operator}`, `${where}: ${around(query, value)}`);
                else {
                  const expression = value.segment!.expression ?? '';
                  const shape = /^[\w$.]*\.?[A-Z][A-Z0-9_]+$/.test(expression) ? 'constant-like' : /pk/i.test(expression) ? 'pk-like' : 'other';
                  add(`joined ${value.quoted ? 'quoted' : 'bare'} ${shape} ${value.operator}`, `${where}: ${around(query, value)} ← ${expression.slice(0, 50)}`);
                }
              }
              for (const p of validateJavaQuery(query, { ...context, host })) if (p.code === 'literal-value' || p.code === 'joined-value') reported.set(p.code, (reported.get(p.code) ?? 0) + 1);
            }
          }
          lines.push(
            `  ${area} ${host}: ${files.length} files, ${found.length} with queries, ${queryCount} queries; ${templates} format templates with a %s value (not read); ` +
              `would report (own check settings at default): ${[...reported].map(([c, n]) => `${c} ${n}`).join(', ') || 'nothing'}`,
          );
          const total = (prefix: string) => [...sorts].filter(([k]) => k.startsWith(prefix)).reduce((n, [, s]) => n + s.length, 0);
          lines.push(`    literals ${total('literal ')} (string ${total('literal string')}, number ${total('literal number')}, boolean ${total('literal boolean')}); joined ${total('joined ')}`);
          for (const [key, samples] of [...sorts].sort((a, b) => b[1].length - a[1].length)) {
            lines.push(`    ${samples.length} × ${key}`, ...spread(samples, area === 'sap' ? Math.min(SAMPLES, 3) : SAMPLES).map((s) => `        ${s}`));
          }
          if (process.env.TIMINGS) {
            // Before: the checks as they were (validateJavaQuery without the value hints); after: as they are.
            const before = (query: JavaQuery) =>
              validateFlexibleSearch(query.doc, { ...context, incomplete: query.incomplete }).filter((p) => onLiteral(query, p.span) && !onUnknown(query, p.span));
            const time = (check: (query: JavaQuery) => unknown) => {
              const timings: number[] = [];
              for (let run = 0; run < 3; run++) {
                const started = performance.now();
                for (const { queries } of found) for (const query of queries) check(query);
                timings.push(performance.now() - started);
              }
              return timings.map((t) => t.toFixed(1)).join(' / ');
            };
            lines.push(`    checking the queries, before: ${time(before)} ms; after: ${time((q) => validateJavaQuery(q, { ...context, host }))} ms; the value hints alone: ${time((q) => valueProblems(q, host))} ms`);
          }
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
