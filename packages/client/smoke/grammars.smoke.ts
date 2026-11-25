// Tokenizes every ImpEx file of HYBRIS_SMOKE_PROJECT (or the shop fixture) with our grammar:
// speed, headers recognized, and files where a quoted value never closes.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { tokenize } from '../src/grammars/tokenize';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SKIPPED = new Set(['node_modules', '.git', 'classes', 'testclasses', 'eclipsebin']);

function findFiles(dir: string, extension: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !SKIPPED.has(entry.name) && !entry.name.startsWith('.')) findFiles(full, extension, found);
    else if (entry.isFile() && entry.name.endsWith(extension)) found.push(full);
  }
  return found;
}

describe(`ImpEx grammar on ${project}`, () => {
  it('tokenizes every file quickly and recognizes every header', async () => {
    const files = findFiles(path.join(project, 'hybris', 'bin'), '.impex');
    let lines = 0;
    let headers = 0;
    let missedHeaders = 0;
    const runaway: string[] = [];
    const missedExamples: string[] = [];
    let slowest = { file: '', ms: 0 };
    const started = performance.now();
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const fileStarted = performance.now();
      const tokens = await tokenize('source.impex', text);
      const ms = performance.now() - fileStarted;
      if (ms > slowest.ms) slowest = { file, ms };
      const textLines = text.split(/\r?\n/);
      lines += textLines.length;
      textLines.forEach((line, i) => {
        if (!/^\s*(INSERT_UPDATE|INSERT|UPDATE|REMOVE)\s+\w/i.test(line)) return;
        headers++;
        const first = tokens.find((t) => t.line === i && t.text.trim());
        if (!first?.scopes.includes('keyword.other.mode.impex')) {
          missedHeaders++;
          if (missedExamples.length < 6) {
            missedExamples.push(`${path.relative(project, file)}:${i + 1}: ${line.slice(0, 80)} [${first?.scopes.at(-1)}]`);
          }
        }
      });
      const lastLine = tokens.filter((t) => t.text.trim()).at(-1);
      const insideString = lastLine?.scopes.includes('string.quoted.double.impex');
      const closesString = lastLine?.scopes.includes('punctuation.definition.string.end.impex');
      if (insideString && !closesString) runaway.push(path.relative(project, file));
    }
    const totalMs = Math.round(performance.now() - started);
    console.log(
      [
        '',
        `ImpEx grammar on ${project}`,
        `  files:            ${files.length} (${lines} lines) in ${totalMs} ms`,
        `  slowest:          ${Math.round(slowest.ms)} ms (${path.relative(project, slowest.file)})`,
        `  headers:          ${headers}, not recognized ${missedHeaders}`,
        ...missedExamples.map((e) => `    ${e}`),
        `  unclosed quotes:  ${runaway.length}${runaway.length ? ` (${runaway.slice(0, 5).join(', ')})` : ''}`,
        '',
      ].join('\n'),
    );
    expect(missedHeaders).toBe(0);
    expect(runaway).toEqual([]);
  });
});
