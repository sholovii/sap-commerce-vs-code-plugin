// The command line as it ships: bundled by esbuild as scripts/build.mjs does, then run as a process
// on the shop fixture. The bundle takes nothing of VS Code, nor the language server's connection.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../../..');
const shop = path.join(root, 'fixtures/shop');

describe('the bundled command line', { timeout: 30_000 }, () => {
  let dir: string;
  let bundle: string;
  let inputs: string[];

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-cli-bundle-'));
    bundle = path.join(dir, 'hybris-check.js');
    const result = await esbuild.build({
      absWorkingDir: root,
      entryPoints: ['packages/server/src/cli/main.ts'],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['vscode'],
      define: { __EXTENSION_VERSION__: JSON.stringify('9.9.9') },
      metafile: true,
      logLevel: 'silent',
    });
    inputs = Object.keys(result.metafile.inputs);
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const node = (...args: string[]) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [bundle, ...args], { cwd: root, env: { PATH: process.env.PATH ?? '' } }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, stdout, stderr }));
    });

  it('starts with #! and takes nothing of VS Code or the connection', () => {
    expect(readFileSync(bundle, 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(inputs.some((i) => i.includes('vscode-languageserver/lib/node'))).toBe(false);
    expect(inputs.filter((i) => i.startsWith('packages/server/src/') && /createServer|server\.ts$|lsp\.ts|protocol/.test(i)).map((i) => path.basename(i)).sort()).toEqual(['lsp.ts', 'protocol.ts']);
    expect(readFileSync(bundle, 'utf8')).not.toMatch(/require\("vscode"\)/);
  });

  it('reports the fixture as JSON on stdout, its progress on stderr', async () => {
    const { code, stdout, stderr } = await node('fixtures/shop', '--format', 'json');
    expect(code).toBe(0);
    const report = JSON.parse(stdout);
    expect(report).toMatchObject({ version: 1, tool: { name: 'hybris-check', version: '9.9.9' }, projects: [{ hybrisDir: 'hybris', extensions: 10 }], counts: { error: 0, warning: 1 } });
    expect(stderr).toContain(`${path.join(shop, 'hybris')}: 10 extensions`);
  });

  it('exits with 1 when an error is found, and with 2 for a usage error', async () => {
    expect((await node(shop, '--check', 'springXml.missing-dependency=error', '--quiet')).code).toBe(1);
    expect(await node('--nope')).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining('Unknown option --nope') });
    expect(await node('--version')).toMatchObject({ code: 0, stdout: 'hybris-check 9.9.9\n' });
  });
});
