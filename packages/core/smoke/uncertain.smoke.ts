// Lists aliases whose winner doesn't depend on the extension it replaces, on HYBRIS_SMOKE_PROJECT.
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildSpringIndex, discoverProject, findLayoutsInFolder } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`uncertain Spring aliases in ${project}`, () => {
  it('lists them', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const spring = buildSpringIndex(discoverProject(layout));
      const lines: string[] = [];
      const seen = new Set<string>();
      for (const file of spring.context('core')?.files ?? []) {
        for (const alias of spring.files.get(file)?.aliases ?? []) {
          if (seen.has(alias.alias)) continue;
          seen.add(alias.alias);
          const r = spring.resolve('core', alias.alias);
          if (!r?.uncertain.length) continue;
          lines.push(`  ${alias.alias}: ${r.steps[0]!.extension} wins over ${r.uncertain.map((u) => u.extension).join(', ')}`);
        }
      }
      console.log(['', `Uncertain aliases: ${lines.length}`, ...lines.slice(0, 15), ''].join('\n'));
    }
  });
});
