// Smoke report for a real project: `npm run smoke`.
// Uses HYBRIS_SMOKE_PROJECT, or the shop fixture when it isn't set.
// With HYBRIS_SMOKE_SERVER_LOG pointing at a server console log (hybris/log/tomcat/console-*.log),
// the discovered extensions are also compared with the server's own list.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject, findLayoutsInFolder, type ExtensionArea, type LoadReason, type ProjectModel } from '../src';

const FIXTURE = path.resolve(import.meta.dirname, '../../../fixtures/shop');
const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? FIXTURE);
const serverLog = process.env.HYBRIS_SMOKE_SERVER_LOG;

describe(`smoke report for ${project}`, () => {
  it('discovers the loaded extensions', () => {
    const layouts = findLayoutsInFolder(project);
    expect(layouts.length, 'no SAP Commerce installation found').toBeGreaterThan(0);

    for (const layout of layouts) {
      const model = discoverProject(layout);
      console.log(report(model));
      expect(model.extensions.length, 'no extensions loaded').toBeGreaterThan(0);

      if (project === FIXTURE) {
        expect(model.extensions.map((e) => e.name)).toEqual([
          'core',
          'catalog',
          'commerceservices',
          'commercefacades',
          'shopcore',
          'shopextras',
          'shopfacades',
          'shopocc',
        ]);
        expect(model.problems).toEqual([]);
      }
      if (serverLog) console.log(compareWithServerLog(model, readFileSync(serverLog, 'utf8')));
    }
  });
});

function report(model: ProjectModel): string {
  const count = <K extends string>(key: (e: ProjectModel['extensions'][number]) => K) => {
    const counts = new Map<K, number>();
    for (const e of model.extensions) counts.set(key(e), (counts.get(key(e)) ?? 0) + 1);
    return [...counts].map(([k, n]) => `${k} ${n}`).join(', ');
  };
  const problems = new Map<string, string[]>();
  for (const p of model.problems) {
    const key = `${p.severity} ${p.code}`;
    problems.set(key, [...(problems.get(key) ?? []), p.message]);
  }
  return [
    '',
    `SAP Commerce at ${model.layout.hybrisDir}`,
    `  platform:      ${model.layout.platformDir ? 'installed' : 'not installed'}`,
    `  on disk:       ${model.availableCount} extensions`,
    `  loaded:        ${model.extensions.length} (${count<ExtensionArea>((e) => e.area)})`,
    `  why loaded:    ${count<LoadReason>((e) => e.reason)}`,
    `  first loaded:  ${model.extensions.slice(0, 6).map((e) => e.name).join(', ')}, …`,
    `  problems:      ${model.problems.length}`,
    ...[...problems].map(([key, messages]) => `    ${key} (${messages.length}): ${messages.slice(0, 3).join(' | ')}`),
    `  discovery:     ${model.durationMs} ms`,
    '',
  ].join('\n');
}

/** Compares with the "Extensions in dependency order" list the server prints on startup. */
function compareWithServerLog(model: ProjectModel, log: string): string {
  const colorCodes = new RegExp(`${String.fromCharCode(27)}?\\[[0-9;]*m`, 'g');
  const lines = log.split(/\r?\n/).map((l) => l.replace(colorCodes, '').replace(/^.*\[hybrisserver\] /, ''));
  const start = lines.findIndex((l) => l.includes('Extensions in dependency order'));
  if (start < 0) return '  server log:    no "Extensions in dependency order" list found';
  const expected: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('---')) continue;
    const match = /^(?:@deprecated )?(\w+)(?:->\S+)?(?: <-\?-\S+)? \S+ \[[^\]]*\]/.exec(line);
    if (!match) break;
    expected.push(match[1]!);
  }
  const actual = model.extensions.map((e) => e.name);
  const missing = expected.filter((n) => !actual.includes(n));
  const extra = actual.filter((n) => !expected.includes(n));
  const samePositions = expected.filter((n, i) => actual[i] === n).length;
  const firstDifference = expected.findIndex((n, i) => actual[i] !== n);
  const position = new Map(actual.map((n, i) => [n, i]));
  const violations = model.extensions.flatMap((e) =>
    e.requires.filter((r) => position.has(r) && position.get(r)! > position.get(e.name)!).map((r) => `${e.name} before ${r}`),
  );
  return [
    `  server log:    ${expected.length} extensions listed`,
    `    missing:     ${missing.length ? missing.join(', ') : 'none'}`,
    `    extra:       ${extra.length ? extra.join(', ') : 'none'}`,
    `    same place:  ${samePositions} of ${expected.length}${firstDifference >= 0 ? `, first difference at #${firstDifference}` : ''}`,
    `    order breaks a requirement: ${violations.length ? violations.join(', ') : 'never'}`,
    '',
  ].join('\n');
}
