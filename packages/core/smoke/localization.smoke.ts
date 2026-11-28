// Type localization files of HYBRIS_SMOKE_PROJECT (or the shop fixture): the files and keys of
// the own extensions and of all of them, by form; what the checks report on the own files and,
// once, on every file (to learn from SAP's); and how many own types and attributes have a name.
// ALL=1 lists every problem on SAP's files too (else a sample of each sort).
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  buildTypeIndex,
  checkLocalizationFile,
  checkMissingNames,
  discoverProject,
  findLayoutsInFolder,
  localizationFilesOf,
  LocalizationIndex,
  parseLocalizationFile,
  readText,
  resolveTypeKey,
  type LocalizationFile,
  type LocalizationProblem,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

const count = <T>(items: Iterable<T>, by: (item: T) => string) => {
  const result = new Map<string, number>();
  for (const item of items) result.set(by(item), (result.get(by(item)) ?? 0) + 1);
  return [...result].sort((a, b) => b[1] - a[1]);
};

describe(`Type localization files on ${project}`, () => {
  it('counts the keys and reports what the checks find', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const types = buildTypeIndex(model);
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const rel = (file: string) => path.relative(layout.hybrisDir, file);

      const times: number[] = [];
      let files: LocalizationFile[] = [];
      let index = new LocalizationIndex([]);
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        files = localizationFilesOf(model.extensions).map((ref) => parseLocalizationFile(ref, readText(ref.file)));
        index = new LocalizationIndex(files);
        times.push(Math.round(performance.now() - started));
      }
      const lines = ['', `Type localization files of ${layout.hybrisDir}: read and indexed in ${times.join(', ')} ms`];
      for (const [label, subset] of [
        ['own extensions', files.filter((f) => own.has(f.extension))],
        ['all extensions', files],
      ] as const) {
        const entries = subset.flatMap((f) => f.entries);
        const typeKeys = entries.filter((e) => e.shape);
        const targets = count(typeKeys, (e) => {
          const target = resolveTypeKey(e.shape!, types);
          return `${target.kind}${target.kind === 'unknownMember' && target.uncertain ? ' (uncertain)' : ''} .${e.shape!.field}`;
        });
        lines.push(
          `  ${label}: ${subset.length} files (${subset.filter((f) => !f.read).length} not read), ${entries.length} keys, ${typeKeys.length} of the four forms`,
          `    languages: ${count(subset, (f) => f.language).map(([l, n]) => `${l} ${n}`).join(', ')}`,
          `    what the keys name: ${targets.map(([t, n]) => `${t} ${n}`).join(', ')}`,
        );
      }

      const platformInstalled = Boolean(layout.platformDir);
      const report = (label: string, problems: LocalizationProblem[], all: boolean) => {
        lines.push(`  ${label}: ${problems.length} (${count(problems, (p) => p.code).map(([c, n]) => `${c} ${n}`).join(', ')})`);
        const shown = new Map<string, number>();
        for (const p of problems) {
          const seen = shown.get(p.code) ?? 0;
          if (!all && seen >= 15) continue;
          shown.set(p.code, seen + 1);
          lines.push(`    ${rel(p.location.file)}:${p.location.range.start.line + 1}: ${p.code}: ${p.message}`);
        }
      };
      const ownProblems = files.filter((f) => own.has(f.extension)).flatMap((f) => checkLocalizationFile(f, types, { platformInstalled }));
      report('problems in the own files', ownProblems, true);
      const sapProblems = files.filter((f) => !own.has(f.extension)).flatMap((f) => checkLocalizationFile(f, types, { platformInstalled }));
      report("problems in SAP's files", sapProblems, Boolean(process.env.ALL));

      // Names of the own types and attributes (relations too, which the check leaves out).
      const missing = checkMissingNames(index, types, { isOwn: (e) => own.has(e) });
      const declared = { item: 0, enum: 0, relation: 0, attribute: 0, relationEnd: 0 };
      const named = { item: 0, enum: 0, relation: 0, attribute: 0, relationEnd: 0 };
      for (const file of types.files) {
        if (!own.has(file.extension)) continue;
        for (const t of file.types) {
          if (!t.creates || (t.kind !== 'item' && t.kind !== 'enum' && t.kind !== 'relation')) continue;
          declared[t.kind]++;
          if (index.typeNames(t.code).length) named[t.kind]++;
        }
        for (const a of file.attributes) {
          if (a.redeclare) continue;
          const kind = a.relation ? 'relationEnd' : 'attribute';
          declared[kind]++;
          if (index.attributeNames(types, a.owner, a.qualifier).length) named[kind]++;
        }
      }
      lines.push(
        `  own declarations with a name in some language: ${(Object.keys(declared) as (keyof typeof declared)[]).map((k) => `${k} ${named[k]} / ${declared[k]}`).join(', ')}`,
        `  missing-name (off by default) would report ${missing.length}`,
      );
      const started = performance.now();
      checkMissingNames(index, types, { isOwn: (e) => own.has(e) });
      lines.push(`  checking the names took ${Math.round(performance.now() - started)} ms`);
      console.log(lines.join('\n'));
    }
  });
});
