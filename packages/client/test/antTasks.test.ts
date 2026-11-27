import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';

const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
const isShop = root.endsWith(path.join('fixtures', 'shop'));
const hybris = path.join(root, 'hybris');
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);

(isShop ? suite : suite.skip)('Ant tasks on fixtures/shop', () => {
  suiteSetup(() => vscode.extensions.getExtension('local.vscode-hybris')!.activate());

  test('lists the targets, runs one, and its javac errors land in the Problems view', async function () {
    this.timeout(60_000);
    const names = (await vscode.tasks.fetchTasks({ type: 'hybris-ant' })).map((t) => t.name).sort();
    assert.deepEqual(names, ['ant all', 'ant build', 'ant clean', 'ant initialize', 'ant updatesystem']);
    const key = 'hybris.tests.environment';
    await vscode.workspace.getConfiguration().update(key, { HYBRIS_FAKE_JAVAC: '1' }, vscode.ConfigurationTarget.Global);
    try {
      // The environment is read when the tasks are made.
      const build = (await vscode.tasks.fetchTasks({ type: 'hybris-ant' })).find((t) => t.name === 'ant build')!;
      const ended = new Promise<number | undefined>((resolve) => {
        const listener = vscode.tasks.onDidEndTaskProcess((e) => {
          if (e.execution.task.name !== 'ant build') return;
          listener.dispose();
          resolve(e.exitCode);
        });
      });
      await vscode.tasks.executeTask(build);
      assert.equal(await ended, 0);
      const uri = vscode.Uri.file(custom('shopcore/src/com/example/shop/core/warranty/WarrantyService.java'));
      const javac = () => vscode.languages.getDiagnostics(uri).filter((d) => d.source === 'javac');
      for (let waited = 0; waited < 10_000 && !javac().length; waited += 200) await new Promise((r) => setTimeout(r, 200));
      assert.deepEqual(javac().map((d) => `${d.range.start.line}: ${d.message}`), ['2: cannot find symbol']);
    } finally {
      await vscode.workspace.getConfiguration().update(key, undefined, vscode.ConfigurationTarget.Global);
    }
  });
});
