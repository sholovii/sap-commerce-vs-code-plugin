// Configuration properties on HYBRIS_SMOKE_PROJECT (or the shop fixture), with the optional config
// folder of HYBRIS_OPT_CONFIG_DIR: how long the index, the uses and the checks take; Go to
// Definition over the protocol from every use in the own extensions' Java, Spring XML and ImpEx
// whose key is defined (it has to land on the definition that wins); what the checks report; and
// the chain of files of KEYS=a,b,c (or 20 keys picked from those defined more than once).
import path from 'node:path';
import { buildPropertyIndex, findLayoutsInFolder, readText } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { DefinitionRequest, type Location } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { propertiesDiagnosticsByFile } from '../src/features/properties';
import { startServer } from '../src/serverHarness';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const optionalConfigDir = process.env.HYBRIS_OPT_CONFIG_DIR;

const timed = <T>(work: () => T): [T, number] => {
  const started = performance.now();
  const result = work();
  return [result, Math.round(performance.now() - started)];
};

describe(`Configuration properties on ${project}`, () => {
  it('indexes, navigates and checks them', async () => {
    const layouts = findLayoutsInFolder(project);
    for (const p of new Workspace(layouts, undefined, 'smoke', () => undefined).projects) {
      p.load();
      p.setOptionalConfigDir(optionalConfigDir);
      const lines = ['', `Properties of ${p.layout.hybrisDir}`];
      const buildMs: number[] = [];
      for (let i = 0; i < 3; i++) buildMs.push(timed(() => buildPropertyIndex({ layout: p.layout, extensions: p.model.extensions, optionalConfigDir }))[1]);
      const index = p.propertyIndex();
      const [, warmMs] = timed(() => p.propertyUses.all());
      const [, againMs] = timed(() => p.propertyUses.all());
      p.propertyUses.warmed = true;
      const [byFile, checkMs] = timed(() => propertiesDiagnosticsByFile(p));
      lines.push(
        `  index built in ${buildMs.join(', ')} ms: ${index.sources.length} files, ${[...index.keys()].length} keys; optional folder ${index.optionalConfig ? `${index.optionalConfig.dir} (${index.optionalConfig.from})` : 'none'}`,
        `  uses read in ${warmMs} ms (again ${againMs} ms); checked in ${checkMs} ms`,
      );
      const problems = [...byFile].flatMap(([file, diagnostics]) => diagnostics.map((d) => `    ${d.code} ${path.relative(p.layout.hybrisDir, file)}:${d.range.start.line + 1}: ${d.message}`));
      lines.push(`  problems: ${problems.length}`, ...problems);

      // Go to Definition over the protocol from each use in the own extensions whose key is defined.
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const uses = p.propertyUses.all().filter(({ file }) => file.extension && own.has(file.extension)).flatMap(({ file, uses }) => uses.map((u) => ({ ...u, kind: file.kind })));
      const defined = uses.filter((u) => index.has(u.key));
      const server = await startServer({
        initializationOptions: { layouts: [p.layout], workspaceFolders: [project], ...(optionalConfigDir ? { testEnvironment: { HYBRIS_OPT_CONFIG_DIR: optionalConfigDir } } : {}) },
      });
      try {
        const results = new Map<string, { ok: number; wrong: string[] }>();
        const definitionMs: number[] = [];
        const byFileUses = new Map<string, typeof defined>();
        for (const u of defined) byFileUses.set(u.file, [...(byFileUses.get(u.file) ?? []), u]);
        for (const [file, fileUses] of byFileUses) {
          const document = await server.open(file, { text: readText(file) });
          for (const u of fileUses) {
            const position = { line: u.range.start.line, character: u.range.start.character + 1 };
            const started = performance.now();
            const found = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position })) as Location[] | null;
            definitionMs.push(performance.now() - started);
            const winner = index.winner(u.key)!;
            const result = results.get(u.kind) ?? { ok: 0, wrong: [] };
            const at = found?.[0];
            if (found?.length === 1 && at && URI.parse(at.uri).fsPath === winner.file && at.range.start.line === winner.keyRange.start.line) result.ok++;
            else result.wrong.push(`${path.basename(file)}:${u.range.start.line + 1} ${u.key} → ${found?.map((l) => `${path.basename(URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`).join(', ') || 'nothing'}`);
            results.set(u.kind, result);
          }
          await document.close();
        }
        definitionMs.sort((a, b) => a - b);
        const median = definitionMs[Math.floor(definitionMs.length / 2)] ?? 0;
        lines.push(`  Go to Definition from ${defined.length} uses with a defined key (of ${uses.length}); median ${median.toFixed(1)} ms, slowest ${(definitionMs.at(-1) ?? 0).toFixed(1)} ms`);
        for (const [kind, r] of results) lines.push(`    ${kind}: ${r.ok} right, ${r.wrong.length} wrong`, ...r.wrong.slice(0, 10).map((w) => `      ${w}`));
      } finally {
        await server.stop();
      }

      // The chains of some keys, to check by hand.
      const keys = process.env.KEYS?.split(',') ?? pickKeys(index, 20);
      for (const key of keys) {
        lines.push(`  ${key} = ${index.value(key) ?? '(not defined)'}`);
        for (const d of index.definitions(key)) lines.push(`    ${d.kind}${d.extension ? ` ${d.extension}` : ''} ${path.relative(p.layout.hybrisDir, d.file)}:${d.keyRange.start.line + 1} = ${d.value.slice(0, 80)}`);
      }
      console.log(lines.join('\n'));
    }
  });
});

/** Keys defined more than once, spread over the kinds of file that win (the optional folder and local.properties first). */
function pickKeys(index: ReturnType<Workspace['projects'][number]['propertyIndex']>, count: number): string[] {
  const multi = [...index.keys()].filter((k) => index.definitions(k).length > 1).sort();
  const byWinner = new Map<string, string[]>();
  for (const key of multi) {
    const kind = index.winner(key)!.kind;
    byWinner.set(kind, [...(byWinner.get(kind) ?? []), key]);
  }
  const picked: string[] = [];
  const kinds = ['optional', 'local', 'extension', 'platform', 'advanced', 'production', 'build'];
  // Every n-th key of each kind, round robin, so the picks don't cluster alphabetically.
  for (let round = 0; picked.length < count && round < 50; round++) {
    for (const kind of kinds) {
      const keys = byWinner.get(kind) ?? [];
      const step = Math.max(1, Math.floor(keys.length / 5));
      const key = keys[round * step];
      if (key && !picked.includes(key) && picked.length < count) picked.push(key);
    }
  }
  return picked;
}
