// The caches on their own: SAP's files and the project's own apart, and the lean form of parsed files.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseBeansXml, parseItemsXml, parseSpringXml, readText, type SpringFile } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileCache, parsedFileCodec, SplitCache } from './fileCache';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

describe('SplitCache', () => {
  let dir: string;
  const write = (name: string) => {
    const file = path.join(dir, name);
    writeFileSync(file, name);
    return file;
  };
  const split = () => new SplitCache<string>(new FileCache(path.join(dir, 'sap.json'), 'v'), new FileCache(path.join(dir, 'own.json'), 'v'), (file) => path.basename(file).startsWith('sap'));
  const mtime = (name: string) => statSync(path.join(dir, name)).mtimeMs;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-split-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps each file in its half, and a change of an own file rewrites only the own half', () => {
    const sapFile = write('sap-a.xml');
    const ownFile = write('own-a.xml');
    const cache = split();
    cache.get(sapFile, (t) => t);
    cache.get(ownFile, (t) => t);
    cache.save();
    expect(readFileSync(path.join(dir, 'sap.json'), 'utf8')).toContain('sap-a.xml');
    expect(readFileSync(path.join(dir, 'sap.json'), 'utf8')).not.toContain('own-a.xml');
    expect(readFileSync(path.join(dir, 'own.json'), 'utf8')).toContain('own-a.xml');
    const sapWritten = mtime('sap.json');

    writeFileSync(ownFile, 'changed');
    expect(cache.get(ownFile, (t) => t)).toBe('changed');
    expect([cache.sap.unsaved, cache.own.unsaved, cache.unsaved]).toEqual([false, true, true]);
    cache.save();
    expect(mtime('sap.json')).toBe(sapWritten);
    expect(readFileSync(path.join(dir, 'own.json'), 'utf8')).toContain('changed');
    expect(cache.unsaved).toBe(false);

    // The next start reads both halves.
    const next = split();
    next.get(sapFile, () => 'parsed again');
    next.get(ownFile, () => 'parsed again');
    expect([next.hits, next.misses]).toEqual([2, 0]);
  });

  it('drops what retainOnly leaves out from both halves, and an entry kept in the wrong half', () => {
    const files = ['sap-a.xml', 'sap-b.xml', 'own-a.xml', 'own-b.xml'].map(write);
    const cache = split();
    for (const file of files) cache.get(file, (t) => t);
    cache.save();
    // As if the rule had put own-b.xml with SAP's files before.
    const sap = new FileCache<string>(path.join(dir, 'sap.json'), 'v');
    sap.get(files[3]!, (t) => t);
    sap.save();

    const next = split();
    next.retainOnly(new Set([files[0]!, files[3]!]));
    expect([next.sap.unsaved, next.own.unsaved]).toEqual([true, true]);
    next.save();
    const sapText = readFileSync(path.join(dir, 'sap.json'), 'utf8');
    const ownText = readFileSync(path.join(dir, 'own.json'), 'utf8');
    expect([sapText.includes('sap-a.xml'), sapText.includes('sap-b.xml'), sapText.includes('own-b.xml')]).toEqual([true, false, false]);
    expect([ownText.includes('own-a.xml'), ownText.includes('own-b.xml')]).toEqual([false, true]);
  });

  it('starts a half empty when its file is corrupt, and keeps the other', () => {
    const sapFile = write('sap-a.xml');
    const ownFile = write('own-a.xml');
    const cache = split();
    cache.get(sapFile, (t) => t);
    cache.get(ownFile, (t) => t);
    cache.save();
    writeFileSync(path.join(dir, 'sap.json'), '{"version":"v","entries":{"trunc');

    const next = split();
    expect(next.get(sapFile, () => 'parsed again')).toBe('parsed again');
    expect(next.get(ownFile, () => 'parsed again')).toBe('own-a.xml');
    expect([next.hits, next.misses]).toEqual([1, 1]);
    next.save();
    expect(new FileCache<string>(path.join(dir, 'sap.json'), 'v').peek(sapFile)).toBe('parsed again');
  });

  it('writes nothing without a folder', () => {
    const cache = new SplitCache<string>(new FileCache(undefined, 'v'), new FileCache(undefined, 'v'), () => true);
    cache.get(write('sap-a.xml'), (t) => t);
    expect(cache.unsaved).toBe(false);
    cache.save();
    expect(readdirSync(dir)).toEqual(['sap-a.xml']);
  });
});

describe('parsedFileCodec', () => {
  const resources = (...parts: string[]) => path.join(fixture, 'hybris', 'bin', ...parts);
  const files = {
    items: [resources('custom', 'shop', 'shopcore', 'resources', 'shopcore-items.xml'), resources('platform', 'ext', 'core', 'resources', 'core-items.xml')],
    beans: [resources('custom', 'shop', 'shopfacades', 'resources', 'shopfacades-beans.xml')],
    spring: [resources('custom', 'shop', 'shopcore', 'resources', 'shopcore-spring.xml'), resources('platform', 'ext', 'core', 'resources', 'core-spring.xml')],
  };
  const roundTrip = <T extends { file: string; extension: string }>(value: T): T => {
    const codec = parsedFileCodec<T>();
    return codec.read(JSON.parse(codec.write(value)));
  };

  it('reads back what it wrote: the same values, in the same order', () => {
    const parsed = [
      ...files.items.map((f) => parseItemsXml(readText(f), f, 'shopcore')),
      ...files.beans.map((f) => parseBeansXml(readText(f), f, 'shopfacades')),
      ...files.spring.map((f) => parseSpringXml(readText(f), f, 'shopcore')),
    ];
    for (const value of parsed) {
      const back = roundTrip(value);
      expect(back).toEqual(value);
      expect(JSON.stringify(back)).toBe(JSON.stringify(value));
    }
  });

  it('leaves out the path, the extension and the range field names, and keeps what differs', () => {
    const file = files.spring[0]!;
    const value = parseSpringXml(readText(file), file, 'shopcore');
    const written = parsedFileCodec<SpringFile>().write(value);
    expect(written.split(JSON.stringify(file)).length - 1).toBe(1);
    expect(written).not.toContain('"character"');
    expect(written.length).toBeLessThan(JSON.stringify(value).length / 2);

    // A location in another file, and a declaration of another extension, are written as they are.
    const elsewhere = { file: '/elsewhere.xml', range: { start: { line: 1, character: 2 }, end: { line: 3, character: 4 } } };
    const mixed: SpringFile = { ...value, beans: [{ ...value.beans[0]!, extension: 'other', location: elsewhere }, ...value.beans.slice(1)] };
    const back = roundTrip(mixed);
    expect(back).toEqual(mixed);
    expect(back.beans[0]!.location).toEqual(elsewhere);
    expect(back.beans[0]!.extension).toBe('other');
  });
});
