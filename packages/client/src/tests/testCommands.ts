// Run Tests of Changed Classes and Go to Test or Class: the server picks by name (see
// server/src/testsOfChanges.ts); here they're run in the Test Explorer, or opened.
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { CHANGED_TESTS_REQUEST, TEST_OR_CLASS_REQUEST, type ChangedTestsEntry } from '@vscode-hybris/server/protocol';
import type { RunOutcome, SapCommerceTests } from './testController';

export interface ChangedTestsRun {
  entries: ChangedTestsEntry[];
  /** The classes run, by qualified name. */
  picked: string[];
  outcomes: Map<string, RunOutcome>;
}

/** Runs the tests of the files changed against the base branch. Resolves with what was picked and how it went; for tests. */
export async function runChangedTests(client: LanguageClient, tests: SapCommerceTests): Promise<ChangedTestsRun | undefined> {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showInformationMessage('Run Tests of Changed Classes reads the changed files with git, which runs only in a trusted workspace.');
    return undefined;
  }
  const entries = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'SAP Commerce: reading the changed files' }, () =>
    client.sendRequest(CHANGED_TESTS_REQUEST, { baseBranch: vscode.workspace.getConfiguration('hybris.review').get<string>('baseBranch') ?? '' }),
  );
  const ready = entries.flatMap((e) => (e.state === 'ready' ? [e] : []));
  if (ready.length === 0) {
    const reasons = entries.flatMap((e) => (e.state === 'off' ? [e.reason] : []));
    void vscode.window.showInformationMessage(`Run Tests of Changed Classes: ${reasons.join('; ') || 'no SAP Commerce installation in the workspace'}.`);
    return { entries, picked: [], outcomes: new Map() };
  }
  const classes = ready.flatMap((e) => e.tests);
  const describe = ready.map((e) => `${e.changedJavaFiles} changed Java ${e.changedJavaFiles === 1 ? 'file' : 'files'} against ${e.ref}`).join('; ');
  if (classes.length === 0) {
    void vscode.window.showInformationMessage(`No tests to run for ${describe}: no changed test, and no FooTest, FooUnitTest or FooIntegrationTest for a changed Foo in its extension.`);
    return { entries, picked: [], outcomes: new Map() };
  }
  // A test added in this branch may not be in the tree yet.
  await tests.refresh();
  const { outcomes, missing } = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `SAP Commerce: running ${classes.length} test ${classes.length === 1 ? 'class' : 'classes'} of ${describe}`, cancellable: true },
    (_progress, token) => tests.runClasses(classes, token),
  );
  if (missing.length) void vscode.window.showWarningMessage(`Not in the Test Explorer, so not run (no test annotation, or abstract): ${missing.join(', ')}.`);
  return { entries, picked: classes.map((c) => c.qualifiedName), outcomes };
}

/** Opens the test of the class in the editor, or the class of the test. Resolves with the file opened; for tests. */
export async function goToTestOrClass(client: LanguageClient, options: { uri?: vscode.Uri; choose?: string } = {}): Promise<string | undefined> {
  const target = options.uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!target || !target.fsPath.endsWith('.java')) {
    void vscode.window.showInformationMessage('Go to Test or Class works on a Java file.');
    return undefined;
  }
  const answer = await client.sendRequest(TEST_OR_CLASS_REQUEST, { textDocument: { uri: target.toString() } });
  if (answer.found.length === 0) {
    void vscode.window.showInformationMessage(answer.reason ?? 'Nothing found.');
    return undefined;
  }
  let file = answer.found[0]!.file;
  const chosen = options.choose ? answer.found.find((f) => f.qualifiedName === options.choose) : undefined;
  if (chosen) file = chosen.file;
  else if (answer.found.length > 1) {
    const picked = await vscode.window.showQuickPick(
      answer.found.map((f) => ({ label: f.qualifiedName.slice(f.qualifiedName.lastIndexOf('.') + 1), description: f.qualifiedName, file: f.file })),
      { placeHolder: answer.target === 'test' ? 'Which test?' : 'Which class?' },
    );
    if (!picked) return undefined;
    file = picked.file;
  }
  await vscode.window.showTextDocument(vscode.Uri.file(file));
  return file;
}
