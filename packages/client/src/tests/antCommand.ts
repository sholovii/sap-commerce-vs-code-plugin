// Builds the ant command line and environment for a test run. No VS Code imports, so it's
// unit-testable.
import path from 'node:path';
import { ANT_TARGETS, type TestKind } from '@vscode-hybris/core';

export interface AntRunRequest {
  kind: TestKind;
  /** The classes to run, with the extension each one is in. */
  classes: { extension: string; qualifiedName: string }[];
  extraArguments?: readonly string[];
  /** Run `ant build` first: ant's test targets don't compile. */
  buildFirst?: boolean;
}

/** Above this, list package patterns instead of every class (Windows limits command lines to 8191). */
const MAX_PACKAGES_LENGTH = 6000;

export function antArguments(request: AntRunRequest): string[] {
  const extensions = [...new Set(request.classes.map((c) => c.extension))];
  let packages = request.classes.map((c) => c.qualifiedName).join(',');
  if (packages.length > MAX_PACKAGES_LENGTH) packages = packagePatterns(request.classes).join(',');
  return [
    ...(request.buildFirst ? ['build'] : []),
    ANT_TARGETS[request.kind],
    `-Dtestclasses.extensions=${extensions.join(',')}`,
    `-Dtestclasses.packages=${packages}`,
    ...(request.extraArguments ?? []),
  ];
}

/** The shell command that runs ant from the platform folder, after setantenv. */
export function antCommandLine(antArgs: readonly string[], platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if (platform === 'win32') {
    const quoted = antArgs.map((a) => (/[\s&|<>^"]/.test(a) ? `"${a.replaceAll('"', '""')}"` : a)).join(' ');
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', `call setantenv.bat >nul && ant ${quoted}`] };
  }
  const quoted = antArgs.map((a) => `'${a.replaceAll("'", "'\\''")}'`).join(' ');
  return { command: '/bin/bash', args: ['-c', `. ./setantenv.sh >/dev/null && exec ant ${quoted}`] };
}

/** The environment for ant: VS Code's, plus JAVA_HOME and the configured variables. */
export function antEnvironment(
  base: NodeJS.ProcessEnv,
  javaHome: string | undefined,
  extra: Readonly<Record<string, string>>,
  workspaceFolder: string | undefined,
): NodeJS.ProcessEnv {
  const expand = (value: string) => (workspaceFolder ? value.replaceAll('${workspaceFolder}', workspaceFolder) : value);
  const env: NodeJS.ProcessEnv = { ...base };
  for (const [key, value] of Object.entries(extra)) env[key] = expand(value);
  if (javaHome) {
    const home = expand(javaHome);
    env.JAVA_HOME = home;
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
    env[pathKey] = `${path.join(home, 'bin')}${path.delimiter}${env[pathKey] ?? ''}`;
  }
  return env;
}

/** The shortest package of each extension's classes, as `package.*`. */
function packagePatterns(classes: AntRunRequest['classes']): string[] {
  const byExtension = new Map<string, string[]>();
  for (const c of classes) byExtension.set(c.extension, [...(byExtension.get(c.extension) ?? []), c.qualifiedName.slice(0, c.qualifiedName.lastIndexOf('.'))]);
  return [...byExtension.values()].map((packages) => `${commonPrefix(packages)}.*`);
}

function commonPrefix(packages: string[]): string {
  const parts = packages.map((p) => p.split('.'));
  const first = parts[0] ?? [];
  let length = 0;
  while (length < first.length && parts.every((p) => p[length] === first[length])) length++;
  return first.slice(0, Math.max(length, 1)).join('.');
}
