// Times the ImpEx usage index on HYBRIS_SMOKE_PROJECT (or the shop fixture): the first query
// parses every custom ImpEx file, later ones reuse what didn't change.
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`ImpEx usage index on ${project}`, () => {
  it('times the first and the next query', () => {
    for (const state of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      state.load();
      const lines = ['', `ImpEx usage index on ${state.layout.hybrisDir}`, `  files: ${state.impex.impexFiles().length}`];
      for (const [kind, key] of [['attribute', 'product.code'], ['type', 'product'], ['attribute', 'item.creationtime']] as const) {
        const started = performance.now();
        const found = state.impex.usages(state.types, kind, key);
        lines.push(`  ${kind} ${key}: ${found.length} usages in ${new Set(found.map((l) => l.file)).size} files, ${Math.round(performance.now() - started)} ms`);
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
