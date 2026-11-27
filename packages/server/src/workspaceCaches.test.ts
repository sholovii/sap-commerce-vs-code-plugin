// The caches of a project on disk: SAP's files apart from the project's own, old files removed,
// and an index read from the cache the same as one parsed afresh. On a copy of the shop fixture.
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Workspace, type ProjectState } from './workspace';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

describe('the caches of a project', () => {
  let root: string;
  let hybris: string;
  let storage: string;
  const load = () => {
    const project = new Workspace(findLayoutsInFolder(root), storage, 'test', () => undefined).projects[0]!;
    return { project, stats: project.load() };
  };
  const caches = () => Object.fromEntries(readdirSync(storage).filter((n) => n.endsWith('.json')).map((n) => [n, statSync(path.join(storage, n)).mtimeMs]));
  const text = (name: string) => readFileSync(path.join(storage, name), 'utf8');
  const addBean = (file: string, id: string) => writeFileSync(file, readFileSync(file, 'utf8').replace('</beans>', `\t<bean id="${id}" class="java.lang.Object"/>\n</beans>`));
  /** What the indexes answer: every type and bean declaration, every Spring file, and what each name of each context resolves to. */
  const answers = (p: ProjectState) =>
    JSON.stringify([
      p.types.files,
      p.beans.files,
      [...p.spring.files.values()],
      p.spring.contexts.map((c) => [c.id, c.files, p.spring.namesIn(c.id).sort().map((name) => p.spring.resolve(c.id, name))]),
    ]);

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-caches-'));
    cpSync(fixture, root, { recursive: true });
    hybris = path.join(root, 'hybris');
    storage = path.join(root, 'storage');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('writes SAP\'s files once and reads them at the next start; a change of an own file rewrites only its own cache', () => {
    load();
    const written = caches();
    // No class of SAP's is in a scanned package of the fixture: an empty half isn't written.
    expect(Object.keys(written).sort()).toEqual(['beans-own-0.json', 'beans-sap-0.json', 'components-own-0.json', 'items-own-0.json', 'items-sap-0.json', 'spring-own-0.json', 'spring-sap-0.json']);
    expect(text('spring-sap-0.json')).toContain('core-spring.xml');
    expect(text('spring-sap-0.json')).not.toContain('shopcore-spring.xml');
    expect(text('spring-own-0.json')).toContain('shopcore-spring.xml');

    // The next start reads both, and writes neither.
    const { project, stats } = load();
    expect(stats.cacheMisses).toBe(0);
    expect(caches()).toEqual(written);

    const spring = path.join(hybris, 'bin', 'custom', 'shop', 'shopcore', 'resources', 'shopcore-spring.xml');
    addBean(spring, 'cachedOwnBean');
    project.takeChanges([{ file: spring, change: 'changed' }]);
    expect(project.hasUnsavedCaches()).toBe(true);
    project.saveCaches();
    expect(project.hasUnsavedCaches()).toBe(false);
    const after = caches();
    expect(Object.keys(after).filter((name) => after[name] !== written[name])).toEqual(['spring-own-0.json']);
    expect(text('spring-own-0.json')).toContain('cachedOwnBean');
  });

  it('moves the entries of an extension that changes area between loads, and leaves none behind', () => {
    load();
    expect(text('spring-own-0.json')).toContain('shopfacades-spring.xml');
    // shopfacades is found by name anywhere under bin: in bin/modules it's one of SAP's.
    mkdirSync(path.join(hybris, 'bin', 'modules', 'moved'));
    renameSync(path.join(hybris, 'bin', 'custom', 'shop', 'shopfacades'), path.join(hybris, 'bin', 'modules', 'moved', 'shopfacades'));
    const moved = load();
    expect(moved.project.model.extensions.find((e) => e.name === 'shopfacades')?.area).toBe('modules');
    // Its files have new paths: read once (beans.xml and Spring XML), then cached with SAP's.
    expect(moved.stats.cacheMisses).toBe(2);
    expect(text('spring-own-0.json')).not.toContain('shopfacades');
    expect(text('beans-own-0.json')).not.toContain('shopfacades');
    expect(text('spring-sap-0.json')).toContain(path.join('moved', 'shopfacades', 'resources', 'shopfacades-spring.xml'));
    expect(text('beans-sap-0.json')).toContain(path.join('moved', 'shopfacades', 'resources', 'shopfacades-beans.xml'));
    expect(load().stats.cacheMisses).toBe(0);
  });

  it('drops the entries of files no longer loaded from both caches', () => {
    load();
    expect(text('spring-sap-0.json')).toContain('commercefacades-spring.xml');
    expect(text('spring-own-0.json')).toContain('shopocc-spring.xml');
    // An extension of the project no longer loaded, and a file of SAP's gone (with a platform update).
    const localExtensions = path.join(hybris, 'config', 'localextensions.xml');
    writeFileSync(localExtensions, readFileSync(localExtensions, 'utf8').replace('<extension dir="${HYBRIS_BIN_DIR}/custom/shop/shopocc"/>', ''));
    rmSync(path.join(hybris, 'bin', 'modules', 'commerce-services', 'commercefacades', 'resources', 'commercefacades-spring.xml'));
    const { project } = load();
    expect(project.model.extensions.map((e) => e.name)).not.toContain('shopocc');
    expect(text('spring-sap-0.json')).not.toContain('commercefacades-spring.xml');
    expect(text('spring-sap-0.json')).toContain('core-spring.xml');
    expect(text('spring-own-0.json')).not.toContain('shopocc');
    expect(text('spring-own-0.json')).toContain('shopcore-spring.xml');
  });

  it('removes cache files under the old names at startup, and nothing else in the folder', () => {
    mkdirSync(path.join(storage, 'classpath'), { recursive: true });
    const kept = ['classpath/pack-0.jar', 'other.json', 'spring-cache-x.json', 'notes-cache-0.json'];
    const old = ['spring-cache-0.json', 'items-cache-0.json', 'beans-cache-1.json', 'components-cache-0.json', 'compiled-cache-0.json', 'spring-cache-0.json.4242.tmp'];
    for (const name of [...kept, ...old]) writeFileSync(path.join(storage, name), '{}');
    load();
    const left = new Set([...readdirSync(storage), ...readdirSync(path.join(storage, 'classpath')).map((n) => `classpath/${n}`)]);
    expect(old.filter((n) => left.has(n))).toEqual([]);
    expect(kept.filter((n) => !left.has(n))).toEqual([]);
  });

  it('starts from a corrupt cache file as from none, and answers the same', () => {
    const fresh = answers(load().project);
    writeFileSync(path.join(storage, 'spring-sap-0.json'), '{"version":');
    writeFileSync(path.join(storage, 'items-own-0.json'), 'not json');
    const { project, stats } = load();
    expect(stats.cacheMisses).toBeGreaterThan(0);
    expect(answers(project)).toBe(fresh);
    expect(load().stats.cacheMisses).toBe(0);
  });

  it('gives the indexes the same answers from the cache as from parsing afresh', () => {
    const parsed = new Workspace(findLayoutsInFolder(root), undefined, 'test', () => undefined).projects[0]!;
    parsed.load();
    load();
    const { project, stats } = load();
    expect([stats.cacheHits > 0, stats.cacheMisses]).toEqual([true, 0]);
    expect(answers(project)).toBe(answers(parsed));
  });
});
