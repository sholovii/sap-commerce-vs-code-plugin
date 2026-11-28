import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder, type SpringFile } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { FileCache } from './fileCache';
import { sameImports, Workspace } from './workspace';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

describe('Workspace', () => {
  let root: string;
  let shopcoreItems: string;
  const open = new Map<string, string>();
  const createWorkspace = (storage?: string) =>
    new Workspace(findLayoutsInFolder(root), storage, 'test', (file) => open.get(file));

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-ws-'));
    cpSync(fixture, root, { recursive: true });
    shopcoreItems = path.join(root, 'hybris', 'bin', 'custom', 'shop', 'shopcore', 'resources', 'shopcore-items.xml');
    open.clear();
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('rebuilds the Spring index when a scanned class is added, renamed or removed', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    const shopcore = path.join(root, 'hybris', 'bin', 'custom', 'shop', 'shopcore', 'src', 'com', 'example', 'shop', 'core');
    const added = path.join(shopcore, 'process', 'actions', 'ExpireWarrantyAction.java');
    writeFileSync(added, 'package com.example.shop.core.process.actions;\n\nimport org.springframework.stereotype.Component;\n\n@Component\npublic class ExpireWarrantyAction {}\n');
    expect(project!.javaFileChanged(added, 'created')).toBe(true);
    project!.rebuildSpringIndex();
    expect(project!.spring.resolve('core', 'expireWarrantyAction')?.bean?.className).toBe('com.example.shop.core.process.actions.ExpireWarrantyAction');
    // Outside the scanned packages nothing changes.
    expect(project!.javaFileChanged(path.join(shopcore, 'Other.java'), 'created')).toBe(false);

    // Edited in the editor: a new bean name counts, a class name further down doesn't.
    open.set(added, readFileSync(added, 'utf8').replace('@Component', '@Component("expire")'));
    expect(project!.javaFileChanged(added, 'edited')).toBe(true);
    project!.rebuildSpringIndex();
    expect(project!.spring.resolve('core', 'expire')).toBeDefined();
    open.set(added, `\n\n${open.get(added)}`);
    expect(project!.javaFileChanged(added, 'edited')).toBe(false);

    open.delete(added);
    rmSync(added);
    expect(project!.javaFileChanged(added, 'deleted')).toBe(true);
    project!.rebuildSpringIndex();
    expect(project!.spring.resolve('core', 'expireWarrantyAction')).toBeUndefined();
  });

  it('reads uncached jars after loading, and from the cache on the next start', async () => {
    const storage = path.join(root, 'storage');
    const [project] = createWorkspace(storage).projects;
    project!.load();
    expect(project!.spring.resolve('core', 'sampleWarrantyHelper')).toBeUndefined();
    expect(await project!.readCompiledInBackground()).toBe(2);
    expect(project!.spring.resolve('core', 'sampleWarrantyHelper')?.bean?.compiled).toMatch(/commercefacadesserver\.jar$/);

    const [next] = createWorkspace(storage).projects;
    next!.load();
    expect(next!.spring.resolve('core', 'sampleWarrantyHelper')).toBeDefined();
    expect(await next!.readCompiledInBackground()).toBe(0);
  });

  it('loads extensions and types', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    expect(project!.model.extensions).toHaveLength(10);
    expect(project!.types.get('Warranty')).toBeDefined();
    expect(project!.isItemsFile(shopcoreItems)).toBe(true);
  });

  it('picks up an edit in an open editor before it is saved', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    open.set(shopcoreItems, readFileSync(shopcoreItems, 'utf8').replace('code="Warranty"', 'code="Guarantee"'));

    expect(project!.updateFile(shopcoreItems)).toBe(true);
    expect(project!.types.get('Guarantee')?.creator?.extension).toBe('shopcore');
    expect(project!.types.get('Warranty')?.creator).toBeUndefined();
  });

  it('ignores files that are not items.xml of a loaded extension', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    expect(project!.updateFile(path.join(root, 'hybris', 'bin', 'modules', 'x-items.xml'))).toBe(false);
  });

  it('reuses the disk cache on the next start and notices changed files', () => {
    const storage = path.join(root, 'storage');
    // XML files and the Java files of scanned packages (the jar and class folder without sources
    // are read after loading).
    const first = createWorkspace(storage).projects[0]!.load();
    expect(first).toMatchObject({ cacheHits: 0, cacheMisses: 29 });

    const second = createWorkspace(storage).projects[0]!.load();
    expect(second).toMatchObject({ cacheHits: 29, cacheMisses: 0 });

    writeFileSync(shopcoreItems, readFileSync(shopcoreItems, 'utf8') + '\n<!-- changed -->\n');
    const third = createWorkspace(storage).projects[0]!.load();
    expect(third).toMatchObject({ cacheHits: 28, cacheMisses: 1 });
  });

  it('keeps the files of the Spring contexts while no imports change, and lays them out again otherwise', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    const resources = path.join(root, 'hybris', 'bin', 'custom', 'shop', 'shopcore', 'resources');
    const spring = path.join(resources, 'shopcore-spring.xml');
    const facades = path.join(root, 'hybris', 'bin', 'custom', 'shop', 'shopfacades', 'resources', 'shopfacades-spring.xml');
    const layouts = vi.spyOn(project as unknown as { laySpringContexts(): unknown }, 'laySpringContexts');
    const core = () => project!.spring.context('core')!.files;

    // A bean edited in, a batch with the file as it is: the same files, a new index each time.
    const before = project!.spring;
    open.set(spring, readFileSync(spring, 'utf8').replace('</beans>', '<bean id="editedBean" class="java.lang.Object"/></beans>'));
    expect(project!.updateFile(spring)).toBe(true);
    expect(project!.spring.resolve('core', 'editedBean')).toBeDefined();
    open.delete(spring);
    expect(project!.takeChanges([{ file: spring, change: 'changed' }, { file: facades, change: 'changed' }])).toEqual({ reload: false, problems: true });
    expect(project!.spring.resolve('core', 'editedBean')).toBeUndefined();
    expect(project!.spring).not.toBe(before);
    expect(layouts).not.toHaveBeenCalled();

    // An import, a properties file, a file added: laid out again.
    const extra = path.join(resources, 'shopcore-extra-spring.xml');
    writeFileSync(extra, '<beans><bean id="extraBean" class="java.lang.Object"/></beans>');
    writeFileSync(spring, readFileSync(spring, 'utf8').replace('</beans>', '<import resource="shopcore-extra-spring.xml"/></beans>'));
    project!.takeChanges([{ file: spring, change: 'changed' }]);
    expect(layouts).toHaveBeenCalledTimes(1);
    expect(core()).toContain(extra);
    expect(project!.spring.resolve('core', 'extraBean')).toBeDefined();
    project!.takeChanges([{ file: path.join(root, 'hybris', 'config', 'local.properties'), change: 'changed' }]);
    expect(layouts).toHaveBeenCalledTimes(2);
    project!.takeChanges([{ file: path.join(resources, 'other.xml'), change: 'created' }]);
    project!.rebuildSpringIndex();
    expect(layouts).toHaveBeenCalledTimes(3);

    // A file of a context gone, with no event of its own (its folder removed, say).
    rmSync(facades);
    project!.rebuildSpringIndex();
    expect(layouts).toHaveBeenCalledTimes(4);
    expect(core()).not.toContain(facades);
    // And with one.
    rmSync(extra);
    project!.takeChanges([{ file: extra, change: 'deleted' }]);
    expect(layouts).toHaveBeenCalledTimes(5);
    expect(core()).not.toContain(extra);
    expect(project!.spring.resolve('core', 'extraBean')).toBeUndefined();
  });

  it('takes a batch with an extension configuration file as a reload, and leaves the rest to it', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    open.set(shopcoreItems, readFileSync(shopcoreItems, 'utf8').replace('code="Warranty"', 'code="Guarantee"'));
    const changes = [
      { file: shopcoreItems, change: 'changed' as const },
      { file: path.join(root, 'hybris', 'config', 'localextensions.xml'), change: 'changed' as const },
    ];
    expect(project!.takeChanges(changes)).toEqual({ reload: true, problems: true });
    expect(project!.types.get('Guarantee')).toBeUndefined();
    // Added and removed items.xml and beans.xml files change the extensions' files: a reload too.
    expect(project!.takeChanges([{ file: path.join(root, 'hybris', 'bin', 'custom', 'shop', 'shopcore', 'resources', 'more-items.xml'), change: 'created' }]).reload).toBe(true);
  });

  it('compares the imports of two parses of a Spring file', () => {
    const file = (...resources: string[]) =>
      ({ file: 'a.xml', extension: 'a', beans: [], aliases: [], references: [], scans: [], imports: resources.map((resource) => ({ resource })) }) as unknown as SpringFile;
    expect(sameImports(file('a.xml', 'b.xml'), file('a.xml', 'b.xml'))).toBe(true);
    expect(sameImports(file('a.xml', 'b.xml'), file('b.xml', 'a.xml'))).toBe(false);
    expect(sameImports(file('a.xml'), file('a.xml', 'b.xml'))).toBe(false);
    expect(sameImports(file(), file())).toBe(true);
  });

  it('finds the project a file belongs to', () => {
    const workspace = createWorkspace();
    expect(workspace.projectFor(shopcoreItems)).toBe(workspace.projects[0]);
    expect(workspace.projectFor(path.join(os.tmpdir(), 'elsewhere.xml'))).toBeUndefined();
  });
});

describe('FileCache', () => {
  it('starts empty when the saved cache has another version', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-cache-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'a.txt');
    writeFileSync(file, 'x');
    const cacheFile = path.join(dir, 'cache.json');
    const v1 = new FileCache<string>(cacheFile, 'v1');
    v1.get(file, (t) => t);
    v1.save();
    const v2 = new FileCache<string>(cacheFile, 'v2');
    v2.get(file, (t) => t);
    expect([v2.hits, v2.misses]).toEqual([0, 1]);
  });
});
