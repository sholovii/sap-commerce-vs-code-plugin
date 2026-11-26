// Ant targets as VS Code tasks (Tasks: Run Task, type hybris-ant): all, build, clean,
// updatesystem and initialize, plus any target defined in tasks.json. They run from the platform
// folder after setantenv, with the JDK and environment of the hybris.tests settings, as the test
// runner does; javac errors go to the Problems view ($hybris-javac). initialize, which drops the
// database, asks first.
import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import type { HybrisLayout } from '@vscode-hybris/core';
import { antCommandLine, antEnvironment } from './tests/antCommand';

export const ANT_TASK_TYPE = 'hybris-ant';

interface AntTaskDefinition extends vscode.TaskDefinition {
  target: string;
  arguments?: string[];
}

const TARGETS: { target: string; detail: string; group?: vscode.TaskGroup }[] = [
  { target: 'all', detail: 'Build the platform and extensions, and package them', group: vscode.TaskGroup.Build },
  { target: 'build', detail: 'Compile the extensions', group: vscode.TaskGroup.Build },
  { target: 'clean', detail: 'Delete the compiled classes', group: vscode.TaskGroup.Clean },
  { target: 'updatesystem', detail: "Update the running system's type system and data" },
  { target: 'initialize', detail: 'Drop and create the database (asks first)' },
];

/** Asks before a target that drops the database. */
const DANGEROUS = new Set(['initialize']);

export class AntTaskProvider implements vscode.TaskProvider {
  constructor(private readonly layouts: readonly HybrisLayout[]) {}

  provideTasks(): vscode.Task[] {
    const layout = this.layouts.find((l) => l.platformDir);
    if (!layout) return [];
    return TARGETS.map(({ target, detail, group }) => {
      const task = this.task({ type: ANT_TASK_TYPE, target }, layout);
      task.detail = detail;
      if (group) task.group = group;
      return task;
    });
  }

  resolveTask(task: vscode.Task): vscode.Task | undefined {
    const definition = task.definition as AntTaskDefinition;
    const layout = this.layouts.find((l) => l.platformDir);
    if (!layout || typeof definition.target !== 'string' || !definition.target) return undefined;
    return this.task(definition, layout);
  }

  private task(definition: AntTaskDefinition, layout: HybrisLayout): vscode.Task {
    const settings = vscode.workspace.getConfiguration('hybris.tests');
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
    const args = [definition.target, ...(definition.arguments ?? [])];
    const { command, args: commandArgs } = antCommandLine(args);
    const env = Object.fromEntries(
      Object.entries(antEnvironment(process.env, settings.get<string>('javaHome') || undefined, settings.get<Record<string, string>>('environment', {}), folder?.uri.fsPath)).filter(
        (e): e is [string, string] => typeof e[1] === 'string',
      ),
    );
    const cwd = layout.platformDir!;
    const execution = DANGEROUS.has(definition.target)
      ? new vscode.CustomExecution(async () => confirmedRun(command, commandArgs, cwd, env, `ant ${args.join(' ')}`))
      : new vscode.ProcessExecution(command, commandArgs, { cwd, env });
    return new vscode.Task(definition, folder ?? vscode.TaskScope.Workspace, `ant ${args.join(' ')}`, 'SAP Commerce', execution, ['$hybris-javac']);
  }
}

/** A terminal that asks before it runs the command, then shows its output. */
function confirmedRun(command: string, args: string[], cwd: string, env: Record<string, string>, label: string): vscode.Pseudoterminal {
  const write = new vscode.EventEmitter<string>();
  const close = new vscode.EventEmitter<number>();
  let child: ReturnType<typeof spawn> | undefined;
  return {
    onDidWrite: write.event,
    onDidClose: close.event,
    open: async () => {
      const answer = await vscode.window.showWarningMessage(`Run ${label}? It drops the database and creates it again.`, { modal: true }, 'Run');
      if (answer !== 'Run') {
        write.fire('Not run.\r\n');
        close.fire(1);
        return;
      }
      write.fire(`> cd ${cwd}\r\n> ${label}\r\n\r\n`);
      child = spawn(command, args, { cwd, env });
      const forward = (data: Buffer) => write.fire(data.toString().replace(/\r?\n/g, '\r\n'));
      child.stdout?.on('data', forward);
      child.stderr?.on('data', forward);
      child.on('close', (code) => close.fire(code ?? 1));
      child.on('error', (error) => {
        write.fire(`${String(error)}\r\n`);
        close.fire(1);
      });
    },
    close: () => child?.kill(),
  };
}
