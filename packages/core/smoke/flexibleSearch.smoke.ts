// Parses every FlexibleSearch and Polyglot query found in full in the Java and XML files of
// HYBRIS_SMOKE_PROJECT (or the shop fixture): crashes, errors by kind with examples, timing.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildTypeIndex,
  discoverProject,
  findLayoutsInFolder,
  formatFlexibleSearch,
  parseFlexibleSearch,
  projectProperties,
  readProperties,
  validateFlexibleSearch,
  type FxsToken,
} from '../src';
import { findQueries } from './queries';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);

describe(`FlexibleSearch parser on ${project}`, () => {
  it('parses every query without crashing', () => {
    const started = performance.now();
    const queries = findQueries(project);
    const found = Math.round(performance.now() - started);
    const errors = new Map<string, string[]>();
    const crashes: string[] = [];
    let polyglot = 0;
    const parsing = performance.now();
    for (const q of queries) {
      try {
        const doc = parseFlexibleSearch(q.text);
        if (doc.queries[0]?.kind === 'polyglot') polyglot++;
        for (const e of doc.errors) {
          const key = e.message.replace(/"[^"]*"/, '"…"');
          errors.set(key, [...(errors.get(key) ?? []), `${path.relative(project, q.file)}:${q.line}: ${q.text.replace(/\s+/g, ' ').trim().slice(0, 140)}`]);
        }
      } catch (error) {
        crashes.push(`${path.relative(project, q.file)}:${q.line}: ${String(error)}`);
      }
    }
    const lines = [
      '',
      `FlexibleSearch parser on ${project}`,
      `  queries:  ${queries.length} (${polyglot} Polyglot) found in ${found} ms, parsed in ${Math.round(performance.now() - parsing)} ms`,
      `  crashes:  ${crashes.length}`,
      ...crashes.slice(0, 5).map((c) => `    ${c}`),
      `  errors:   ${[...errors.values()].reduce((n, e) => n + e.length, 0)}`,
    ];
    for (const [message, samples] of [...errors].sort((a, b) => b[1].length - a[1].length)) {
      lines.push(`    ${samples.length} × ${message}`, ...samples.slice(0, SAMPLES).map((s) => `        ${s}`));
    }
    console.log(lines.join('\n') + '\n');
    expect(crashes).toEqual([]);
  });

  it('validates every query', () => {
    // CODES=unknown-attribute,unknown-type prints only those.
    const codes = process.env.CODES?.split(',');
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const properties = new Map([...(layout.platformDir ? readProperties(path.join(layout.platformDir, 'project.properties')) : []), ...projectProperties(model)]);
      const packs = properties.get('lang.packs');
      const languages = packs ? new Set(['en', ...packs.split(',').map((l) => l.trim().toLowerCase())]) : undefined;
      const context = { types, platformInstalled: Boolean(layout.platformDir), ...(languages ? { languages } : {}) };
      const lines = ['', `FlexibleSearch validation on ${layout.hybrisDir} (languages: ${[...(languages ?? [])].join(',') || 'not checked'})`];
      // Only the loaded extensions: the others' types aren't in the index.
      const queries = model.extensions.flatMap((e) => findQueries(e.dir));
      for (const area of ['custom', 'sap'] as const) {
        const mine = queries.filter((q) => q.file.includes(`${path.sep}bin${path.sep}custom${path.sep}`) === (area === 'custom'));
        const byCode = new Map<string, string[]>();
        for (const q of mine) {
          for (const problem of validateFlexibleSearch(parseFlexibleSearch(q.text), context)) {
            const key = `${problem.severity} ${problem.code}`;
            const sample = `${path.relative(layout.hybrisDir, q.file)}:${q.line}: ${problem.message} | ${q.text.replace(/\s+/g, ' ').trim().slice(0, 120)}`;
            byCode.set(key, [...(byCode.get(key) ?? []), sample]);
          }
        }
        lines.push(`  ${area}: ${mine.length} queries`);
        for (const [key, samples] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          if (codes && !codes.some((c) => key.endsWith(` ${c}`))) continue;
          lines.push(`    ${samples.length} × ${key}`, ...samples.slice(0, SAMPLES).map((s) => `        ${s}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });

  it('formats every query changing only whitespace and keyword case, and stably', () => {
    const meaning = (text: string) => parseFlexibleSearch(text).tokens.map((t: FxsToken) => (t.role === 'keyword' ? t.text.toLowerCase() : t.text)).join(' ');
    const changed: string[] = [];
    const unstable: string[] = [];
    let ms = 0;
    const queries = findQueries(project);
    for (const q of queries) {
      const started = performance.now();
      const once = formatFlexibleSearch(parseFlexibleSearch(q.text));
      ms += performance.now() - started;
      const where = `${path.relative(project, q.file)}:${q.line}`;
      if (meaning(once) !== meaning(q.text)) changed.push(`${where}\n${q.text}\n---\n${once}`);
      else if (formatFlexibleSearch(parseFlexibleSearch(once)) !== once) unstable.push(`${where}\n${once}\n---\n${formatFlexibleSearch(parseFlexibleSearch(once))}`);
    }
    console.log(`  formatter: ${queries.length} queries in ${Math.round(ms)} ms; meaning changed in ${changed.length}, unstable ${unstable.length}`);
    for (const sample of [...changed, ...unstable].slice(0, SAMPLES)) console.log(`\n${sample}\n`);
    expect(changed.length + unstable.length).toBe(0);
  });
});
