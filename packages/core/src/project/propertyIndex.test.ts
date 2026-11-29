import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverProject, type LoadedExtension } from './discovery';
import { findLayoutsInFolder, type HybrisLayout } from './layout';
import { checkPropertyFiles, checkPropertyReads } from './propertyChecks';
import { buildPropertyIndex, optionalFiles } from './propertyIndex';
import { parsePropertyEntries, parseProperties } from './properties';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');

describe('properties files', () => {
  it('keep every entry with where its key and value are, a key twice too', () => {
    const text = 'a=1\n  # comment\nb : two \\\n   lines\nc\\:d three\na=4\nempty=\n';
    const entries = parsePropertyEntries(text);
    expect(entries.map((e) => [e.key, e.value])).toEqual([
      ['a', '1'],
      ['b', 'two lines'],
      ['c:d', 'three'],
      ['a', '4'],
      ['empty', ''],
    ]);
    const b = entries[1]!;
    expect(text.slice(b.keyStart, b.keyEnd)).toBe('b');
    expect(text.slice(b.valueStart, b.valueEnd)).toBe('two \\\n   lines');
    expect(text.slice(entries[2]!.keyStart, entries[2]!.keyEnd)).toBe('c\\:d');
    expect(parseProperties(text).get('a')).toBe('4');
  });
});

describe('the property index', () => {
  const [layout] = findLayoutsInFolder(shop);
  const model = discoverProject(layout!);
  let temp: string | undefined;
  afterEach(() => {
    if (temp) rmSync(temp, { recursive: true, force: true });
    temp = undefined;
  });

  it('reads the files in the platform\'s order, the last one winning', () => {
    const index = buildPropertyIndex({ layout: layout!, extensions: model.extensions });
    const relative = (f: string) => path.relative(hybris, f);
    expect(index.sources.map((s) => `${s.kind} ${relative(s.file)}`)).toEqual([
      'advanced bin/platform/resources/advanced.properties',
      'platform bin/platform/project.properties',
      ...model.extensions.map((e) => `extension ${relative(path.join(e.dir, 'project.properties'))}`).filter((s) => !s.includes('unused')),
      'local config/local.properties',
    ]);
    expect(index.definitions('shop.warranty.default.years').map((d) => `${d.kind} ${d.value}`)).toEqual(['extension 2', 'local 3']);
    expect(index.value('shop.warranty.default.years')).toBe('3');
    expect(index.winner('shop.warranty.default.years')).toMatchObject({ kind: 'local', keyRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 27 } } });
    expect(index.definitions('shop.warranty.reminder.days').map((d) => `${d.kind}${d.extension ? ` ${d.extension}` : ''} ${d.value}`)).toEqual(['advanced 14', 'extension shopcore 30']);
    expect(index.map().get('lang.packs')).toBe('en,de');
    expect(index.optionalConfig).toBeUndefined();
  });

  it('reads the optional config folder last: only NN-local.properties, by number', () => {
    const optional = path.join(hybris, 'config', 'optional');
    expect(optionalFiles(optional).map((f) => path.basename(f))).toEqual(['10-local.properties', '20-local.properties']);
    const index = buildPropertyIndex({ layout: layout!, extensions: model.extensions, optionalConfigDir: optional });
    expect(index.optionalConfig).toEqual({ dir: optional, from: 'environment' });
    expect(index.definitions('shop.warranty.default.years').map((d) => `${d.kind} ${d.value}`)).toEqual(['extension 2', 'local 3', 'optional 5']);
    expect(index.value('shop.warranty.reminder.days')).toBe('7');
    expect(index.value('tomcat.debugjavaoptions')).toContain('address=8001');
  });

  /** A project of its own in a temporary folder: a platform and a config folder. */
  function tempProject(files: Record<string, string>): HybrisLayout {
    temp = mkdtempSync(path.join(os.tmpdir(), 'properties-'));
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(temp, file)), { recursive: true });
      writeFileSync(path.join(temp, file), text);
    }
    const dir = path.join(temp, 'hybris');
    return { hybrisDir: dir, binDir: path.join(dir, 'bin'), customDir: path.join(dir, 'bin', 'custom'), configDir: path.join(dir, 'config'), platformDir: path.join(dir, 'bin', 'platform') };
  }

  it('finds the optional folder in hybris.optional.config.dir, and the build number', () => {
    const layout = tempProject({
      'hybris/bin/platform/project.properties': 'a=platform\n',
      'hybris/bin/platform/build.number': 'version=2211.1\n',
      'hybris/config/local.properties': 'hybris.optional.config.dir=${HYBRIS_CONFIG_DIR}/opt\na=local\n',
      'hybris/config/opt/05-local.properties': 'a=optional\n',
    });
    const index = buildPropertyIndex({ layout });
    expect(index.optionalConfig).toEqual({ dir: path.join(layout.configDir, 'opt'), from: 'property' });
    expect(index.value('a')).toBe('optional');
    // Before a build: the platform's build.number, as the build writes it into data/.
    expect(index.value('build.version')).toBe('2211.1');
    // HYBRIS_OPT_CONFIG_DIR wins over the property.
    expect(buildPropertyIndex({ layout, optionalConfigDir: path.join(temp!, 'none') }).value('a')).toBe('local');
  });

  it('leaves the keys it is told to keep as written when it expands, also behind a key in between', () => {
    const layout = tempProject({
      'hybris/bin/platform/project.properties': 'db.user=shop\ndb.password=s3cr3t\ndb.login=${db.user}:${db.password}\ndb.url=jdbc:x://${db.login}@localhost\n',
      'hybris/config/local.properties': '',
    });
    const index = buildPropertyIndex({ layout });
    expect(index.expanded('db.url')).toBe('jdbc:x://shop:s3cr3t@localhost');
    const keep = (name: string) => name.includes('password');
    expect(index.expanded('db.url', keep)).toBe('jdbc:x://shop:${db.password}@localhost');
    expect(index.expanded('db.login', keep)).toBe('shop:${db.password}');
    expect(index.expanded('db.user', keep)).toBe('shop');
  });

  it('reads production.properties when development.mode is false, and expands values', () => {
    const layout = tempProject({
      'hybris/bin/platform/project.properties': 'development.mode=true\nhost=localhost\nurl=http://${host}:${port}\n',
      'hybris/bin/custom/x/project.properties': 'mode=dev\n',
      'hybris/bin/custom/x/production.properties': 'mode=prod\n',
      'hybris/config/local.properties': 'development.mode=false\n',
    });
    const extension = { name: 'x', dir: path.join(layout.customDir, 'x') } as LoadedExtension;
    const index = buildPropertyIndex({ layout, extensions: [extension] });
    expect(index.definitions('mode').map((d) => d.kind)).toEqual(['extension', 'production']);
    expect(index.expanded('url')).toBe('http://localhost:${port}');
    writeFileSync(path.join(layout.configDir, 'local.properties'), '');
    expect(buildPropertyIndex({ layout, extensions: [extension] }).value('mode')).toBe('dev');
  });

  it('reads open files through readText', () => {
    const local = path.join(layout!.configDir, 'local.properties');
    const index = buildPropertyIndex({ layout: layout!, extensions: model.extensions, readText: (f) => (f === local ? 'shop.warranty.default.years=9\n' : undefined) });
    expect(index.sources.map((s) => s.kind)).toEqual(['local']);
    expect(index.value('shop.warranty.default.years')).toBe('9');
  });
});

describe('the property checks', () => {
  const layout = findLayoutsInFolder(shop)[0]!;
  const local = path.join(layout.configDir, 'local.properties');

  it('report a key defined twice in one file on the definition that loses', () => {
    const index = buildPropertyIndex({ layout, readText: (f) => (f === local ? 'a=1\nb=2\na=3\na=4\n' : undefined) });
    const problems = checkPropertyFiles(index, (s) => s.kind === 'local');
    expect(problems.map((p) => `${p.code} ${p.location.range.start.line + 1}: ${p.message}`)).toEqual([
      'duplicate-key 1: a is defined again on line 4 of this file, which wins.',
      'duplicate-key 3: a is defined again on line 4 of this file, which wins.',
    ]);
    expect(checkPropertyFiles(index, () => false)).toEqual([]);
  });

  it('report a key read without a default that no file defines, unless the platform isn\'t on disk', () => {
    const index = buildPropertyIndex({ layout, extensions: discoverProject(layout).extensions });
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const reads = [
      { file: 'A.java', key: 'shop.default.language', range, hasDefault: false },
      { file: 'A.java', key: 'nowhere', range, hasDefault: true },
      { file: 'A.java', key: 'tenantId', range, hasDefault: false },
      { file: 'A.java', key: 'nowhere', range, hasDefault: false, constant: 'NOWHERE_KEY' },
    ];
    expect(checkPropertyReads(index, reads, true).map((p) => `${p.code} ${p.severity} ${p.message}`)).toEqual([
      "unknown-key info nowhere (NOWHERE_KEY) is defined in no properties file the platform reads, and is read without a default. It may come from an environment variable or the cloud's configuration.",
    ]);
    expect(checkPropertyReads(index, reads, false)).toEqual([]);
  });
});
