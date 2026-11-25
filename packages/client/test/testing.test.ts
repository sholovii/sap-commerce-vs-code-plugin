import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const UNIT = 'class:com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest';
const METHOD = 'method:com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest#returnsNoWarrantiesForUnknownProduct';

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

// The fixture's bin/platform has a fake setantenv.sh and ant that write a JUnit report.
(isShop && process.platform !== 'win32' ? suite : suite.skip)('Tests through ant on fixtures/shop', () => {
  const settings = () => vscode.workspace.getConfiguration('hybris.tests');

  teardown(async () => {
    await settings().update('environment', undefined, vscode.ConfigurationTarget.Global);
  });

  test('lists the test classes in Test Explorer', async () => {
    const ids = (await api()).tests.classIds();
    assert.deepEqual(ids.sort(), [
      'class:com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest',
      UNIT,
    ]);
  });

  test('runs a class and reads the results', async () => {
    const outcomes = await (await api()).tests.runById([UNIT], 'unit');
    assert.equal(outcomes.get(UNIT), 'passed');
    assert.equal(outcomes.get(METHOD), 'passed');
  });

  test('reports a failing test', async () => {
    await settings().update('environment', { HYBRIS_FAKE_RESULT: 'fail' }, vscode.ConfigurationTarget.Global);
    const outcomes = await (await api()).tests.runById([METHOD], 'unit');
    assert.equal(outcomes.get(METHOD), 'failed');
    assert.equal(outcomes.get(UNIT), 'failed');
  });

  test('offers to attach a debugger to the server', async () => {
    await api();
    assert.ok((await vscode.commands.getCommands(true)).includes('hybris.attachDebugger'));
  });

  test('ignores classes of another kind', async () => {
    const outcomes = await (await api()).tests.runById([UNIT], 'integration');
    assert.equal(outcomes.size, 0);
  });
});

// Runs one real test class with real ant, when HYBRIS_SMOKE_TEST_CLASS names it.
const realClass = process.env.HYBRIS_SMOKE_TEST_CLASS;
(realClass && !isShop ? suite : suite.skip)('Tests through ant on a real project', () => {
  test(`runs ${realClass}`, async function () {
    this.timeout(15 * 60_000);
    const tests = (await api()).tests;
    const id = `class:${realClass}`;
    assert.ok(tests.classIds().includes(id), `${realClass} is listed (${tests.classIds().length} classes)`);
    const started = Date.now();
    const outcomes = await tests.runById([id], 'unit');
    const methods = [...outcomes].filter(([k]) => k.startsWith('method:'));
    console.log(`    ${realClass}: ${outcomes.get(id)}, ${methods.filter(([, o]) => o === 'passed').length} of ${methods.length} methods passed, ${Math.round((Date.now() - started) / 1000)} s`);
    assert.equal(outcomes.get(id), 'passed');
  });
});
