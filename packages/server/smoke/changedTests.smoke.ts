// Run Tests of Changed Classes on HYBRIS_SMOKE_PROJECT (or the shop fixture), read-only: the same
// code as the server (testsOfChanges.ts, changedFiles.ts), so only git commands that read
// (rev-parse, symbolic-ref, merge-base, diff, ls-files) run, with GIT_OPTIONAL_LOCKS=0.
// Three runs for the timings; then every changed Java file with the tests it picks, so whether
// the picking is right can be looked at. BASE=branch names the base, as hybris.review.baseBranch.
import path from 'node:path';
import { discoverTests, findLayoutsInFolder, pickChangedTests } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { changedFiles, projectPaths, resolveBase } from '../src/changedFiles';
import { changedTestsOf } from '../src/testsOfChanges';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`tests of changed classes on ${project}`, () => {
  it('picks the tests of what the branch changed', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      const lines = ['', `Tests of changed classes on ${p.layout.hybrisDir}: ${discoverTests(p.model).length} test classes`];
      let answer;
      for (let run = 0; run < 3; run++) {
        const started = performance.now();
        answer = await changedTestsOf(p, true, process.env.BASE);
        const took = performance.now() - started;
        if (answer.state === 'off') {
          lines.push(`  off: ${answer.reason}`);
          break;
        }
        lines.push(`  run ${run + 1}: ${Math.round(took)} ms in all, git ${answer.gitMs} ms; ${answer.changedFiles} changed files, ${answer.changedJavaFiles} Java, ${answer.tests.length} tests picked`);
      }
      if (answer?.state === 'ready') {
        lines.push(`  against ${answer.ref} (merge base ${answer.mergeBase.slice(0, 10)})`);
        // Every changed Java file, with what it picks on its own (the answer lists a test once).
        const tests = discoverTests(p.model);
        const found = await resolveBase(p.layout.hybrisDir, process.env.BASE);
        if (found.ok) {
          const toProject = projectPaths(p.layout.hybrisDir, found.base.root);
          for (const c of await changedFiles(found.base)) {
            const file = toProject(c.file);
            if (!file?.endsWith('.java') || !p.contains(file)) continue;
            const extension = p.java.extensionOf(file);
            const qualifiedName = p.java.qualifiedNameOf(file);
            const alone = pickChangedTests([{ file, change: c.change, ...(extension ? { extension } : {}), ...(qualifiedName ? { qualifiedName } : {}) }], tests);
            const picked = alone.map((t) => `${t.test.simpleName} (${t.test.kind}, ${t.reason})`);
            lines.push(`    ${c.change.padEnd(8)} ${extension ?? '(no source folder)'}: ${path.relative(p.layout.hybrisDir, file)} → ${picked.join(', ') || 'no test'}`);
          }
        }
      }
      console.log(lines.join('\n'));
    }
  });
});
