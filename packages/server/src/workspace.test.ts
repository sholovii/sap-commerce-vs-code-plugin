import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileCache } from './fileCache';
import { Workspace } from './workspace';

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

  it('loads extensions and types', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    expect(project!.model.extensions).toHaveLength(8);
    expect(project!.types.get('Warranty')).toBeDefined();
    expect(project!.isItemsFile(shopcoreItems)).toBe(true);
  });

  it('picks up an edit in an open editor before it is saved', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    open.set(shopcoreItems, readFileSync(shopcoreItems, 'utf8').replace('code="Warranty"', 'code="Guarantee"'));

    expect(project!.updateItemsFile(shopcoreItems)).toBe(true);
    expect(project!.types.get('Guarantee')?.creator?.extension).toBe('shopcore');
    expect(project!.types.get('Warranty')?.creator).toBeUndefined();
  });

  it('ignores files that are not items.xml of a loaded extension', () => {
    const [project] = createWorkspace().projects;
    project!.load();
    expect(project!.updateItemsFile(path.join(root, 'hybris', 'bin', 'modules', 'x-items.xml'))).toBe(false);
  });

  it('reuses the disk cache on the next start and notices changed files', () => {
    const storage = path.join(root, 'storage');
    const first = createWorkspace(storage).projects[0]!.load();
    expect(first).toMatchObject({ cacheHits: 0, cacheMisses: 5 });

    const second = createWorkspace(storage).projects[0]!.load();
    expect(second).toMatchObject({ cacheHits: 5, cacheMisses: 0 });

    writeFileSync(shopcoreItems, readFileSync(shopcoreItems, 'utf8') + '\n<!-- changed -->\n');
    const third = createWorkspace(storage).projects[0]!.load();
    expect(third).toMatchObject({ cacheHits: 4, cacheMisses: 1 });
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
    const file = path.join(dir, 'a.txt');
    writeFileSync(file, 'x');
    const cacheFile = path.join(dir, 'cache.json');
    const v1 = new FileCache<string>(cacheFile, 'v1');
    v1.get(file, (t) => t);
    v1.save();
    const v2 = new FileCache<string>(cacheFile, 'v2');
    v2.get(file, (t) => t);
    expect([v2.hits, v2.misses]).toEqual([0, 1]);
    rmSync(dir, { recursive: true, force: true });
  });
});
