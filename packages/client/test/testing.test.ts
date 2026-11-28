import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';
import type { ChangedTestsRun } from '../src/tests/testCommands';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const UNIT = 'class:com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest';
const METHOD = 'method:com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest#returnsNoWarrantiesForUnknownProduct';
const INTEGRATION = 'class:com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest';
const JUNIT5 = 'class:com.example.shop.facades.warranty.impl.DefaultWarrantyFacadeTest';
const CORE = path.join(root, 'hybris/bin/custom/shop/shopcore');
const FACADES = path.join(root, 'hybris/bin/custom/shop/shopfacades');

async function api(): Promise<HybrisExtensionApi> {
  return (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
}

// The fixture's bin/platform has a fake setantenv.sh and ant that write a JUnit report.
(isShop && process.platform !== 'win32' ? suite : suite.skip)('Tests through ant on fixtures/shop', () => {
  const settings = () => vscode.workspace.getConfiguration('hybris.tests');

  let original: Pick<HybrisExtensionApi['tests'], 'attach' | 'debuggerInstalled'>;
  suiteSetup(async () => {
    const tests = (await api()).tests;
    original = { attach: tests.attach, debuggerInstalled: tests.debuggerInstalled };
  });

  teardown(async () => {
    await settings().update('environment', undefined, vscode.ConfigurationTarget.Global);
    await vscode.workspace.getConfiguration('hybris.review').update('baseBranch', undefined, vscode.ConfigurationTarget.Global);
    Object.assign((await api()).tests, original);
  });

  test('lists the test classes in Test Explorer', async () => {
    const ids = (await api()).tests.classIds();
    assert.deepEqual(ids.sort(), [INTEGRATION, UNIT, JUNIT5]);
  });

  test('runs a JUnit 5 class and reads the names the JUnit 5 launcher writes', async () => {
    const outcomes = await (await api()).tests.runById([JUNIT5], 'unit');
    assert.equal(outcomes.get(JUNIT5), 'passed');
    assert.equal(outcomes.get(`method:${JUNIT5.slice('class:'.length)}#returnsNoWarrantiesForUnknownProduct`), 'passed');
    assert.equal(outcomes.get(`method:${JUNIT5.slice('class:'.length)}#returnsNoWarrantiesForAnyCode`), 'passed');
  });

  test('says why a JUnit 5 class has no results', async () => {
    await settings().update('environment', { HYBRIS_FAKE_NO_JUNIT5: '1' }, vscode.ConfigurationTarget.Global);
    const tests = (await api()).tests;
    const outcomes = await tests.runById([JUNIT5], 'unit');
    assert.equal(outcomes.get(JUNIT5), 'errored');
    assert.match(tests.lastMessages.get(JUNIT5) ?? '', /JUnit 5 test.*tests\.runner\.legacy=true/);
  });

  test('debugs: passes standalone.javaoptions with a debug agent and attaches on the port the JVM listens on', async () => {
    const tests = (await api()).tests;
    const attached: number[] = [];
    tests.debuggerInstalled = () => true;
    tests.attach = async (_folder, port) => {
      attached.push(port);
      return true;
    };
    const outcomes = await tests.runById([UNIT], 'unit', { debug: true });
    assert.equal(outcomes.get(UNIT), 'passed');
    assert.equal(attached.length, 1);
    const options = tests.lastAntArguments.find((a) => a.startsWith('-Dstandalone.javaoptions='));
    assert.equal(options, `-Dstandalone.javaoptions=-Xmx2g -Dfile.encoding=UTF-8 -Dshop.reminder.days=30 -agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${attached[0]}`);
  });

  test('a debug run says when Debugger for Java is missing, and starts no ant', async () => {
    const tests = (await api()).tests;
    tests.debuggerInstalled = () => false;
    const outcomes = await tests.runById([UNIT], 'unit', { debug: true });
    assert.equal(outcomes.get(UNIT), 'errored');
    assert.match(tests.lastMessages.get(UNIT) ?? '', /Debugger for Java/);
    assert.deepEqual(tests.lastAntArguments, []);
  });

  test('runs the tests of changed classes, one ant run per kind', async () => {
    // Against HEAD of this repository: only the working tree's changes count, and this test makes one.
    await vscode.workspace.getConfiguration('hybris.review').update('baseBranch', 'HEAD', vscode.ConfigurationTarget.Global);
    const service = path.join(CORE, 'src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');
    const text = readFileSync(service, 'utf8');
    let result: ChangedTestsRun | undefined;
    try {
      writeFileSync(service, `${text}\n// changed by testing.test.ts\n`);
      result = await vscode.commands.executeCommand<ChangedTestsRun>('hybris.tests.runChanged');
    } finally {
      writeFileSync(service, text);
    }
    assert.equal(result?.entries[0]?.state, 'ready');
    assert.ok(result.picked.includes('com.example.shop.core.warranty.impl.DefaultWarrantyServiceTest'), result.picked.join(', '));
    assert.ok(result.picked.includes('com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest'), result.picked.join(', '));
    assert.equal(result.outcomes.get(UNIT), 'passed');
    assert.equal(result.outcomes.get(INTEGRATION), 'passed');
  });

  test('says why no tests of changed classes run when there is no base', async () => {
    await vscode.workspace.getConfiguration('hybris.review').update('baseBranch', 'no-such-branch-here', vscode.ConfigurationTarget.Global);
    const result = await vscode.commands.executeCommand<ChangedTestsRun>('hybris.tests.runChanged');
    assert.deepEqual(result?.picked, []);
    assert.match(result?.entries[0]?.state === 'off' ? result.entries[0].reason : '', /no-such-branch-here.*doesn't exist/);
  });

  test('goes from a class to its test and back', async () => {
    await api();
    const service = vscode.Uri.file(path.join(CORE, 'src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java'));
    const opened = await vscode.commands.executeCommand<string>('hybris.tests.goToTestOrClass', { uri: service, choose: 'com.example.shop.core.warranty.impl.DefaultWarrantyServiceIntegrationTest' });
    assert.equal(path.basename(opened), 'DefaultWarrantyServiceIntegrationTest.java');
    assert.equal(path.basename(vscode.window.activeTextEditor?.document.uri.fsPath ?? ''), 'DefaultWarrantyServiceIntegrationTest.java');
    const back = await vscode.commands.executeCommand<string>('hybris.tests.goToTestOrClass');
    assert.equal(back, service.fsPath);
    const facade = await vscode.commands.executeCommand<string>('hybris.tests.goToTestOrClass', vscode.Uri.file(path.join(FACADES, 'testsrc/com/example/shop/facades/warranty/impl/DefaultWarrantyFacadeTest.java')));
    assert.equal(path.basename(facade), 'DefaultWarrantyFacade.java');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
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

// HYBRIS_SMOKE_CHANGED_TESTS=1: Run Tests of Changed Classes on the project's branch, as it is.
(process.env.HYBRIS_SMOKE_CHANGED_TESTS && !isShop ? suite : suite.skip)('Tests of changed classes on a real project', () => {
  test('runs the tests of the changed classes', async function () {
    this.timeout(30 * 60_000);
    await api();
    const started = Date.now();
    const result = await vscode.commands.executeCommand<ChangedTestsRun>('hybris.tests.runChanged');
    const entry = result?.entries[0];
    console.log(
      `    ${entry?.state === 'ready' ? `against ${entry.ref}: ${entry.changedJavaFiles} changed Java files, git ${entry.gitMs} ms` : `off: ${entry?.reason}`}; picked ${result?.picked.join(', ') || 'nothing'}; ${Math.round((Date.now() - started) / 1000)} s`,
    );
    for (const name of result?.picked ?? []) console.log(`      ${name}: ${result?.outcomes.get(`class:${name}`)}`);
    assert.equal(entry?.state, 'ready');
    assert.ok(result.picked.length > 0);
    for (const name of result.picked) assert.equal(result.outcomes.get(`class:${name}`), 'passed', name);
  });
});
