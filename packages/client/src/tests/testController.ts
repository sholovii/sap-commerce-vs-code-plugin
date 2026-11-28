// SAP Commerce tests in VS Code's Test Explorer, run through ant.
// Tree: extension → test class → test method. One run profile and one debug profile per test
// kind (unit, integration, …), each running the matching ant target filtered to the chosen
// classes. A debug run starts the test JVM waiting for a debugger (a JDWP agent added to
// `standalone.javaoptions`, which the platform's test targets start it with) and attaches
// Debugger for Java once the agent says it listens.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import * as vscode from 'vscode';
import { failureLine, listeningPort, parseJunitReport, resultsOfMethod, withDebugAgent, type TestCaseResult, type TestClass, type TestKind } from '@vscode-hybris/core';
import type { TestListEntry } from '@vscode-hybris/server/protocol';
import { antArguments, antCommandLine, antEnvironment } from './antCommand';

const KIND_LABELS: Record<TestKind, string> = {
  unit: 'Unit tests',
  integration: 'Integration tests',
  manual: 'Manual tests',
  demo: 'Demo tests',
  performance: 'Performance tests',
};

interface ItemData {
  kind: 'extension' | 'class' | 'method';
  entry: TestListEntry;
  test?: TestClass;
  method?: string;
}

export type RunOutcome = 'passed' | 'failed' | 'errored' | 'skipped';

export const JAVA_DEBUGGER = 'vscjava.vscode-java-debug';

/** Attaches a debugger to the test JVM; resolves whether it started. Replaceable for tests. */
export type AttachDebugger = (folder: vscode.WorkspaceFolder | undefined, port: number, name: string) => Promise<boolean>;

/** Debugger for Java, attached to the port of the test JVM. */
export const attachJavaDebugger: AttachDebugger = async (folder, port, name) =>
  vscode.debug.startDebugging(folder, { type: 'java', request: 'attach', name, hostName: '127.0.0.1', port, timeout: 30_000 });

export class SapCommerceTests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController('hybris', 'SAP Commerce');
  private readonly tags = new Map<TestKind, vscode.TestTag>();
  private readonly data = new WeakMap<vscode.TestItem, ItemData>();
  private readonly disposables: vscode.Disposable[] = [this.controller];
  private profilesCreated = false;
  /** Outcomes of the last run, by item id; for tests. */
  lastOutcomes = new Map<string, RunOutcome>();
  /** The messages of the last run, by item id; for tests. */
  lastMessages = new Map<string, string>();
  /** The ant arguments of the last run; for tests. */
  lastAntArguments: string[] = [];
  /** How the debugger is attached in a debug run; tests replace it. */
  attach: AttachDebugger = attachJavaDebugger;
  /** Whether Debugger for Java is there; tests replace it. */
  debuggerInstalled: () => boolean = () => Boolean(vscode.extensions.getExtension(JAVA_DEBUGGER));

  constructor(private readonly load: () => Promise<TestListEntry[]>) {
    for (const kind of Object.keys(KIND_LABELS) as TestKind[]) this.tags.set(kind, new vscode.TestTag(kind));
    this.controller.refreshHandler = () => this.refresh();
    if (vscode.workspace.isTrusted) this.createProfiles();
    else this.disposables.push(vscode.workspace.onDidGrantWorkspaceTrust(() => this.createProfiles()));

    const watcher = vscode.workspace.createFileSystemWatcher('**/testsrc/**/*.java');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void this.refresh(), 1000);
    };
    watcher.onDidCreate(later);
    watcher.onDidChange(later);
    watcher.onDidDelete(later);
    this.disposables.push(watcher);
  }

  async refresh(): Promise<void> {
    const entries = await this.load();
    const roots: vscode.TestItem[] = [];
    for (const entry of entries) {
      const byExtension = new Map<string, TestClass[]>();
      for (const test of entry.tests) byExtension.set(test.extension, [...(byExtension.get(test.extension) ?? []), test]);
      for (const [extension, tests] of [...byExtension].sort(([a], [b]) => a.localeCompare(b))) {
        const id = entries.length > 1 ? `extension:${entry.hybrisDir}:${extension}` : `extension:${extension}`;
        const item = this.controller.createTestItem(id, extension);
        item.tags = [...new Set(tests.map((t) => t.kind))].map((k) => this.tags.get(k)!);
        item.description = countsByKind(tests);
        this.data.set(item, { kind: 'extension', entry });
        item.children.replace(tests.map((test) => this.classItem(entry, test)));
        roots.push(item);
      }
    }
    this.controller.items.replace(roots);
  }

  /** Ids of all class items, for tests. */
  classIds(): string[] {
    const ids: string[] = [];
    this.controller.items.forEach((extension) => extension.children.forEach((c) => ids.push(c.id)));
    return ids;
  }

  /** Runs items by id without the UI, for tests. Resolves with each run item's outcome. */
  async runById(ids: string[], kind: TestKind, options: { debug?: boolean } = {}): Promise<Map<string, RunOutcome>> {
    const items: vscode.TestItem[] = [];
    const visit = (item: vscode.TestItem) => {
      if (ids.includes(item.id)) items.push(item);
      item.children.forEach(visit);
    };
    this.controller.items.forEach(visit);
    const source = new vscode.CancellationTokenSource();
    await this.run(new vscode.TestRunRequest(items), kind, source.token, options.debug ?? false);
    return this.lastOutcomes;
  }

  /**
   * Runs test classes by name, one run per kind (each kind is its own ant target); for Run Tests
   * of Changed Classes. Resolves with the outcomes of every run; a class not in the Test
   * Explorer (no test annotation, say) is left out and returned in `missing`.
   */
  async runClasses(classes: readonly { qualifiedName: string; kind: TestKind }[], token: vscode.CancellationToken): Promise<{ outcomes: Map<string, RunOutcome>; missing: string[] }> {
    const outcomes = new Map<string, RunOutcome>();
    const missing: string[] = [];
    const byKind = new Map<TestKind, vscode.TestItem[]>();
    for (const c of classes) {
      const item = this.findClassItemByName(c.qualifiedName);
      if (!item) {
        missing.push(c.qualifiedName);
        continue;
      }
      byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), item]);
    }
    for (const [kind, items] of byKind) {
      if (token.isCancellationRequested) break;
      await this.run(new vscode.TestRunRequest(items), kind, token, false);
      for (const [id, outcome] of this.lastOutcomes) outcomes.set(id, outcome);
    }
    return { outcomes, missing };
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  private classItem(entry: TestListEntry, test: TestClass): vscode.TestItem {
    const uri = vscode.Uri.file(test.file);
    const item = this.controller.createTestItem(`class:${test.qualifiedName}`, test.simpleName, uri);
    item.range = toRange(test.range);
    item.description = test.qualifiedName.slice(0, test.qualifiedName.lastIndexOf('.'));
    item.tags = [this.tags.get(test.kind)!];
    this.data.set(item, { kind: 'class', entry, test });
    item.children.replace(
      test.methods.map((method) => {
        const child = this.controller.createTestItem(`method:${test.qualifiedName}#${method.name}`, method.name, uri);
        child.range = toRange(method.range);
        child.tags = item.tags;
        this.data.set(child, { kind: 'method', entry, test, method: method.name });
        return child;
      }),
    );
    return item;
  }

  private createProfiles(): void {
    if (this.profilesCreated) return;
    this.profilesCreated = true;
    for (const kind of Object.keys(KIND_LABELS) as TestKind[]) {
      this.disposables.push(
        this.controller.createRunProfile(`${KIND_LABELS[kind]} (ant)`, vscode.TestRunProfileKind.Run, (request, token) => this.run(request, kind, token, false), kind === 'unit', this.tags.get(kind)),
        this.controller.createRunProfile(`${KIND_LABELS[kind]} (ant, debug)`, vscode.TestRunProfileKind.Debug, (request, token) => this.run(request, kind, token, true), kind === 'unit', this.tags.get(kind)),
      );
    }
  }

  private async run(request: vscode.TestRunRequest, kind: TestKind, token: vscode.CancellationToken, debug: boolean): Promise<void> {
    const run = this.controller.createTestRun(request);
    this.lastOutcomes = new Map();
    this.lastMessages = new Map();
    this.lastAntArguments = [];
    try {
      const selected = this.selectedClasses(request, kind);
      if (selected.size === 0) {
        run.appendOutput(`No ${KIND_LABELS[kind].toLowerCase()} selected.\r\n`);
        return;
      }
      // One ant run per installation.
      const byInstallation = new Map<TestListEntry, Map<TestClass, Set<string> | 'all'>>();
      for (const [test, selection] of selected) {
        const { entry } = selection;
        const classes = byInstallation.get(entry) ?? new Map();
        classes.set(test, selection.methods);
        byInstallation.set(entry, classes);
      }
      for (const [entry, classes] of byInstallation) {
        if (token.isCancellationRequested) break;
        await this.runInstallation(run, entry, classes, kind, token, debug);
      }
    } finally {
      run.end();
    }
  }

  /** The classes a request covers, each with the methods asked for (or all). */
  private selectedClasses(request: vscode.TestRunRequest, kind: TestKind): Map<TestClass, { entry: TestListEntry; methods: Set<string> | 'all' }> {
    const excluded = new Set(request.exclude?.map((i) => i.id) ?? []);
    const result = new Map<TestClass, { entry: TestListEntry; methods: Set<string> | 'all' }>();
    const add = (item: vscode.TestItem) => {
      if (excluded.has(item.id)) return;
      const data = this.data.get(item);
      if (!data) return;
      if (data.kind === 'extension') item.children.forEach(add);
      else if (data.test && data.test.kind === kind) {
        const current = result.get(data.test);
        if (data.kind === 'class') result.set(data.test, { entry: data.entry, methods: 'all' });
        else if (current?.methods !== 'all') {
          const methods = current?.methods instanceof Set ? current.methods : new Set<string>();
          methods.add(data.method!);
          result.set(data.test, { entry: data.entry, methods });
        }
      }
    };
    if (request.include) request.include.forEach(add);
    else this.controller.items.forEach(add);
    return result;
  }

  private async runInstallation(
    run: vscode.TestRun,
    entry: TestListEntry,
    classes: Map<TestClass, Set<string> | 'all'>,
    kind: TestKind,
    token: vscode.CancellationToken,
    debug: boolean,
  ): Promise<void> {
    const items = [...classes.keys()].map((test) => this.findClassItem(test)).filter((i): i is vscode.TestItem => Boolean(i));
    const methodItems = (classItem: vscode.TestItem, test: TestClass) => {
      const wanted = classes.get(test);
      const children: vscode.TestItem[] = [];
      classItem.children.forEach((c) => {
        if (wanted === 'all' || (wanted instanceof Set && wanted.has(this.data.get(c)?.method ?? ''))) children.push(c);
      });
      return children;
    };
    for (const item of items) {
      run.started(item);
      for (const child of methodItems(item, this.data.get(item)!.test!)) run.started(child);
    }

    if (!entry.platformDir) {
      for (const item of items) this.finish(run, item, 'errored', new vscode.TestMessage('The platform is not installed in this workspace, so ant cannot run.'));
      return;
    }

    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(entry.hybrisDir));
    let debugPort: number | undefined;
    const debugArguments: string[] = [];
    if (debug) {
      const problem = await this.debugProblem(entry);
      if (problem) {
        for (const item of items) this.finish(run, item, 'errored', new vscode.TestMessage(problem));
        return;
      }
      debugPort = await freePort();
      // The platform's defaults (heap, module opens, encoding) are kept: the property is passed again whole.
      const javaOptions = (await this.load()).find((e) => e.hybrisDir === entry.hybrisDir)?.javaOptions ?? entry.javaOptions ?? '';
      debugArguments.push(`-Dstandalone.javaoptions=${withDebugAgent(javaOptions, debugPort)}`);
    }

    const settings = vscode.workspace.getConfiguration('hybris.tests');
    const antArgs = antArguments({
      kind,
      classes: [...classes.keys()].map((t) => ({ extension: t.extension, qualifiedName: t.qualifiedName })),
      extraArguments: [...settings.get<string[]>('antArguments', []), ...debugArguments],
      buildFirst: settings.get<boolean>('buildFirst', false),
    });
    this.lastAntArguments = antArgs;
    const { command, args } = antCommandLine(antArgs);
    const env = antEnvironment(process.env, settings.get<string>('javaHome') || undefined, settings.get<Record<string, string>>('environment', {}), folder?.uri.fsPath);

    run.appendOutput(`> cd ${entry.platformDir}\r\n> ant ${antArgs.join(' ')}\r\n\r\n`);
    const started = Date.now();
    // A debug run stops ant when the debugger can't attach: the test JVM would wait for it forever.
    const stop = new vscode.CancellationTokenSource();
    const cancelled = token.onCancellationRequested(() => stop.cancel());
    let session: vscode.DebugSession | undefined;
    const sessions = vscode.debug.onDidStartDebugSession((s) => {
      if (debugPort !== undefined && s.configuration.port === debugPort) session = s;
    });
    let seen = '';
    let attaching = false;
    const output = (text: string) => {
      run.appendOutput(text.replace(/\r?\n/g, '\r\n'));
      if (debugPort === undefined || attaching) return;
      seen = (seen + text).slice(-4096);
      if (listeningPort(seen) !== debugPort) return;
      attaching = true;
      run.appendOutput(`\r\nThe test JVM waits on port ${debugPort} after ${Math.round((Date.now() - started) / 1000)} s; attaching Debugger for Java.\r\n`);
      void this.attach(folder, debugPort, `SAP Commerce tests (port ${debugPort})`).then(
        (ok) => {
          if (!ok) {
            run.appendOutput('\r\nDebugger for Java did not attach; stopping ant.\r\n');
            stop.cancel();
          }
        },
        (error: unknown) => {
          run.appendOutput(`\r\nDebugger for Java did not attach (${error instanceof Error ? error.message : String(error)}); stopping ant.\r\n`);
          stop.cancel();
        },
      );
    };
    let exitCode: number | null;
    try {
      exitCode = await runProcess(command, args, entry.platformDir, env, output, stop.token);
    } finally {
      cancelled.dispose();
      sessions.dispose();
      stop.dispose();
    }
    if (session) void vscode.debug.stopDebugging(session).then(undefined, () => {});
    run.appendOutput(`\r\nant finished with exit code ${exitCode ?? 'none (cancelled)'} after ${Math.round((Date.now() - started) / 1000)} s\r\n`);
    if (debugPort !== undefined && !attaching && exitCode !== null) run.appendOutput(`The test JVM never said it listens on port ${debugPort}: no test JVM was started, or ant passes standalone.javaoptions on differently.\r\n`);

    const results = readReport(entry.junitDir, started);
    for (const item of items) {
      const test = this.data.get(item)!.test!;
      const children = methodItems(item, test);
      const classResults = results.filter((r) => r.className === test.qualifiedName);
      if (classResults.length === 0) {
        const report = path.join(entry.junitDir, 'TESTS-TestSuites.xml');
        const why = token.isCancellationRequested
          ? 'Cancelled.'
          : test.junit5
            ? `No results for ${test.simpleName} in ${report}. It's a JUnit 5 test: ant runs those only through the platform's JUnit 5 launcher, which is off when tests.runner.legacy=true (that runner takes JUnit 4 and Spock only). See the test output: the build may also be out of date (run ant all) or ant failed.`
            : `No results for ${test.simpleName} in ${report}. See the test output: the build may be out of date (run ant all) or ant failed.`;
        this.finish(run, item, 'errored', new vscode.TestMessage(why));
        for (const child of children) this.finish(run, child, 'skipped');
        continue;
      }
      let worst = 'passed' as RunOutcome;
      for (const child of children) {
        const name = this.data.get(child)!.method!;
        const result = combined(resultsOfMethod(classResults, name));
        if (!result) {
          // Ran, but the report doesn't have this method: say so rather than show no result.
          if (worst === 'passed') worst = 'errored';
          this.finish(run, child, 'errored', new vscode.TestMessage(`${test.simpleName} ran, but the report has no result for ${name}.`));
          continue;
        }
        if (result.outcome === 'failed') worst = 'failed';
        else if (result.outcome === 'errored' && worst === 'passed') worst = 'errored';
        this.finish(run, child, result.outcome, result.outcome === 'failed' || result.outcome === 'errored' ? failureMessage(result, test) : undefined, result.durationMs);
      }
      this.finish(run, item, worst, worst === 'passed' ? undefined : new vscode.TestMessage('Some tests failed.'));
    }
  }

  /** Why a debug run can't start, if it can't. */
  private async debugProblem(entry: TestListEntry): Promise<string | undefined> {
    if (!this.debuggerInstalled()) return 'Debugging tests needs the Debugger for Java extension (vscjava.vscode-java-debug).';
    const fresh = (await this.load()).find((e) => e.hybrisDir === entry.hybrisDir) ?? entry;
    if (fresh.javaOptions === undefined) return `standalone.javaoptions is not set in the properties of ${entry.hybrisDir}, so the test JVM's options can't be passed with a debug agent added.`;
    return undefined;
  }

  private findClassItemByName(qualifiedName: string): vscode.TestItem | undefined {
    let found: vscode.TestItem | undefined;
    this.controller.items.forEach((extension) => {
      found ??= extension.children.get(`class:${qualifiedName}`);
    });
    return found;
  }

  private finish(run: vscode.TestRun, item: vscode.TestItem, outcome: RunOutcome, message?: vscode.TestMessage, durationMs?: number): void {
    this.lastOutcomes.set(item.id, outcome);
    if (message) this.lastMessages.set(item.id, typeof message.message === 'string' ? message.message : message.message.value);
    if (outcome === 'passed') run.passed(item, durationMs);
    else if (outcome === 'skipped') run.skipped(item);
    else if (outcome === 'failed') run.failed(item, message ?? new vscode.TestMessage('Failed'), durationMs);
    else run.errored(item, message ?? new vscode.TestMessage('Error'), durationMs);
  }

  private findClassItem(test: TestClass): vscode.TestItem | undefined {
    return this.findClassItemByName(test.qualifiedName);
  }
}

/** One result for a method that ran several times (parameterized): the worst outcome, the time of all. */
function combined(results: TestCaseResult[]): TestCaseResult | undefined {
  if (results.length <= 1) return results[0];
  const rank = { failed: 3, errored: 2, passed: 1, skipped: 0 } as const;
  const worst = results.reduce((a, b) => (rank[b.outcome] > rank[a.outcome] ? b : a));
  return { ...worst, durationMs: results.reduce((sum, r) => sum + r.durationMs, 0) };
}

/** A port nothing listens on now, for the test JVM's debug agent. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function failureMessage(result: TestCaseResult, test: TestClass): vscode.TestMessage {
  const message = new vscode.TestMessage([result.message, result.details].filter(Boolean).join('\n\n'));
  const line = failureLine(result.details, test.qualifiedName);
  if (line) message.location = new vscode.Location(vscode.Uri.file(test.file), new vscode.Position(line - 1, 0));
  return message;
}

/** Results from the aggregated report, if ant wrote it during this run. */
function readReport(junitDir: string, startedAt: number): TestCaseResult[] {
  const file = path.join(junitDir, 'TESTS-TestSuites.xml');
  if (!existsSync(file) || statSync(file).mtimeMs < startedAt - 2000) return [];
  return parseJunitReport(readFileSync(file, 'utf8'));
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  output: (text: string) => void,
  token: vscode.CancellationToken,
): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, detached: process.platform !== 'win32' });
    child.stdout.on('data', (data: Buffer) => output(data.toString()));
    child.stderr.on('data', (data: Buffer) => output(data.toString()));
    const cancel = token.onCancellationRequested(() => {
      // Stop ant and the JVMs it forked.
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else if (child.pid) process.kill(-child.pid, 'SIGTERM');
    });
    child.on('error', (error) => {
      output(`Could not start ant: ${error.message}\n`);
      cancel.dispose();
      resolve(null);
    });
    child.on('close', (code) => {
      cancel.dispose();
      resolve(code);
    });
  });
}

function countsByKind(tests: TestClass[]): string {
  const counts = new Map<TestKind, number>();
  for (const t of tests) counts.set(t.kind, (counts.get(t.kind) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${k}`).join(', ');
}

function toRange(range: { start: { line: number; character: number }; end: { line: number; character: number } }): vscode.Range {
  return new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character);
}
