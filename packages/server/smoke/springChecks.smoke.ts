// The Spring XML checks on HYBRIS_SMOKE_PROJECT (or the shop fixture): how long reading the jars
// and checking take, and what they report, by check, with every problem listed.
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { springDiagnosticsByFile } from '../src/features/springChecks';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`Spring checks on ${project}`, () => {
  it('checks the own extensions\' Spring files', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      let started = performance.now();
      await p.readJarsInBackground();
      const jarsMs = Math.round(performance.now() - started);
      started = performance.now();
      const byFile = springDiagnosticsByFile(p);
      const checkMs = Math.round(performance.now() - started);
      // Again, as after a change to a Spring file.
      started = performance.now();
      springDiagnosticsByFile(p);
      const againMs = Math.round(performance.now() - started);
      const all = [...byFile].flatMap(([file, diagnostics]) => diagnostics.map((d) => ({ file, d })));
      const byCode = new Map<string, number>();
      for (const { d } of all) byCode.set(String(d.code), (byCode.get(String(d.code)) ?? 0) + 1);
      const inJars = [...p.spring.files.values()].filter((f) => f.file.includes('!/'));
      console.log(`  Spring files in jars: ${inJars.length}, with ${inJars.reduce((n, f) => n + f.beans.length, 0)} beans`);
      // Why contexts count as known in part (for the plan's measurement).
      const r = p.spring.resources!;
      for (const c of p.spring.contexts) {
        const why = [...(c.unresolvedRoots ?? []).map((u) => `root ${u}${p.jarContents?.xmlIn(u.replace(/^classpath\*?:/, '')) ? ' (jar)' : ''}`)];
        for (const f of c.files) {
          const sf = p.spring.files.get(f);
          for (const i of sf?.imports ?? []) if (!i.resource.includes('*') && r.resolveImport(i.resource, f, sf!.extension).length === 0) why.push(`${path.basename(f)} imports ${i.resource}${p.jarContents?.xmlIn(i.resource.replace(/^classpath\*?:/, '')) ? ' (jar)' : ''}`);
        }
        const hiding = why.filter((w) => w.includes('(jar)') || w.includes('${'));
        if (hiding.length) console.log(`  ${c.id}: known in part: ${hiding.slice(0, 3).join('; ')}`);
      }
      console.log(
        `\nSpring checks on ${p.layout.hybrisDir}: jars read in ${jarsMs} ms (${p.jarContents?.classCount ?? 0} classes), checked in ${checkMs} ms (again ${againMs} ms); ` +
          `${all.length} problems${byCode.size ? ` (${[...byCode].map(([c, n]) => `${c} ${n}`).join(', ')})` : ''}\n` +
          all.map(({ file, d }) => `  ${d.code} ${path.basename(file)}:${d.range.start.line + 1}: ${d.message}`).join('\n') +
          '\n',
      );
    }
  });
});
