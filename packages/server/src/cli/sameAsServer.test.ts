// The command line reports what the server publishes: on a copy of the shop fixture with a
// settings file, the server started over the protocol with the same settings and every problem
// it publishes collected, against the command line's JSON report. The own Java files, whose
// problems the editor publishes only while they're open, are opened one by one for the second
// half.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { startServer, type TestServer } from '../serverHarness';
import { runCheck } from './hybrisCheck';
import { findProjectLayouts, loadProjects, ownJavaFiles } from './projectRun';
import { relativePath, type ReportedProblem } from './reports';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const SEVERITY = { [DiagnosticSeverity.Error]: 'error', [DiagnosticSeverity.Warning]: 'warning', [DiagnosticSeverity.Information]: 'info', [DiagnosticSeverity.Hint]: 'hint' } as const;
/** The settings both get: the scope, and two checks changed. */
const CHECKS = { scope: 'customExtensions', impex: { unknownType: 'warning' }, flexibleSearch: { literalValue: 'information' } };
const QUERIES = `package com.example.shop.core.cli;

public class CliQueries
{
	private static final String BROKEN = "SELECT {pk} FROM {NoSuchType} WHERE {code} = 'abc'";
	private static final String JOINED = "SELECT {pk} FROM {Product} WHERE {code} = '" + code() + "'";

	private static String code()
	{
		return "x";
	}
}
`;

type Compared = Omit<ReportedProblem, 'kind'>;

function line(p: Compared): string {
  return `${p.path}:${p.range.start.line}:${p.range.start.column}-${p.range.end.line}:${p.range.end.column} ${p.severity} ${p.code} ${p.message}`;
}

describe('the command line and the server', { timeout: 30_000 }, () => {
  let root: string;
  let server: TestServer | undefined;

  beforeAll(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-cli-same-'));
    cpSync(fixture, root, { recursive: true });
    const java = path.join(root, 'hybris/bin/custom/shop/shopcore/src/com/example/shop/core/cli');
    mkdirSync(java, { recursive: true });
    writeFileSync(path.join(java, 'CliQueries.java'), QUERIES);
    mkdirSync(path.join(root, '.vscode'));
    writeFileSync(
      path.join(root, '.vscode/settings.json'),
      `{
  // As a user writes them: dotted keys, a comment, a trailing comma.
  "hybris.checks.scope": "customExtensions",
  "hybris.checks.impex.unknownType": "warning",
  "hybris.checks": { "flexibleSearch": { "literalValue": "information" } },
}`,
    );
  });

  afterAll(async () => {
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  async function cliProblems(...args: string[]): Promise<ReportedProblem[]> {
    let out = '';
    const code = await runCheck([root, '--format', 'json', '--min-severity', 'hint', '--quiet', ...args], 'test', { stdout: (t) => (out += t), stderr: () => {}, cwd: root, env: {} });
    expect(code).toBeLessThan(2);
    return (JSON.parse(out) as { problems: ReportedProblem[] }).problems;
  }

  function toCompared(file: string, d: Diagnostic): Compared {
    return {
      path: relativePath(root, file),
      range: { start: { line: d.range.start.line + 1, column: d.range.start.character + 1 }, end: { line: d.range.end.line + 1, column: d.range.end.character + 1 } },
      severity: SEVERITY[d.severity ?? DiagnosticSeverity.Error],
      code: String(d.code),
      message: typeof d.message === 'string' ? d.message : d.message.value,
    };
  }

  /** What the server published last for each file. */
  function published(s: TestServer): Map<string, Diagnostic[]> {
    const latest = new Map<string, Diagnostic[]>();
    for (const { uri, diagnostics } of s.sent) latest.set(uri, diagnostics);
    return latest;
  }

  it('reports every problem the server publishes with the scope customExtensions, and nothing else (Java left out)', async () => {
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], checks: CHECKS } });
    await server.settled();
    const fromServer = [...published(server)].flatMap(([uri, list]) => list.map((d) => line(toCompared(URI.parse(uri).fsPath, d))));
    const fromCli = (await cliProblems('--no-java')).map(line);
    expect(fromServer.length).toBeGreaterThan(5);
    expect(fromCli.sort()).toEqual(fromServer.sort());
  });

  it('reports the problems of the own Java files the server publishes once each is open', async () => {
    const [project] = (await loadProjects(findProjectLayouts(root), { version: 'test' })).loaded;
    const files = ownJavaFiles(project!.project);
    expect(files.length).toBeGreaterThan(10);
    // Before they're opened, the server has nothing on them: what it has then is what opening them gave.
    expect(files.filter((file) => published(server!).get(URI.file(file).toString())?.length)).toEqual([]);
    const documents = [];
    for (const file of files) documents.push(await server!.open(file));
    await server!.settled();
    const fromServer = documents.flatMap((document) => (published(server!).get(document.uri) ?? []).map((d) => line(toCompared(document.file, d))));
    for (const document of documents) await document.close();
    await server!.settled();
    const java = (await cliProblems()).filter((p) => p.path.endsWith('.java'));
    expect(java.map((p) => p.kind)).toEqual(java.map(() => 'flexibleSearch'));
    // The broken query, the joined value (a hint) and the literal (turned on as information).
    expect(java.map((p) => `${p.severity} ${p.code}`).sort()).toEqual(['error unknown-type', 'hint joined-value', 'info literal-value']);
    expect(java.map(line).sort()).toEqual(fromServer.sort());
  });
});
