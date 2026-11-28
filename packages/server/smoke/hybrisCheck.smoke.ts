// The command line against the server on HYBRIS_SMOKE_PROJECT (or the shop fixture): the server
// started over the protocol with the project's .vscode/settings.json and the scope
// customExtensions, every problem it publishes collected, then the own Java files opened in
// batches for theirs; and the command line's JSON report (in this process) on the same folder.
// Prints the counts by kind and severity and every difference. HYBRIS_OPT_CONFIG_DIR goes to
// both. Nothing is written into the project: no cache, no report.
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { runCheck } from '../src/cli/hybrisCheck';
import { findProjectLayouts, loadProjects, ownJavaFiles } from '../src/cli/projectRun';
import { relativePath, type ReportedProblem } from '../src/cli/reports';
import { readSettings, settingAt } from '../src/cli/settingsFile';
import { startServer } from '../src/serverHarness';

const folder = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const BATCH = 200;
const SEVERITY = { [DiagnosticSeverity.Error]: 'error', [DiagnosticSeverity.Warning]: 'warning', [DiagnosticSeverity.Information]: 'info', [DiagnosticSeverity.Hint]: 'hint' } as const;

type Compared = Omit<ReportedProblem, 'kind'>;
const key = (p: Compared) => `${p.path}:${p.range.start.line}:${p.range.start.column}-${p.range.end.line}:${p.range.end.column} ${p.severity} ${p.code} ${p.message}`;

function toCompared(file: string, d: Diagnostic): Compared {
  return {
    path: relativePath(folder, file),
    range: { start: { line: d.range.start.line + 1, column: d.range.start.character + 1 }, end: { line: d.range.end.line + 1, column: d.range.end.character + 1 } },
    severity: SEVERITY[d.severity ?? DiagnosticSeverity.Error],
    code: String(d.code),
    message: typeof d.message === 'string' ? d.message : d.message.value,
  };
}

/** The lines of one list that the other lacks, each with how many more times. */
function difference(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const k of b) left.set(k, (left.get(k) ?? 0) + 1);
  const out: string[] = [];
  for (const k of a) {
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else out.push(k);
  }
  return out;
}

describe(`hybris-check against the server on ${folder}`, () => {
  it('reports what the server publishes', { timeout: 600_000 }, async () => {
    const optionalConfigDir = process.env.HYBRIS_OPT_CONFIG_DIR;
    const { settings } = readSettings(folder);
    const checks = { ...((settingAt(settings, 'hybris.checks') as object | undefined) ?? {}), scope: 'customExtensions' };
    const layouts = findProjectLayouts(folder);

    // The command line first, in this process: its timing isn't shared with the server's.
    let out = '';
    let started = performance.now();
    const code = await runCheck([folder, '--format', 'json', '--min-severity', 'hint', '--quiet', '--scope', 'customExtensions'], 'smoke', {
      stdout: (t) => (out += t),
      stderr: (t) => console.error(t),
      cwd: folder,
      env: optionalConfigDir ? { HYBRIS_OPT_CONFIG_DIR: optionalConfigDir } : {},
    });
    const cliMs = Math.round(performance.now() - started);
    expect(code).toBeLessThan(2);
    const cli = (JSON.parse(out) as { problems: ReportedProblem[] }).problems;

    started = performance.now();
    const server = await startServer({
      initializationOptions: { layouts, workspaceFolders: [folder], checks, ...(optionalConfigDir ? { testEnvironment: { HYBRIS_OPT_CONFIG_DIR: optionalConfigDir } } : {}) },
    });
    try {
      await server.settled();
      const serverMs = Math.round(performance.now() - started);
      const latest = () => {
        const map = new Map<string, Diagnostic[]>();
        for (const { uri, diagnostics } of server.sent) map.set(uri, diagnostics);
        return map;
      };
      const before = latest();
      const fromServer = [...before].flatMap(([uri, list]) => list.map((d) => key(toCompared(URI.parse(uri).scheme === 'file' ? URI.parse(uri).fsPath : URI.parse(uri).path, d))));

      // The own Java files, open in batches, as a developer would see them.
      const { loaded } = await loadProjects(layouts, { version: 'smoke', ...(optionalConfigDir ? { optionalConfigDir } : {}) });
      const javaFiles = loaded.flatMap(({ project }) => ownJavaFiles(project));
      started = performance.now();
      const fromJava: string[] = [];
      for (let i = 0; i < javaFiles.length; i += BATCH) {
        const documents = [];
        for (const file of javaFiles.slice(i, i + BATCH)) documents.push(await server.open(file, { languageId: 'java' }));
        await server.settled();
        const map = latest();
        // What opening the file added: its project problems (properties read in Java) were there before.
        for (const document of documents) {
          const keys = (list: Diagnostic[] | undefined) => (list ?? []).map((d) => key(toCompared(document.file, d)));
          fromJava.push(...difference(keys(map.get(document.uri)), keys(before.get(document.uri))));
        }
        for (const document of documents) await document.close();
        await server.settled();
      }
      const javaMs = Math.round(performance.now() - started);

      const isJavaQuery = (p: ReportedProblem) => p.kind === 'flexibleSearch' && p.path.endsWith('.java');
      const cliKeys = cli.filter((p) => !isJavaQuery(p)).map(key);
      const cliJava = cli.filter(isJavaQuery).map(key);
      const byKind = new Map<string, number>();
      for (const p of cli) byKind.set(`${p.kind} ${p.severity}`, (byKind.get(`${p.kind} ${p.severity}`) ?? 0) + 1);
      const byCode = new Map<string, number>();
      for (const p of cli) byCode.set(`${p.kind}.${p.code} ${p.severity}`, (byCode.get(`${p.kind}.${p.code} ${p.severity}`) ?? 0) + 1);
      const lines = [
        '',
        `hybris-check on ${folder}: ${cli.length} problems (in-process ${cliMs} ms); the server published ${fromServer.length} (settled in ${serverMs} ms)`,
        `  by kind: ${[...byKind].sort().map(([k, n]) => `${k} ${n}`).join(', ')}`,
        `  by check: ${[...byCode].sort().map(([k, n]) => `${k} ${n}`).join(', ')}`,
        `  without Java: command line ${cliKeys.length}, server ${fromServer.length}`,
        `  only the command line has: ${difference(cliKeys, fromServer).length}`,
        ...difference(cliKeys, fromServer).slice(0, 20).map((l) => `    ${l}`),
        `  only the server has: ${difference(fromServer, cliKeys).length}`,
        ...difference(fromServer, cliKeys).slice(0, 20).map((l) => `    ${l}`),
        `  own Java files: ${javaFiles.length}, opened in ${javaMs} ms; problems of their queries: command line ${cliJava.length}, server ${fromJava.length}`,
        `  Java, only the command line has: ${difference(cliJava, fromJava).length}`,
        ...difference(cliJava, fromJava).slice(0, 20).map((l) => `    ${l}`),
        `  Java, only the server has: ${difference(fromJava, cliJava).length}`,
        ...difference(fromJava, cliJava).slice(0, 20).map((l) => `    ${l}`),
        '',
      ];
      console.log(lines.join('\n'));
    } finally {
      await server.stop();
    }
  });
});
