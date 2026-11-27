// Smoke report for a real project: `npm run smoke`.
// Uses HYBRIS_SMOKE_PROJECT, or the shop fixture when it isn't set.
// With HYBRIS_SMOKE_SERVER_LOG pointing at a server console log (hybris/log/tomcat/console-*.log),
// the discovered extensions are also compared with the server's own list.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildBeanIndex,
  buildSpringIndex,
  buildTypeIndex,
  buildPropertyIndex,
  debugPort,
  discoverProject,
  discoverTests,
  findLayoutsInFolder,
  JavaFiles,
  type ExtensionArea,
  type LoadReason,
  type ProjectModel,
  type TypeIndex,
} from '../src';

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

      const started = performance.now();
      const types = buildTypeIndex(model);
      console.log(typeReport(types, Math.round(performance.now() - started), Boolean(layout.platformDir)));
      console.log(codeReport(model));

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

function typeReport(index: TypeIndex, ms: number, platformInstalled: boolean): string {
  const kinds = new Map<string, number>();
  for (const t of index.all()) kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + 1);
  const attributes = index.all().reduce((n, t) => n + t.attributes.length, 0);
  const references = index.files.reduce((n, f) => n + f.references.length, 0);
  const unresolved = new Map<string, number>();
  for (const file of index.files) {
    for (const r of file.references) if (!index.get(r.code)) unresolved.set(r.code, (unresolved.get(r.code) ?? 0) + 1);
  }
  const noCreator = index.all().filter((t) => !t.creator && !t.builtIn).map((t) => t.code);
  const product = index.get('Product');
  return [
    `  type system:   ${index.files.length} items.xml, ${index.size} types (${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')})`,
    `    attributes:  ${attributes} declared; Product has ${product?.attributes.length ?? 0} from ${new Set(product?.attributes.map((a) => a.extension)).size} extensions`,
    `    references:  ${references}, unresolved ${[...unresolved.values()].reduce((a, b) => a + b, 0)}` +
      (unresolved.size ? ` (${[...unresolved].slice(0, 8).map(([c, n]) => `${c} ×${n}`).join(', ')})` : ''),
    `    not created by any extension: ${noCreator.length}${noCreator.length ? ` (${noCreator.slice(0, 8).join(', ')})` : ''}` +
      (platformInstalled ? '' : ' (platform not installed)'),
    `    built in:    ${ms} ms`,
    '',
  ].join('\n');
}

function codeReport(model: ProjectModel): string {
  const time = <T>(build: () => T): [T, number] => {
    const started = performance.now();
    const value = build();
    return [value, Math.round(performance.now() - started)];
  };
  const [beans, beansMs] = time(() => buildBeanIndex(model));
  const [spring, springMs] = time(() => buildSpringIndex(model));
  const [java, javaMs] = time(() => {
    const files = new JavaFiles(model);
    files.findGenerated('ProductModel');
    return files;
  });

  const unknownParents = beans.all().filter((b) => b.extends && !beans.get(b.extends) && !java.find(b.extends)).length;
  const coreFiles = spring.context('core')?.files ?? [];
  let beanCount = 0;
  let aliasCount = 0;
  for (const file of spring.files.values()) {
    beanCount += file.beans.filter((b) => b.topLevel && b.id).length;
    aliasCount += file.aliases.length;
  }
  const unresolved = new Map<string, number>();
  let references = 0;
  let uncertain = 0;
  for (const file of coreFiles) {
    for (const r of spring.files.get(file)?.references ?? []) {
      references++;
      if (!spring.resolve('core', r.name)) unresolved.set(r.name, (unresolved.get(r.name) ?? 0) + 1);
    }
    for (const alias of spring.files.get(file)?.aliases ?? []) if (spring.resolve('core', alias.alias)?.uncertain.length) uncertain++;
  }
  const classes = [...spring.files.values()].flatMap((f) => f.beans.flatMap((b) => (b.className ? [b.className] : [])));
  const withSource = classes.filter((c) => java.find(c)).length;
  const web = spring.contexts.filter((c) => c.kind === 'web');
  const modelService = spring.resolve('core', 'modelService');
  return [
    `  beans.xml:     ${beans.files.length} files, ${beans.size} beans; unknown parent ${unknownParents}; ${beansMs} ms`,
    `  spring:        global ${spring.context('global')?.files.length} files, core ${coreFiles.length} files, ${web.length} web contexts; ${springMs} ms`,
    `    beans:       ${beanCount} named, ${aliasCount} aliases; modelService → ${modelService?.bean?.id} (${modelService?.bean?.extension})`,
    `    references:  ${references} in core, unresolved ${[...unresolved.values()].reduce((a, b) => a + b, 0)}` +
      (unresolved.size ? ` (${[...unresolved].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n, c]) => `${n} ×${c}`).join(', ')})` : ''),
    `    uncertain:   ${uncertain} aliases whose winner doesn't depend on what it replaces`,
    `  java:          ${java.roots.length} source folders; bean classes with source ${withSource} of ${classes.length}; ${javaMs} ms`,
    testReport(model),
    '',
  ].join('\n');
}

function testReport(model: ProjectModel): string {
  const started = performance.now();
  const tests = discoverTests(model);
  const ms = Math.round(performance.now() - started);
  const kinds = new Map<string, number>();
  for (const t of tests) kinds.set(t.kind, (kinds.get(t.kind) ?? 0) + 1);
  const methods = tests.reduce((n, t) => n + t.methods.length, 0);
  const empty = tests.filter((t) => t.methods.length === 0).map((t) => t.simpleName);
  return (
    `  debug port:    ${debugPort(buildPropertyIndex({ layout: model.layout, extensions: model.extensions, optionalConfigDir: process.env.HYBRIS_OPT_CONFIG_DIR }))}\n` +
    `  tests:         ${tests.length} classes (${[...kinds].map(([k, n]) => `${k} ${n}`).join(', ')}), ${methods} methods; ${ms} ms` +
    (empty.length ? `\n    no @Test:    ${empty.length} (${empty.slice(0, 5).join(', ')})` : '')
  );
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
