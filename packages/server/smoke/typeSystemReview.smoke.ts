// The review of type system changes on HYBRIS_SMOKE_PROJECT (or the shop fixture), read-only:
// only git commands that read (log, rev-parse, merge-base, diff, show) are run.
//
// 1. The branch checked out, against its base (BASE=branch names one): how long finding the base,
//    the changed files and the comparison take, three runs.
// 2. The last MERGES (default 10) merge commits of the base's first-parent history that touch an
//    items.xml (GREP=text keeps those whose message has it): each merged branch's items.xml files
//    at its merge base and at the commit merged, compared, every problem printed.
import path from 'node:path';
import { compareTypeSystems, discoverProject, findLayoutsInFolder, parseItemsXml, typeSystemProblems, buildTypeIndex, type ItemsFile } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { changedFiles, git, resolveBase } from '../src/changedFiles';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const MERGES = Number(process.env.MERGES ?? 10);
const ITEMS = /(?:^|\/)resources\/([^/]+)-items\.xml$/;

describe(`type system review on ${project}`, () => {
  it('reviews the branch and the last merged branches', async () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const head = buildTypeIndex(model).files;
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const isOwn = (extension: string) => own.has(extension);
      const lines = ['', `Type system review on ${layout.hybrisDir}: ${head.length} items.xml files loaded`];

      const timings: string[] = [];
      let base;
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        const found = await resolveBase(layout.hybrisDir, process.env.BASE);
        const resolved = performance.now();
        if (!found.ok) {
          lines.push(`  no base: ${found.reason}`);
          break;
        }
        base = found.base;
        const changed = await changedFiles(base);
        const listed = performance.now();
        const items = changed.filter((c) => ITEMS.test(c.file));
        const before = await Promise.all(items.map(async (c) => ({ file: c.file, text: await gitShow(base!.root, base!.mergeBase, c.file) })));
        const read = performance.now();
        const byFile = new Map(head.map((f) => [f.file, f]));
        const baseFiles = head.flatMap((f) => {
          const old = before.find((b) => b.file === f.file);
          if (!old) return [f];
          return old.text === undefined ? [] : [parseItemsXml(old.text, f.file, f.extension)];
        });
        const problems = typeSystemProblems(compareTypeSystems(baseFiles, head, { isOwn }));
        const compared = performance.now();
        timings.push(
          `run ${run + 1}: base ${ms(resolved - started)}, ${changed.length} changed files ${ms(listed - resolved)}, ${items.length} items.xml at the base ${ms(read - listed)}, compared ${ms(compared - read)} (${problems.length} problems, ${[...byFile.keys()].length} files)`,
        );
      }
      if (base) lines.push(`  branch against ${base.ref} (merge base ${base.mergeBase.slice(0, 10)}):`, ...timings.map((t) => `    ${t}`));

      if (base) {
        const grep = process.env.GREP;
        const log = await git(base.root, ['log', '--merges', '--first-parent', '--format=%H %s', ...(grep ? ['--grep', grep, '--fixed-strings'] : []), '-n', String(MERGES), base.ref, '--', '*-items.xml']);
        const merges = log.split('\n').filter(Boolean).map((l) => ({ commit: l.slice(0, 40), subject: l.slice(41) }));
        lines.push('', `  The last ${merges.length} merges into ${base.ref} that touch items.xml:`);
        let total = 0;
        for (const { commit, subject } of merges) {
          const tip = (await git(base.root, ['rev-parse', `${commit}^2`])).trim();
          const mergeBase = (await git(base.root, ['merge-base', `${commit}^1`, tip])).trim();
          const names = (await git(base.root, ['diff', '--name-only', '--no-renames', mergeBase, tip, '--', '*-items.xml'])).split('\n').filter((n) => ITEMS.test(n));
          const byPath = new Map(head.map((f) => [path.relative(base!.root, f.file).split(path.sep).join('/'), f]));
          const sides = { before: [...head] as ItemsFile[], after: [...head] as ItemsFile[] };
          for (const name of names) {
            const file = path.join(base.root, name);
            const extension = ITEMS.exec(name)![1]!;
            // A file moved since (a CCv2 restructuring): the extension's items.xml now.
            const current = byPath.get(name) ?? head.find((f) => f.extension === extension && f.file.endsWith(`${path.sep}${extension}-items.xml`));
            for (const [side, rev] of [['before', mergeBase], ['after', tip]] as const) {
              const text = await gitShow(base.root, rev, file);
              const parsed = text === undefined ? undefined : parseItemsXml(text, file, current?.extension ?? extension);
              const list = sides[side];
              const at = current ? list.indexOf(current) : -1;
              if (at >= 0) list.splice(at, 1, ...(parsed ? [parsed] : []));
              else if (parsed) list.push(parsed);
            }
          }
          const differences = compareTypeSystems(sides.before, sides.after, { isOwn });
          const problems = typeSystemProblems(differences);
          total += problems.length;
          lines.push(`  ${commit.slice(0, 10)} ${subject.slice(0, 90)}`, `    ${names.length} items.xml, ${differences.length} differences, ${problems.length} problems`);
          if (process.env.DETAILS) for (const d of differences) lines.push(`      ${d.change} ${d.element} ${d.name} (${d.extension})${d.details.length ? `: ${d.details.join('; ')}` : ''}`);
          for (const p of problems) lines.push(`      ${p.severity} ${p.code} ${path.relative(base.root, p.location.file)}:${p.location.range.start.line + 1}: ${p.message}`);
        }
        lines.push(`  ${total} problems in all`);
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});

async function gitShow(root: string, rev: string, file: string): Promise<string | undefined> {
  const relative = path.relative(root, file).split(path.sep).join('/');
  try {
    return await git(root, ['show', '--no-textconv', `${rev}:${relative}`]);
  } catch {
    return undefined;
  }
}

function ms(value: number): string {
  return `${Math.round(value)} ms`;
}
