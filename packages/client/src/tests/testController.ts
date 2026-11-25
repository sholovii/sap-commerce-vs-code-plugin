// SAP Commerce tests in VS Code's Test Explorer, run through ant.
// Tree: extension → test class → test method. One run profile per test kind (unit,
// integration, …), each running the matching ant target filtered to the chosen classes.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { failureLine, parseJunitReport, type TestCaseResult, type TestClass, type TestKind } from '@vscode-hybris/core';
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

export class SapCommerceTests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController('hybris', 'SAP Commerce');
  private readonly tags = new Map<TestKind, vscode.TestTag>();
  private readonly data = new WeakMap<vscode.TestItem, ItemData>();
  private readonly disposables: vscode.Disposable[] = [this.controller];
  private profilesCreated = false;
  /** Outcomes of the last run, by item id; for tests. */
  lastOutcomes = new Map<string, RunOutcome>();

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
  async runById(ids: string[], kind: TestKind): Promise<Map<string, RunOutcome>> {
    const items: vscode.TestItem[] = [];
    const visit = (item: vscode.TestItem) => {
      if (ids.includes(item.id)) items.push(item);
      item.children.forEach(visit);
    };
    this.controller.items.forEach(visit);
    const source = new vscode.CancellationTokenSource();
    await this.run(new vscode.TestRunRequest(items), kind, source.token);
    return this.lastOutcomes;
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
      const profile = this.controller.createRunProfile(
        `${KIND_LABELS[kind]} (ant)`,
        vscode.TestRunProfileKind.Run,
        (request, token) => this.run(request, kind, token),
        kind === 'unit',
        this.tags.get(kind),
      );
      this.disposables.push(profile);
    }
  }

  private async run(request: vscode.TestRunRequest, kind: TestKind, token: vscode.CancellationToken): Promise<void> {
    const run = this.controller.createTestRun(request);
    this.lastOutcomes = new Map();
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
        await this.runInstallation(run, entry, classes, kind, token);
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

    const settings = vscode.workspace.getConfiguration('hybris.tests');
    const antArgs = antArguments({
      kind,
      classes: [...classes.keys()].map((t) => ({ extension: t.extension, qualifiedName: t.qualifiedName })),
      extraArguments: settings.get<string[]>('antArguments', []),
      buildFirst: settings.get<boolean>('buildFirst', false),
    });
    const { command, args } = antCommandLine(antArgs);
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(entry.hybrisDir))?.uri.fsPath;
    const env = antEnvironment(process.env, settings.get<string>('javaHome') || undefined, settings.get<Record<string, string>>('environment', {}), workspaceFolder);

    run.appendOutput(`> cd ${entry.platformDir}\r\n> ant ${antArgs.join(' ')}\r\n\r\n`);
    const started = Date.now();
    const exitCode = await runProcess(command, args, entry.platformDir, env, (text) => run.appendOutput(text.replace(/\r?\n/g, '\r\n')), token);
    run.appendOutput(`\r\nant finished with exit code ${exitCode ?? 'none (cancelled)'} after ${Math.round((Date.now() - started) / 1000)} s\r\n`);

    const results = readReport(entry.junitDir, started);
    for (const item of items) {
      const test = this.data.get(item)!.test!;
      const children = methodItems(item, test);
      const classResults = results.filter((r) => r.className === test.qualifiedName);
      if (classResults.length === 0) {
        const why = token.isCancellationRequested
          ? 'Cancelled.'
          : `No results for ${test.simpleName} in ${path.join(entry.junitDir, 'TESTS-TestSuites.xml')}. See the test output: the build may be out of date (run ant all) or ant failed.`;
        this.finish(run, item, 'errored', new vscode.TestMessage(why));
        for (const child of children) this.finish(run, child, 'skipped');
        continue;
      }
      let worst = 'passed' as RunOutcome;
      for (const child of children) {
        const name = this.data.get(child)!.method!;
        const result = classResults.find((r) => r.name === name || r.name.startsWith(`${name}[`));
        if (!result) {
          this.finish(run, child, 'skipped');
          continue;
        }
        if (result.outcome === 'failed') worst = 'failed';
        else if (result.outcome === 'errored' && worst === 'passed') worst = 'errored';
        this.finish(run, child, result.outcome, result.outcome === 'failed' || result.outcome === 'errored' ? failureMessage(result, test) : undefined, result.durationMs);
      }
      this.finish(run, item, worst, worst === 'passed' ? undefined : new vscode.TestMessage('Some tests failed.'));
    }
  }

  private finish(run: vscode.TestRun, item: vscode.TestItem, outcome: RunOutcome, message?: vscode.TestMessage, durationMs?: number): void {
    this.lastOutcomes.set(item.id, outcome);
    if (outcome === 'passed') run.passed(item, durationMs);
    else if (outcome === 'skipped') run.skipped(item);
    else if (outcome === 'failed') run.failed(item, message ?? new vscode.TestMessage('Failed'), durationMs);
    else run.errored(item, message ?? new vscode.TestMessage('Error'), durationMs);
  }

  private findClassItem(test: TestClass): vscode.TestItem | undefined {
    let found: vscode.TestItem | undefined;
    this.controller.items.forEach((extension) => {
      found ??= extension.children.get(`class:${test.qualifiedName}`);
    });
    return found;
  }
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
