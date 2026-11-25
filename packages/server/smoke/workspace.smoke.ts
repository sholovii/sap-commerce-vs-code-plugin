// Startup with and without the disk cache, on HYBRIS_SMOKE_PROJECT (or the shop fixture).
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`server startup for ${project}`, () => {
  it('is faster with the disk cache', () => {
    const storage = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-smoke-'));
    const load = () => {
      const started = performance.now();
      const stats = new Workspace(findLayoutsInFolder(project), storage, 'smoke', () => undefined).projects.map((p) => p.load());
      return { ms: Math.round(performance.now() - started), stats };
    };
    const cold = load();
    const warm = load();
    rmSync(storage, { recursive: true, force: true });

    const line = (label: string, run: typeof cold) =>
      `  ${label}: ${run.ms} ms total; ` +
      run.stats
        .map((s) => `discovery ${s.discoveryMs}, types ${s.typesMs}, beans ${s.beansMs}, spring ${s.springMs} ms (cache ${s.cacheHits} hits, ${s.cacheMisses} misses)`)
        .join('; ');
    console.log(['', `Server startup for ${project}`, line('without cache', cold), line('with cache   ', warm), ''].join('\n'));
    expect(warm.stats.every((s) => s.cacheMisses === 0)).toBe(true);
  });
});
