// Runs only in the smoke-debug profile: a real test class through ant with the debug profile, a
// breakpoint in it, Debugger for Java (from .vscode-test) attaching to the test JVM.
// HYBRIS_SMOKE_DEBUG_TEST is JSON: { "className": "com.example.SomeIntegrationTest",
// "kind": "integration", "file": "/abs/SomeIntegrationTest.java", "line": 42 } (line one-based,
// on a statement a test method runs). The test waits for the session to stop there, continues,
// and checks that the class passed in the Test Explorer.
import assert from 'node:assert/strict';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisExtensionApi } from '../src/extension';
import type { TestKind } from '@vscode-hybris/core';

const spec = process.env.HYBRIS_SMOKE_DEBUG_TEST
  ? (JSON.parse(process.env.HYBRIS_SMOKE_DEBUG_TEST) as { className: string; kind: TestKind; file: string; line: number })
  : undefined;

(spec ? suite : suite.skip)('Debugging a test through ant on a real project', () => {
  test(`stops at the breakpoint in ${spec?.className}`, async function () {
    this.timeout(15 * 60_000);
    const { className, kind, file, line } = spec!;
    const api = (await vscode.extensions.getExtension<HybrisExtensionApi>('local.vscode-hybris')!.activate())!;
    assert.ok(vscode.extensions.getExtension('vscjava.vscode-java-debug'), 'Debugger for Java is in .vscode-test/extensions');
    const id = `class:${className}`;
    assert.ok(api.tests.classIds().includes(id), `${className} is listed`);

    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(file), new vscode.Position(line - 1, 0)));
    vscode.debug.addBreakpoints([breakpoint]);
    const started = Date.now();
    let attachedAt: number | undefined;
    let stopped: (value: { session: vscode.DebugSession; threadId: number; reason: string }) => void = () => {};
    const stop = new Promise<{ session: vscode.DebugSession; threadId: number; reason: string }>((resolve) => (stopped = resolve));
    const disposables = [
      vscode.debug.onDidStartDebugSession(() => (attachedAt ??= Date.now())),
      vscode.debug.registerDebugAdapterTrackerFactory('java', {
        createDebugAdapterTracker: (session) => ({
          onDidSendMessage: (message: { type?: string; event?: string; body?: { reason?: string; threadId?: number } }) => {
            if (message.type === 'event' && message.event === 'stopped') stopped({ session, threadId: message.body?.threadId ?? 0, reason: message.body?.reason ?? '' });
          },
        }),
      }),
    ];
    try {
      const run = api.tests.runById([id], kind, { debug: true });
      const outcome = await Promise.race([stop, run.then(() => undefined)]);
      assert.ok(outcome, 'the debug session stopped before the run ended');
      const stoppedAt = Date.now();
      // Where it stopped, from the stack as VS Code shows it.
      const stack = (await outcome.session.customRequest('stackTrace', { threadId: outcome.threadId, levels: 1 })) as {
        stackFrames: { name: string; line: number; source?: { path?: string; name?: string } }[];
      };
      const top = stack.stackFrames[0];
      console.log(
        `    attached after ${attachedAt ? Math.round((attachedAt - started) / 1000) : '?'} s, stopped (${outcome.reason}) after ${Math.round((stoppedAt - started) / 1000)} s in ${top?.name} at line ${top?.line}`,
      );
      assert.equal(outcome.reason, 'breakpoint');
      assert.equal(top?.line, line);
      // The frame's source is there only when Red Hat Java has the file in a project; its name always says the class.
      assert.ok(top?.name.startsWith(`${path.basename(file, '.java')}.`), top?.name);
      vscode.debug.removeBreakpoints([breakpoint]);
      await outcome.session.customRequest('continue', { threadId: outcome.threadId });
      const outcomes = await run;
      const methods = [...outcomes].filter(([k]) => k.startsWith('method:'));
      console.log(`    ${className}: ${outcomes.get(id)}, ${methods.filter(([, o]) => o === 'passed').length} of ${methods.length} methods passed, ${Math.round((Date.now() - started) / 1000)} s in all`);
      assert.equal(outcomes.get(id), 'passed');
    } finally {
      vscode.debug.removeBreakpoints([breakpoint]);
      for (const d of disposables) d.dispose();
    }
  });
});
