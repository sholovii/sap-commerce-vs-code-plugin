// The tests of changed classes and Go to Test or Class, over the protocol. The changed tests in a
// temporary git repository made from a copy of the shop fixture (main is the fixture as it is).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterEach, describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { CHANGED_TESTS_REQUEST, TEST_OR_CLASS_REQUEST, TESTS_REQUEST } from './protocol';
import { HYBRIS_DIR, startServer, type TestServer } from './serverHarness';

const fixtures = path.resolve(import.meta.dirname, '../../../fixtures');
const CORE = 'hybris/bin/custom/shop/shopcore';
const FACADES = 'hybris/bin/custom/shop/shopfacades';

describe('tests of changed classes', { timeout: 20_000 }, () => {
  let root: string | undefined;
  let server: TestServer | undefined;
  const run = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' }).toString();
  const repository = () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-changed-tests-'));
    cpSync(path.join(fixtures, 'shop'), root, { recursive: true });
    run('init', '--quiet', '--initial-branch=main');
    run('add', '.');
    run('commit', '--quiet', '-m', 'base');
    run('checkout', '--quiet', '-b', 'feature');
    return root;
  };
  const start = async (trusted: boolean) => {
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root!), workspaceFolders: [root!], review: { trusted } } });
    await server.settled();
    return server;
  };
  const edit = (relative: string) => {
    const file = path.join(root!, relative);
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n// changed\n`);
  };
  afterEach(async () => {
    await server?.stop();
    server = undefined;
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it('picks the tests of a changed class and a changed test, committed or not', async () => {
    repository();
    edit(`${CORE}/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java`);
    run('commit', '--quiet', '-am', 'service');
    edit(`${FACADES}/testsrc/com/example/shop/facades/warranty/impl/DefaultWarrantyFacadeTest.java`);
    edit(`${CORE}/src/com/example/shop/core/warranty/WarrantyService.java`);
    const s = await start(true);
    const [entry] = await s.client.sendRequest(CHANGED_TESTS_REQUEST, {});
    expect(entry).toMatchObject({ state: 'ready', ref: 'main', changedFiles: 3, changedJavaFiles: 3 });
    if (entry?.state !== 'ready') return;
    expect(entry.tests.map((t) => `${t.kind}:${t.qualifiedName}:${t.reason}:${path.basename(t.because)}`)).toEqual([
      'integration:com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest:class changed:DefaultWarrantyService.java',
      'unit:com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest:class changed:DefaultWarrantyService.java',
      'unit:com.example.shop.facades.warranty.impl.DefaultWarrantyFacadeTest:test changed:DefaultWarrantyFacadeTest.java',
    ]);
  });

  it('picks nothing on a branch without changes, and runs no git in an untrusted workspace', async () => {
    repository();
    let s = await start(true);
    expect(await s.client.sendRequest(CHANGED_TESTS_REQUEST, {})).toMatchObject([{ state: 'ready', changedFiles: 0, tests: [] }]);
    await s.stop();
    s = await start(false);
    expect(await s.client.sendRequest(CHANGED_TESTS_REQUEST, {})).toMatchObject([{ state: 'off', reason: 'the workspace is not trusted, so git is not run' }]);
  });
});

describe('Go to Test or Class', () => {
  let server: TestServer | undefined;
  afterEach(async () => {
    await server?.stop();
    server = undefined;
  });
  const ask = async (relative: string) => {
    server ??= await startServer();
    const answer = await server.client.sendRequest(TEST_OR_CLASS_REQUEST, { textDocument: { uri: URI.file(path.join(HYBRIS_DIR, relative)).toString() } });
    return { ...answer, found: answer.found.map((f) => f.qualifiedName) };
  };

  it('goes from a class to its tests, unit test first', async () => {
    expect(await ask('bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java')).toEqual({
      target: 'test',
      found: ['com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest', 'com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest'],
    });
  });

  it('goes from a test to its class', async () => {
    expect(await ask('bin/custom/shop/shopcore/testsrc/com/example/shop/core/warranty/impl/DefaultWarrantyServiceIntegrationTest.java')).toEqual({
      target: 'class',
      found: ['com.example.shop.core.warranty.impl.DefaultWarrantyService'],
    });
    expect((await ask('bin/custom/shop/shopfacades/testsrc/com/example/shop/facades/warranty/impl/DefaultWarrantyFacadeTest.java')).found).toEqual([
      'com.example.shop.facades.warranty.impl.DefaultWarrantyFacade',
    ]);
  });

  it('says so when there is none, or the file is in no source folder', async () => {
    expect(await ask('bin/custom/shop/shopcore/src/com/example/shop/core/warranty/WarrantyService.java')).toEqual({
      target: 'test',
      found: [],
      reason: 'No test of WarrantyService (WarrantyServiceTest, WarrantyServiceUnitTest, WarrantyServiceIntegrationTest) in shopcore.',
    });
    expect((await ask('bin/custom/shop/shopcore/Nowhere.java')).reason).toBe('This file is not in a source folder of an extension.');
  });

  it('lists the tests with the JVM options of the test targets, expanded', async () => {
    server = await startServer();
    const [entry] = await server.client.sendRequest(TESTS_REQUEST);
    expect(entry?.javaOptions).toBe('-Xmx2g -Dfile.encoding=UTF-8 -Dshop.reminder.days=30');
    expect(entry?.tests.find((t) => t.simpleName === 'DefaultWarrantyFacadeTest')).toMatchObject({ kind: 'unit', junit5: true, extension: 'shopfacades' });
  });
});
