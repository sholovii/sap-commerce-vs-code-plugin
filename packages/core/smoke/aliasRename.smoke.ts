// Rename of FlexibleSearch aliases on HYBRIS_SMOKE_PROJECT (or the shop fixture), in memory only:
// in the query files (.fxs, .flexsearch, .pgq), Java strings and Groovy strings of the own
// extensions, every alias of every query is renamed to a fresh name and back, and the text must
// be the original again, the renamed query parse to the same shape. Also counts how many queries
// declare aliases, and how many renames are refused and why. Nothing is written to disk.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aliasRenameAt,
  aliasRenameEdits,
  allQueries,
  applyEdits,
  buildTypeIndex,
  discoverProject,
  findGroovyQueries,
  findJavaQueries,
  findLayoutsInFolder,
  groovyFilesIn,
  javaAliasRenameEdits,
  modelConstantResolver,
  parseFlexibleSearch,
  queryShape,
  readText,
  FXS_KEYWORDS,
  javaAliasRenameAt,
  type FxsDocument,
  type FxsQuery,
  type JavaConstantResolver,
  type JavaQuery,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);
const SKIPPED = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin', 'gensrc', 'resources']);
const QUERY_FILE = /\.(fxs|flexsearch|pgq)$/i;

function filesIn(dir: string, wanted: (name: string) => boolean, skipped: Set<string>, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skipped.has(entry.name) && !entry.name.startsWith('.')) filesIn(full, wanted, skipped, found);
    } else if (entry.isFile() && wanted(entry.name)) found.push(full);
  }
  return found;
}

/** The alias declarations of a parsed query: where each is declared. */
const declarations = (doc: FxsDocument) => allQueries(doc).flatMap((q) => q.types.flatMap((t) => (t.alias ? [t.alias.span.start] : [])));

interface Tally {
  queries: number;
  withAliases: number;
  aliases: number;
  renamed: number;
  /** Queries with aliases where at least one rename is refused. */
  refusedQueries: number;
  refused: Map<string, string[]>;
  failures: string[];
  /** Aliases that are keywords (`{Order AS order}`): renamed away, and back by their places, as the name check refuses a keyword. */
  keywords: number;
  /** Queries with a UNION outside subqueries, whose branches share one scope in the parser. */
  unions: number;
  unionSamples: string[];
}

/** A UNION between two FROM blocks of the query itself (not between subqueries): its branches share one scope in the parser. */
function topLevelUnion(doc: FxsDocument, query: FxsQuery): boolean {
  return doc.tokens.some(
    (t) =>
      t.kind === 'word' &&
      t.text.toLowerCase() === 'union' &&
      query.types.some((type) => type.span.end < t.start) &&
      query.types.some((type) => type.span.start > t.end) &&
      !query.subqueries.some((q) => t.start >= q.span.start && t.end <= q.span.end),
  );
}

const tally = (): Tally => ({ queries: 0, withAliases: 0, aliases: 0, renamed: 0, refusedQueries: 0, refused: new Map(), failures: [], keywords: 0, unions: 0, unionSamples: [] });

function refuse(t: Tally, reason: string, sample: string): void {
  // Group by the reason without its names.
  const key = reason.replace(/"[^"]*"/g, '"…"').replace(/\(`.*`\)/, '(…)').replace(/value of \S+/, 'value of …');
  t.refused.set(key, [...(t.refused.get(key) ?? []), sample]);
}

/** A name no query of the text has, so the rename can't clash. */
const freshName = (text: string) => {
  for (let n = 1; ; n++) if (!text.includes(`zzAlias${n}`)) return `zzAlias${n}`;
};

function roundTripInFile(t: Tally, file: string, text: string): void {
  const doc = parseFlexibleSearch(text);
  for (const query of doc.queries) {
    t.queries++;
    if (allQueries(doc).some((q) => q.span.start >= query.span.start && q.span.end <= query.span.end && topLevelUnion(doc, q))) t.unions++;
    const inQuery = declarations(doc).filter((d) => d >= query.span.start && d <= query.span.end);
    if (!inQuery.length) continue;
    t.withAliases++;
    let refusedHere = false;
    for (const start of inQuery) {
      t.aliases++;
      const at = aliasRenameAt(doc, start);
      const fresh = freshName(text);
      const result = at && 'target' in at ? aliasRenameEdits(doc, at.target, fresh) : at;
      if (!result) {
        t.failures.push(`${file}: no rename target at ${start}`);
        continue;
      }
      if ('refused' in result) {
        refusedHere = true;
        refuse(t, result.refused, `${file}: ${result.refused}`);
        continue;
      }
      const there = applyEdits(text, result.edits);
      const again = parseFlexibleSearch(there);
      const original = at && 'target' in at ? at.target.name : '';
      // The declaration moved by the uses before it, now longer or shorter.
      const moved = start + result.edits.filter((e) => e.span.start < start).length * (fresh.length - original.length);
      const back = aliasRenameAt(again, moved);
      let backResult = back && 'target' in back ? aliasRenameEdits(again, back.target, original) : back;
      if (back && 'target' in back && FXS_KEYWORDS.has(original.toLowerCase())) {
        t.keywords++;
        backResult = { edits: back.target.spans.map((span) => ({ span, newText: original })) };
      }
      if (!backResult || 'refused' in backResult) {
        t.failures.push(`${file}: back to ${original} refused: ${backResult?.refused ?? 'no target'}`);
        continue;
      }
      if (applyEdits(there, backResult.edits) !== text) t.failures.push(`${file}: the text differs after renaming ${original} and back`);
      else if (queryShape(again) !== queryShape(doc)) t.failures.push(`${file}: the shape differs after renaming ${original}`);
      else t.renamed++;
    }
    if (refusedHere) t.refusedQueries++;
  }
}

type Find = (text: string, resolve: JavaConstantResolver) => JavaQuery[];

function roundTripInStrings(t: Tally, file: string, text: string, find: Find, resolve: JavaConstantResolver): void {
  const queries = find(text, resolve);
  for (const query of queries) {
    t.queries++;
    if (allQueries(query.doc).some((q) => topLevelUnion(query.doc, q))) {
      t.unions++;
      t.unionSamples.push(`${file}: ${query.text.replace(/\s+/g, ' ').trim().slice(0, 400)}`);
    }
    const starts = declarations(query.doc);
    if (!starts.length) continue;
    t.withAliases++;
    let refusedHere = false;
    for (const start of starts) {
      t.aliases++;
      const fresh = freshName(text);
      const result = javaAliasRenameEdits(query, text, start, fresh);
      if (!result) {
        t.failures.push(`${file}: no rename target at ${start}`);
        continue;
      }
      if ('refused' in result) {
        refusedHere = true;
        refuse(t, result.refused, `${file}: ${result.refused} | ${query.text.replace(/\s+/g, ' ').trim().slice(0, 120)}`);
        continue;
      }
      const { target } = aliasRenameAt(query.doc, start) as { target: { name: string; spans: { start: number }[] } };
      const name = target.name;
      const moved = start + target.spans.filter((u) => u.start < start).length * (fresh.length - name.length);
      const there = applyEdits(text, result.edits);
      const renamedQuery = find(there, resolve).find((q) => q.javaSpan.start === query.javaSpan.start);
      if (!renamedQuery) {
        t.failures.push(`${file}: the query isn't found after renaming ${name}`);
        continue;
      }
      if (queryShape(renamedQuery.doc) !== queryShape(query.doc) || renamedQuery.incomplete !== query.incomplete) {
        t.failures.push(`${file}: the shape differs after renaming ${name}`);
        continue;
      }
      let back = javaAliasRenameEdits(renamedQuery, there, moved, name);
      const places = FXS_KEYWORDS.has(name.toLowerCase()) ? javaAliasRenameAt(renamedQuery, there, moved) : undefined;
      if (places && 'javaSpans' in places) {
        t.keywords++;
        back = { edits: places.javaSpans.map((span) => ({ span, newText: name })) };
      }
      if (!back || 'refused' in back) {
        t.failures.push(`${file}: back to ${name} refused: ${back?.refused ?? 'no target'}`);
        continue;
      }
      if (applyEdits(there, back.edits) !== text) t.failures.push(`${file}: the text differs after renaming ${name} and back`);
      else t.renamed++;
    }
    if (refusedHere) t.refusedQueries++;
  }
}

describe(`Rename of FlexibleSearch aliases on ${project}`, () => {
  it('renames every alias to a fresh name and back', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const resolve = modelConstantResolver(buildTypeIndex(model));
      const own = model.extensions.filter((e) => e.area === 'custom' || e.area === 'other');
      const results: [string, Tally][] = [];
      const timings: number[] = [];

      const files = tally();
      const queryFiles = [...new Set(own.flatMap((e) => filesIn(e.dir, (n) => QUERY_FILE.test(n), new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin']))))];
      for (const file of queryFiles) roundTripInFile(files, path.relative(layout.hybrisDir, file), readText(file));
      results.push([`query files (${queryFiles.length})`, files]);

      const javaFiles = [...new Set(own.flatMap((e) => filesIn(e.dir, (n) => n.endsWith('.java'), SKIPPED)))];
      const groovyFiles = [...new Set(own.flatMap((e) => groovyFilesIn(e.dir)))];
      for (const [label, list, find] of [
        ['Java', javaFiles, findJavaQueries],
        ['Groovy', groovyFiles, findGroovyQueries],
      ] as const) {
        const t = tally();
        const started = performance.now();
        for (const file of list) {
          const text = readText(file);
          if (!/select|get\s*\{/i.test(text)) continue;
          roundTripInStrings(t, path.relative(layout.hybrisDir, file), text, find, resolve);
        }
        timings.push(performance.now() - started);
        results.push([`${label} strings (${list.length} files)`, t]);
      }

      const lines = ['', `Rename of aliases on ${layout.hybrisDir} (own extensions)`];
      for (const [label, t] of results) {
        lines.push(
          `  ${label}: ${t.queries} queries, ${t.withAliases} with aliases (${t.aliases} aliases); ${t.renamed} renamed and back, ` +
            `${t.withAliases - t.refusedQueries} queries renameable whole, ${t.refusedQueries} with a refusal; ${t.keywords} keyword aliases; ` +
            `${t.unions} queries with a UNION of FROM blocks in one query; ${t.failures.length} failures`,
        );
        for (const [reason, samples] of [...t.refused].sort((a, b) => b[1].length - a[1].length)) {
          lines.push(`    refused ×${samples.length}: ${reason}`);
          for (const sample of samples.slice(0, SAMPLES)) lines.push(`      ${sample}`);
        }
        for (const sample of t.unionSamples.slice(0, SAMPLES)) lines.push(`    UNION ${sample}`);
        for (const failure of t.failures.slice(0, 20)) lines.push(`    FAILED ${failure}`);
      }
      lines.push(`  Java and Groovy round trips in ${timings.map((t) => Math.round(t)).join(' / ')} ms`);
      console.log(lines.join('\n'));
      expect(results.flatMap(([, t]) => t.failures)).toEqual([]);
    }
  });
});
