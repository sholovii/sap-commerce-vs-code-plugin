// The command line as it ships: bundled by esbuild as scripts/build.mjs does, then run as a process
// on the shop fixture. The bundle takes nothing of VS Code, nor the language server's connection.
import { execFile } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCheck } from './hybrisCheck';
import type { ReportedProblem } from './reports';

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

  it('checks the queries of Java files in a worker thread, with what this thread would report', async () => {
    const copy = path.join(dir, 'shop');
    cpSync(shop, copy, { recursive: true });
    const java = path.join(copy, 'hybris/bin/custom/shop/shopcore/src/com/example/shop/core/cli');
    mkdirSync(java, { recursive: true });
    writeFileSync(
      path.join(java, 'CliQueries.java'),
      'package com.example.shop.core.cli;\n\npublic class CliQueries\n{\n\tprivate static final String BROKEN = "SELECT {pk} FROM {NoSuchType}";\n\tprivate static final String JOINED = "SELECT {pk} FROM {Product} WHERE {code} = \'" + code() + "\'";\n}\n',
    );
    const args = [copy, '--format', 'json', '--min-severity', 'hint'];
    const bundled = await node(...args);
    expect(bundled.stderr).not.toContain('worker thread');
    let out = '';
    await runCheck(args, '9.9.9', { stdout: (t) => (out += t), stderr: () => {}, cwd: root, env: {} });
    const problems = (text: string) => (JSON.parse(text) as { problems: ReportedProblem[] }).problems;
    expect(problems(bundled.stdout).filter((p) => p.path.endsWith('.java')).map((p) => `${p.severity} ${p.code}`)).toEqual(['error unknown-type', 'hint joined-value']);
    expect(problems(bundled.stdout)).toEqual(problems(out));
  });

  it('exits with 1 when an error is found, and with 2 for a usage error', async () => {
    expect((await node(shop, '--check', 'springXml.missing-dependency=error', '--quiet')).code).toBe(1);
    expect(await node('--nope')).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining('Unknown option --nope') });
    expect(await node('--version')).toMatchObject({ code: 0, stdout: 'hybris-check 9.9.9\n' });
  });
});
