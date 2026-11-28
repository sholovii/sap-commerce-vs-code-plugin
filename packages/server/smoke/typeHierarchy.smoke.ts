// The Type Hierarchy view on HYBRIS_SMOKE_PROJECT (or the shop fixture), over the protocol as VS
// Code asks it: prepare on a type in an ImpEx document held in memory (nothing is written), then
// the subtypes and supertypes of the types with the most subtypes. Five runs of each.
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { TypeHierarchyPrepareRequest, TypeHierarchySubtypesRequest, TypeHierarchySupertypesRequest, type TypeHierarchyItem } from 'vscode-languageserver';
import { startServer } from '../src/serverHarness';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const RUNS = 5;

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const started = performance.now();
  const result = await work();
  return [result, performance.now() - started];
}

const range = (ms: number[]) => `${Math.min(...ms).toFixed(1)}–${Math.max(...ms).toFixed(1)} ms`;

describe(`Type Hierarchy on ${project}`, () => {
  it('prepares and expands the types with many subtypes', async () => {
    const layouts = findLayoutsInFolder(project);
    const server = await startServer({ initializationOptions: { layouts, workspaceFolders: [project] } });
    try {
      await server.settled();
      for (const layout of layouts) {
        const lines = ['', `Type Hierarchy of ${layout.hybrisDir}`];
        const codes = ['Item', 'GenericItem', 'Product', 'CronJob', 'Job', 'Link', 'EnumerationValue'];
        // An ImpEx document only the server sees: one header per type.
        const document = await server.open(path.join(layout.hybrisDir, 'type-hierarchy-smoke.impex'), {
          languageId: 'impex',
          text: codes.map((c) => `INSERT ${c};pk\n`).join('\n'),
        });
        for (const code of codes) {
          const prepareMs: number[] = [];
          const subtypesMs: number[] = [];
          const supertypesMs: number[] = [];
          let item: TypeHierarchyItem | undefined;
          let subtypes: TypeHierarchyItem[] = [];
          for (let i = 0; i < RUNS; i++) {
            const [items, ms] = await timed(() => server.client.sendRequest(TypeHierarchyPrepareRequest.type, { textDocument: document.textDocument, position: document.at(`INSERT ${code};`, 0, 'INSERT '.length + 1) }));
            prepareMs.push(ms);
            item = items?.[0];
            if (!item) break;
            const [down, downMs] = await timed(() => server.client.sendRequest(TypeHierarchySubtypesRequest.type, { item: item! }));
            subtypesMs.push(downMs);
            subtypes = down ?? [];
            supertypesMs.push((await timed(() => server.client.sendRequest(TypeHierarchySupertypesRequest.type, { item: item! })))[1]);
          }
          if (!item) {
            lines.push(`  ${code}: no item`);
            continue;
          }
          lines.push(
            `  ${code} (${item.detail}): ${subtypes.length} direct subtypes; prepare ${range(prepareMs)}, subtypes ${range(subtypesMs)}, supertypes ${range(supertypesMs)} (${RUNS} runs)`,
          );
        }
        await document.close();
        console.log(lines.join('\n'));
      }
    } finally {
      await server.stop();
    }
  });
});
