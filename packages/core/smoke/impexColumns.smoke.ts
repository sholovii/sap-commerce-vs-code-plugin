// The column commands on the ImpEx files of the own extensions of HYBRIS_SMOKE_PROJECT (or the
// shop fixture), in memory only: for every block, a column moved right and back left, and one
// inserted and removed again, must give the text back exactly; on the files as they are, and once
// more after Format Document, where every command must also leave the block formatted. Each block
// is tried in a text of its own with the macro definitions above it, which is all its reading
// depends on (a command reads the whole file back, which makes thousands of them on a large file
// slow); the commands on the whole of the largest file are timed apart. Reports how many blocks
// and commands were tried, what was refused and why, and anything that failed.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyImpexEdits,
  discoverProject,
  editImpexColumn,
  findLayoutsInFolder,
  formatImpex,
  isImpexBlockFormatted,
  parseImpex,
  readText,
  type ImpexColumnCommand,
  type ImpexEdit,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 5);

function impexFiles(dir: string, found: string[] = []): string[] {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !['node_modules', 'classes', 'testclasses'].includes(entry.name)) impexFiles(full, found);
    else if (entry.name.endsWith('.impex')) found.push(full);
  }
  return found;
}

const apply = (text: string, edits: ImpexEdit[]) => applyImpexEdits(text, edits);

describe(`ImpEx column commands on ${project}`, () => {
  it('moves, inserts and removes columns there and back without changing the text', () => {
    const layout = findLayoutsInFolder(project)[0];
    if (!layout) return;
    const model = discoverProject(layout);
    const files = model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').flatMap((e) => impexFiles(path.join(e.dir, 'resources')));
    const report: string[] = ['', `ImpEx column commands on ${project}`];
    for (const pass of ['as they are', 'formatted'] as const) {
      const counts = { files: 0, blocks: 0, blocksTried: 0, commands: 0, roundTrips: 0 };
      const refused = new Map<string, string[]>();
      const failures: string[] = [];
      const started = performance.now();
      for (const file of files) {
        let text = readText(file);
        if (pass === 'formatted') text = apply(text, formatImpex(parseImpex(text)));
        const whole = parseImpex(text);
        counts.files++;
        counts.blocks += whole.blocks.length;
        whole.blocks.forEach((wholeBlock) => {
          // The block with the macros above it.
          const regionStart = whole.lines.offsetAt({ line: whole.lines.positionAt(wholeBlock.header.span.start).line, character: 0 });
          const regionEnd = wholeBlock.rows.at(-1)?.span.end ?? wholeBlock.header.span.end;
          const macros = whole.macros.filter((m) => m.span.end <= regionStart).map((m) => text.slice(m.span.start, m.span.end));
          const blockText = [...macros, text.slice(regionStart, regionEnd)].join('\n');
          const doc = parseImpex(blockText);
          const blockIndex = 0;
          const block = doc.blocks[blockIndex];
          if (!block) return;
          const n = block.header.columns.length;
          const where = `${path.relative(project, file)}:${whole.lines.positionAt(wholeBlock.header.span.start).line + 1}`;
          const formatted = pass === 'formatted' && isImpexBlockFormatted(doc, block);
          let tried = false;
          // A column moved right from 1, the middle and the one before the last; inserted after the type, the middle and the last.
          const picks = (from: number, to: number) => [...new Set([from, Math.floor((from + to) / 2), to])].filter((c) => c >= from && c <= to);
          const trips: [ImpexColumnCommand, number, ImpexColumnCommand][] = [
            ...picks(1, n - 1).map((c) => ['moveRight', c, 'moveLeft'] as [ImpexColumnCommand, number, ImpexColumnCommand]),
            ...picks(0, n).map((c) => ['insert', c, 'remove'] as [ImpexColumnCommand, number, ImpexColumnCommand]),
          ];
          for (const [command, c, back] of trips) {
            // The cursor in the header's cell of column c (on the type for 0).
            const offset = c === 0 ? block.header.typeSpan.start : block.header.columns[c - 1]!.span.start;
            counts.commands++;
            const first = editImpexColumn(doc, offset, command);
            if ('refused' in first) {
              const reason = first.refused.replace(/Line \d+/, 'Line N').replace(/\$[\w-]+/, '$macro').replace(/\(it has \d+\)/, '(it has N)').replace(/\([^)]*\)/, '(…)');
              refused.set(reason, [...(refused.get(reason) ?? []), where]);
              continue;
            }
            tried = true;
            const moved = apply(blockText, first.edits);
            const afterDoc = parseImpex(moved);
            if (formatted && !(command === 'insert' && c === n) && !isImpexBlockFormatted(afterDoc, afterDoc.blocks[blockIndex]!)) failures.push(`${where}: ${command} ${c} left the block unformatted`);
            const second = editImpexColumn(afterDoc, first.cursor, back);
            counts.commands++;
            if ('refused' in second) {
              failures.push(`${where}: ${command} ${c}, then ${back} refused: ${second.refused}`);
              continue;
            }
            const result = apply(moved, second.edits);
            counts.roundTrips++;
            if (result !== blockText) {
              const at = [...result].findIndex((ch, i) => ch !== blockText[i]);
              failures.push(`${where}: ${command} ${c} and back differs: ${JSON.stringify(blockText.slice(at - 20, at + 20))} → ${JSON.stringify(result.slice(at - 20, at + 20))}`);
            }
          }
          if (tried) counts.blocksTried++;
        });
      }
      const ms = Math.round(performance.now() - started);
      report.push(
        `  ${pass}: ${counts.files} files, ${counts.blocks} blocks, ${counts.blocksTried} tried, ${counts.commands} commands, ${counts.roundTrips} there and back, in ${ms} ms`,
        `    failed: ${failures.length}`,
        ...failures.slice(0, SAMPLES * 2).map((f) => `      ${f}`),
        `    refused (blocks may count more than once):`,
        ...[...refused].sort((a, b) => b[1].length - a[1].length).flatMap(([reason, list]) => [`      ${list.length} × ${reason}`, ...[...new Set(list)].slice(0, SAMPLES).map((w) => `          ${w}`)]),
      );
      expect.soft(failures).toEqual([]);
    }
    // The commands on the whole of the largest file: what a user waits for.
    const largest = files.map((file) => ({ file, text: readText(file) })).sort((a, b) => b.text.length - a.text.length)[0];
    if (largest) {
      const doc = parseImpex(largest.text);
      const block = doc.blocks.find((b) => b.header.columns.length >= 2);
      if (block) {
        const times: number[] = [];
        for (let i = 0; i < 3; i++) {
          const started = performance.now();
          const result = editImpexColumn(doc, block.header.columns[0]!.span.start, 'moveRight');
          times.push(Math.round(performance.now() - started));
          if ('refused' in result) report.push(`  largest file: refused: ${result.refused}`);
        }
        report.push(`  largest file (${path.relative(project, largest.file)}, ${Math.round(largest.text.length / 1024)} KB, ${doc.blocks.length} blocks): a column moved in ${Math.min(...times)}–${Math.max(...times)} ms`);
      }
    }
    console.log(report.join('\n'));
  }, 60 * 60_000);
});
