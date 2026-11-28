// The MCP server on HYBRIS_SMOKE_PROJECT (or the shop fixture), as an agent would use it: the
// bundle started as a process three times; each time the first answer after start, then the
// chunk's two questions (which bean wins for an alias in a web context; the problems of an ImpEx
// snippet with an unknown attribute and of a correct one), then a second call of every tool.
// Prints the answers and the timings. Then, in this process, what taking in one changed file of
// each kind costs (the files are read again, not changed). Nothing is written into the project.
//   HYBRIS_SMOKE_MCP_CONTEXT  the web context, by a word of its extension (default: storefront,
//                             else the first web context)
//   HYBRIS_SMOKE_MCP_ALIAS    the name to resolve there (default: one with more than one definition)
//   HYBRIS_OPT_CONFIG_DIR     passed on, as the platform reads it
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { describe, expect, it } from 'vitest';
import { findProjectLayouts, loadProjects } from '../src/cli/projectRun';
import { facts, TestClient } from '../src/mcp/testClient';
import { TOOLS } from '../src/mcp/tools';

const folder = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const root = path.resolve(import.meta.dirname, '../../..');
const RUNS = 3;

const IMPEX = (attribute: string) =>
  "$catalogVersion=catalogversion(catalog(id[default='electronicsProductCatalog']),version[default='Staged'])[unique=true,default='electronicsProductCatalog:Staged']\n" +
  `INSERT_UPDATE Product;code[unique=true];$catalogVersion;${attribute}[lang=en];approvalStatus(code)\n;smoke-1;;A product;approved\n`;

const range = (values: number[]) => `${Math.min(...values)}–${Math.max(...values)} ms`;
const show = (label: string, value: unknown) => console.log(`--- ${label}\n${JSON.stringify(value).slice(0, Number(process.env.HYBRIS_SMOKE_MCP_SHOW ?? 3000))}`);

describe(`the MCP server on ${folder}`, () => {
  it('answers as an agent asks, in a few seconds', { timeout: 900_000 }, async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-mcp-smoke-'));
    const bundle = path.join(dir, 'hybris-mcp.js');
    await esbuild.build({ absWorkingDir: root, entryPoints: ['packages/server/src/mcp/main.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['vscode'], minifyWhitespace: true, minifySyntax: true, define: { __EXTENSION_VERSION__: '"smoke"' }, logLevel: 'silent' });
    const env = { PATH: process.env.PATH ?? '', ...(process.env.HYBRIS_OPT_CONFIG_DIR ? { HYBRIS_OPT_CONFIG_DIR: process.env.HYBRIS_OPT_CONFIG_DIR } : {}) };
    const firstLoaded: number[] = [];
    const firstSpring: number[] = [];
    const second = new Map<string, number[]>();
    const problemsFirst: number[] = [];
    let rss = 0;
    try {
      for (let run = 0; run < RUNS; run++) {
        // The first answer: of a tool that needs the files (extensions), or one that needs the jars too (spring_contexts).
        const started = performance.now();
        const client = new TestClient(bundle, [folder, '--no-watch'], { cwd: dir, env });
        await client.initialize();
        const first = run % 2 === 0 ? 'extensions' : 'spring_contexts';
        facts(await client.call(first));
        (first === 'extensions' ? firstLoaded : firstSpring).push(Math.round(performance.now() - started));
        const contexts = facts(await client.call('spring_contexts')).contexts as { id: string; kind: string; extension?: string }[];
        if (first === 'extensions') firstSpring.push(Math.round(performance.now() - started));
        const word = process.env.HYBRIS_SMOKE_MCP_CONTEXT ?? 'storefront';
        const web = contexts.find((c) => c.kind === 'web' && c.extension?.includes(word)) ?? contexts.find((c) => c.kind === 'web');
        expect(web, 'a web context').toBeDefined();
        const alias = process.env.HYBRIS_SMOKE_MCP_ALIAS ?? 'commercePriceService';
        const bean = facts(await client.call('spring_bean', { name: alias, context: web!.id }));
        const wrong = facts(await client.call('check_impex', { text: IMPEX('nmae') }));
        const right = facts(await client.call('check_impex', { text: IMPEX('name') }));
        if (run === 0) {
          show('contexts', contexts.map((c) => c.id));
          show(`spring_bean ${alias} in ${web!.id}`, bean);
          show('check_impex with nmae', wrong);
          show('check_impex with name', right);
        }
        // Each tool once more, timed.
        const calls: [string, Record<string, unknown>][] = [
          ['extensions', {}],
          ['extensions', { name: 'commerceservices' }],
          ['item_type', { code: 'Product' }],
          ['dto', { name: 'de.hybris.platform.commercefacades.product.data.ProductData' }],
          ['spring_contexts', {}],
          ['spring_bean', { name: alias, context: web!.id }],
          ['references', { kind: 'type', name: 'Product' }],
          ['references', { kind: 'bean', name: alias }],
          ['check_impex', { text: IMPEX('nmae') }],
          ['check_query', { text: 'SELECT {pk} FROM {Product} WHERE {code} = ?code' }],
          ['project_problems', {}],
          ['project_problems', { minSeverity: 'error' }],
          ['property', { key: 'website.electronics.http' }],
        ];
        // While the rest is read in the background a call waits for the reading's current slice
        // (up to 40 ms): time them as an agent's pace has them, once the reading is done.
        const checking = performance.now();
        await client.call('project_problems', { limit: 1 });
        problemsFirst.push(Math.round(performance.now() - checking));
        await new Promise((resolve) => setTimeout(resolve, 5000));
        for (const round of ['first', 'again'] as const) {
          for (const [name, args] of calls) {
            const at = performance.now();
            const result = await client.call(name, args);
            const ms = Math.round(performance.now() - at);
            const key = `${name} ${JSON.stringify(args).slice(0, 40)} (${round})`;
            second.set(key, [...(second.get(key) ?? []), ms]);
            if (run === 0 && round === 'first') console.log(`${key}: ${ms} ms, ${result.content[0]!.text.length} characters${result.isError ? ' (error)' : ''}`);
            if (run === 0 && round === 'first' && name !== 'spring_bean' && name !== 'check_impex') show(key, facts(result));
          }
        }
        if (run === 0) {
          const ps = await import('node:child_process');
          rss = Number(ps.execFileSync('ps', ['-o', 'rss=', '-p', String(client.process.pid)], { encoding: 'utf8' }).trim()) / 1024;
        }
        for (const line of client.lines) expect(JSON.parse(line).jsonrpc).toBe('2.0');
        expect(await client.close()).toBe(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log(`\nFirst answer after start (process start to the answer): extensions ${range(firstLoaded)}, spring_contexts ${range(firstSpring)}`);
    console.log(`The first project_problems (every file checked; right after the questions above): ${range(problemsFirst)}`);
    for (const [key, ms] of second) console.log(`  ${key}: ${range(ms)}`);
    console.log(`Main process memory after the calls: ${Math.round(rss)} MB (the worker thread is in it)`);
    expect(TOOLS.length).toBeGreaterThan(5);
  });

  it('takes in a changed file of each kind', { timeout: 300_000 }, async () => {
    const { loaded } = await loadProjects(findProjectLayouts(folder), { version: 'smoke', ...(process.env.HYBRIS_OPT_CONFIG_DIR ? { optionalConfigDir: path.resolve(process.env.HYBRIS_OPT_CONFIG_DIR) } : {}) });
    const project = loaded[0]!.project;
    await project.impex.warmInBackground(project.types);
    const own = project.model.extensions.filter((e) => e.area === 'custom');
    const ownFile = (pick: (file: string) => boolean, files: Iterable<string>) => [...files].find((f) => pick(f) && own.some((e) => f.startsWith(e.dir + path.sep)));
    const items = ownFile(() => true, project.types.files.map((f) => f.file));
    const spring = ownFile((f) => !f.includes('!/'), project.spring.files.keys());
    const impex = project.impex.impexFiles()[0];
    const cases: [string, string | undefined][] = [
      ['items.xml', items],
      ['Spring XML', spring],
      ['ImpEx', impex],
    ];
    const nothing: number[] = [];
    for (let i = 0; i < 5; i++) {
      const at = performance.now();
      project.takeChanges([]);
      nothing.push(Math.round((performance.now() - at) * 1000) / 1000);
    }
    console.log(`No change: ${Math.min(...nothing)}–${Math.max(...nothing)} ms`);
    for (const [label, file] of cases) {
      if (!file) continue;
      const times: number[] = [];
      for (let i = 0; i < 3; i++) {
        const at = performance.now();
        project.takeChanges([{ file, change: 'changed' }]);
        // What the next answer needs: the ImpEx usages are read again lazily.
        if (label === 'ImpEx') project.impex.usages(project.types, 'type', 'Product');
        times.push(Math.round(performance.now() - at));
      }
      console.log(`One ${label} file changed: ${range(times)}`);
    }
  });
});
