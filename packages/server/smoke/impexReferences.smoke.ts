// What ImpEx files name beyond types and attributes, on HYBRIS_SMOKE_PROJECT (or the shop
// fixture): the translator, cell decorator and processor classes, the springId of jobs and the
// cron expressions of triggers in the own extensions' files, how many of each, what the class and
// bean checks report (every problem listed), and the cron expressions that aren't read in words.
// Also how long checking every own ImpEx file takes, with and without the jars read.
import path from 'node:path';
import { findLayoutsInFolder, impexClassReferences, impexValueReferences, parseImpex, readCronExpression, readText } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { impexDiagnostics } from '../src/features/impex';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`ImpEx classes, jobs and triggers on ${project}`, () => {
  it('counts them and lists what the checks report', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      const files = p.impex.impexFiles();
      const docs = files.map((file) => ({ file, doc: parseImpex(readText(file)) }));
      const check = () => {
        const started = performance.now();
        const problems = docs.flatMap(({ file, doc }) => impexDiagnostics(p, doc).map((d) => ({ file, d })));
        return { problems, ms: Math.round(performance.now() - started) };
      };
      const before = check();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const after = check();
      const classes = docs.flatMap(({ file, doc }) => impexClassReferences(doc).map((r) => ({ file, doc, r })));
      const values = docs.flatMap(({ file, doc }) => impexValueReferences(doc, p.types).map((r) => ({ file, doc, r })));
      const beans = values.filter((v) => v.r.kind === 'bean');
      const crons = values.filter((v) => v.r.kind === 'cron');
      const line = (doc: ReturnType<typeof parseImpex>, offset: number) => doc.lines.positionAt(offset).line + 1;
      const lines = [
        '',
        `ImpEx classes, jobs and triggers on ${p.layout.hybrisDir}: ${files.length} own files`,
        `  checked in ${before.ms} ms before the jars are read, ${after.ms} ms after`,
        `  classes: ${classes.length} (${new Set(classes.map((c) => c.r.className)).size} different, ${classes.filter((c) => c.r.viaMacro).length} through a macro)`,
        `  job beans: ${beans.length} (${beans.filter((b) => b.r.viaMacro).length} through a macro), cron expressions: ${crons.length}`,
      ];
      // Each class, and where it is: a source folder or a jar.
      for (const className of new Set(classes.map((c) => c.r.className))) {
        lines.push(`      ${className}: ${p.java.find(className) ? 'source' : p.jarContents?.hasClass(className) ? 'jar or class folder' : 'not found'}`);
      }
      for (const code of ['unknown-class', 'unknown-bean']) {
        const found = after.problems.filter(({ d }) => d.code === code);
        lines.push(`  ${code}: ${found.length}`, ...found.map(({ file, d }) => `      ${path.relative(p.layout.hybrisDir, file)}:${d.range.start.line + 1}: ${d.message}`));
      }
      const readings = crons.map((c) => ({ ...c, reading: readCronExpression(c.r.value) }));
      const notRead = readings.filter((c) => !c.reading.sentence);
      lines.push(`  cron expressions read in words: ${readings.length - notRead.length} of ${readings.length}`);
      for (const c of notRead) lines.push(`      ${path.relative(p.layout.hybrisDir, c.file)}:${line(c.doc, c.r.span.start)}: "${c.r.value}" ${c.reading.error ?? '(fields only)'}`);
      // Every different expression with its sentence, to read them through.
      const distinct = new Map(readings.map((c) => [c.r.value, c.reading.sentence ?? c.reading.error ?? '(fields only)']));
      lines.push(`  ${distinct.size} different expressions:`, ...[...distinct].map(([value, words]) => `      ${value} → ${words}`));
      console.log(lines.join('\n') + '\n');
    }
  });
});
