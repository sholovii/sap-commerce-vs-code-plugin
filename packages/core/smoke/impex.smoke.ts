// Parses every .impex file of HYBRIS_SMOKE_PROJECT (or the shop fixture): crashes, errors by kind
// with examples, and timing.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_IMPEX_FORMAT, formatImpex, INTELLIJ_IMPEX_FORMAT, parseImpex, readText, type ImpexFormatOptions } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SKIPPED = new Set(['node_modules', '.git', 'classes', 'testclasses', 'eclipsebin']);

function impexFiles(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !SKIPPED.has(entry.name) && !entry.name.startsWith('.')) impexFiles(full, found);
    else if (entry.isFile() && entry.name.endsWith('.impex')) found.push(full);
  }
  return found;
}

describe(`ImpEx parser on ${project}`, () => {
  it('parses every file without crashing', () => {
    const files = impexFiles(project);
    const crashes: string[] = [];
    const errors = new Map<string, string[]>();
    let blocks = 0;
    let rows = 0;
    let macros = 0;
    const started = performance.now();
    for (const file of files) {
      const text = readText(file);
      try {
        const doc = parseImpex(text);
        blocks += doc.blocks.length;
        rows += doc.blocks.reduce((n, b) => n + b.rows.length, 0);
        macros += doc.macros.length;
        let textLines: string[] | undefined;
        for (const error of doc.errors) {
          const line = doc.lines.positionAt(error.span.start).line;
          const key = error.message.replace(/"[^"]*"/, '"…"');
          textLines ??= text.split(/\r?\n/);
          const sample = `${path.relative(project, file)}:${line + 1}: ${textLines[line]?.trim().slice(0, 110)}`;
          errors.set(key, [...(errors.get(key) ?? []), sample]);
        }
      } catch (error) {
        crashes.push(`${path.relative(project, file)}: ${String(error)}`);
      }
    }
    const ms = Math.round(performance.now() - started);
    const lines = [
      '',
      `ImpEx parser on ${project}`,
      `  files:    ${files.length} in ${ms} ms; ${blocks} headers, ${rows} rows, ${macros} macros`,
      `  crashes:  ${crashes.length}`,
      ...crashes.slice(0, 5).map((c) => `    ${c}`),
      `  errors:   ${[...errors.values()].reduce((n, e) => n + e.length, 0)}`,
    ];
    for (const [message, samples] of [...errors].sort((a, b) => b[1].length - a[1].length)) {
      lines.push(`    ${samples.length} × ${message}`, ...samples.slice(0, 4).map((s) => `        ${s}`));
    }
    console.log(lines.join('\n') + '\n');
    expect(crashes).toEqual([]);
  });

  it.each([
    ['defaults', DEFAULT_IMPEX_FORMAT],
    ["the IntelliJ plugin's defaults", INTELLIJ_IMPEX_FORMAT],
  ] as [string, ImpexFormatOptions][])('formats every file with %s without changing values, and formatting again changes nothing', (label, options) => {
    const apply = (text: string) => {
      const parts: string[] = [];
      let at = 0;
      const t0 = performance.now();
      const edits = formatImpex(parseImpex(text), undefined, options);
      formatMs += performance.now() - t0;
      for (const edit of edits) {
        parts.push(text.slice(at, edit.span.start), edit.newText);
        at = edit.span.end;
      }
      parts.push(text.slice(at));
      return parts.join('');
    };
    let formatMs = 0;
    const content = (text: string) =>
      // Header cells without whitespace: the options space them on purpose.
      parseImpex(text).blocks.map((b) => [b.header.mode, b.header.typeCode, ...b.header.columns.map((c) => c.text.replace(/\s+/g, '')), ...b.rows.map((r) => r.fields.map((f) => f.value).join('|').replace(/\|+$/, ''))]);
    const changed: string[] = [];
    const unstable: string[] = [];
    let formatted = 0;
    const started = performance.now();
    for (const file of impexFiles(project)) {
      const text = readText(file);
      const once = apply(text);
      if (once !== text) formatted++;
      if (JSON.stringify(content(once)) !== JSON.stringify(content(text))) changed.push(path.relative(project, file));
      if (apply(once) !== once) unstable.push(path.relative(project, file));
    }
    console.log(
      `  formatter (${label}): ${formatted} files would change; ${Math.round(formatMs)} ms formatting (${Math.round(performance.now() - started)} ms with checks); ` +
        `values changed in ${changed.length}: ${changed.slice(0, 3).join(', ')}; unstable ${unstable.length}: ${unstable.slice(0, 3).join(', ')}`,
    );
    expect(changed.slice(0, 5)).toEqual([]);
    expect(unstable.slice(0, 5)).toEqual([]);
  });
});
