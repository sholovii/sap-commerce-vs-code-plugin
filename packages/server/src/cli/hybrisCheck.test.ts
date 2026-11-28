// The command line: its arguments, the settings files, the three formats, the exit codes and
// --changed in a temporary git repository made from a copy of the shop fixture.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHECKS } from '@vscode-hybris/core';
import { afterEach, describe, expect, it } from 'vitest';
import { runCheck, type CheckIo } from './hybrisCheck';
import { javaQueryProblems, type JavaCheckInput } from './javaChecks';
import { parseArguments, parseCheck } from './options';
import { jsonReport, sarifReport, textReport, type Report, type ReportedProblem } from './reports';
import { nestSettings, parseJsonc, readSettings, SettingsError } from './settingsFile';

const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures');
const shop = path.join(fixtures, 'shop');

const temporary: string[] = [];
function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `vscode-hybris-cli-${prefix}-`));
  temporary.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function run(args: string[], cwd = shop, env: NodeJS.ProcessEnv = {}, javaChecks?: CheckIo['javaChecks']): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await runCheck(args, '1.2.3', { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd, env, ...(javaChecks ? { javaChecks } : {}) });
  return { code, out, err };
}

describe('the arguments', () => {
  const options = (...args: string[]) => {
    const parsed = parseArguments(args);
    if (parsed.kind !== 'run') throw new Error(`not a run: ${JSON.stringify(parsed)}`);
    return parsed.options;
  };

  it('default to the current folder, text, hints left out, failing on errors, Java on', () => {
    expect(options()).toEqual({ folder: '.', format: 'text', checks: new Map(), minSeverity: 'info', failOn: 'error', java: true, quiet: false });
  });

  it('take a folder and options with a space or =', () => {
    const o = options('--format=sarif', 'some/folder', '--output', 'out.sarif', '--min-severity', 'hint', '--fail-on=none', '--no-java', '--scope', 'openFiles', '--cache-dir=/tmp/c', '--workspace', 'x.code-workspace', '--quiet');
    expect(o).toMatchObject({ folder: 'some/folder', format: 'sarif', output: 'out.sarif', minSeverity: 'hint', failOn: 'none', java: false, scope: 'openFiles', cacheDir: '/tmp/c', workspace: 'x.code-workspace', quiet: true });
  });

  it('take --changed with a branch, with =, or alone', () => {
    expect(options('--changed', 'develop').changed).toBe('develop');
    expect(options('--changed=release/1.0', 'folder')).toMatchObject({ changed: 'release/1.0', folder: 'folder' });
    expect(options('folder', '--changed')).toMatchObject({ changed: '', folder: 'folder' });
    expect(options('--changed', '--format', 'json')).toMatchObject({ changed: '', format: 'json' });
    expect(options().changed).toBeUndefined();
  });

  it('take a check by its code, its setting name or its full key', () => {
    expect(parseCheck('impex.unknown-type=warning')).toEqual({ key: 'hybris.checks.impex.unknownType', value: 'warning' });
    expect(parseCheck('impex.unknownType=OFF')).toEqual({ key: 'hybris.checks.impex.unknownType', value: 'off' });
    expect(parseCheck('hybris.checks.localization.missingName=info')).toEqual({ key: 'hybris.checks.localization.missingName', value: 'information' });
    expect(parseCheck('impex.no-such-check=error')).toEqual({ error: '--check: no check impex.no-such-check (--list-checks lists them)' });
    expect(parseCheck('impex.unknown-type=loud')).toMatchObject({ error: expect.stringContaining('the severity is one of') });
    expect(parseCheck('impex.unknown-type')).toMatchObject({ error: expect.stringContaining('<kind.code>=<severity>') });
    expect(options('--check', 'impex.unknown-type=warning', '--check=springXml.unknown-bean=off').checks).toEqual(
      new Map([
        ['hybris.checks.impex.unknownType', 'warning'],
        ['hybris.checks.springXml.unknownBean', 'off'],
      ]),
    );
  });

  it('refuse what they do not know', () => {
    expect(parseArguments(['--colour'])).toEqual({ kind: 'error', message: 'Unknown option --colour' });
    expect(parseArguments(['--format', 'xml'])).toEqual({ kind: 'error', message: '--format takes text, json or sarif, not "xml"' });
    expect(parseArguments(['--format'])).toEqual({ kind: 'error', message: '--format takes text, json or sarif' });
    expect(parseArguments(['a', 'b'])).toEqual({ kind: 'error', message: 'One folder only: "a" and "b"' });
    expect(parseArguments(['--output'])).toEqual({ kind: 'error', message: '--output takes a path' });
    expect(parseArguments(['--fail-on', 'loud'])).toMatchObject({ kind: 'error', message: expect.stringContaining('--fail-on takes error, warning, info, hint, none') });
    expect(parseArguments(['--no-java=yes'])).toEqual({ kind: 'error', message: '--no-java takes no value' });
    expect(parseArguments(['--check', 'x'])).toMatchObject({ kind: 'error' });
  });

  it('answer --help, --version and --list-checks first', () => {
    expect(parseArguments(['folder', '--help'])).toEqual({ kind: 'help' });
    expect(parseArguments(['-h'])).toEqual({ kind: 'help' });
    expect(parseArguments(['--version'])).toEqual({ kind: 'version' });
    expect(parseArguments(['--list-checks'])).toEqual({ kind: 'listChecks' });
  });
});

describe('the settings files', () => {
  it('read JSON with comments and trailing commas, and leave strings as they are', () => {
    const text = `{
  // a comment
  "a": "http://x // not a comment, /* nor this */",
  /* a block
     over two lines */
  "b": [1, 2, ],
  "c": { "d": "e\\" , }", },
}`;
    expect(parseJsonc(text)).toEqual({ a: 'http://x // not a comment, /* nor this */', b: [1, 2], c: { d: 'e" , }' } });
    expect(parseJsonc('')).toEqual({});
    expect(parseJsonc('// only a comment\n')).toEqual({});
    expect(parseJsonc('{"a": 1, // last\n}')).toEqual({ a: 1 });
  });

  it('name the line of what they cannot read', () => {
    expect(() => parseJsonc('{\n  "a": 1\n  "b": 2\n}')).toThrow(/^line 3: /);
    expect(() => parseJsonc('{\n  "a": \n')).toThrow(SettingsError);
  });

  it('nest dotted keys and objects alike, and leave language blocks out', () => {
    expect(nestSettings({ 'hybris.checks.scope': 'customExtensions', 'hybris.checks': { impex: { unknownType: 'off' } }, '[impex]': { 'editor.tabSize': 2 }, 'hybris.checks.impex.typeCase': 'error' })).toEqual({
      hybris: { checks: { scope: 'customExtensions', impex: { unknownType: 'off', typeCase: 'error' } } },
    });
  });

  it("take the folder's settings over the workspace file's, and name a file that is broken", () => {
    const dir = tempDir('settings');
    mkdirSync(path.join(dir, '.vscode'));
    writeFileSync(path.join(dir, '.vscode/settings.json'), '{ "hybris.checks.scope": "openFiles", }');
    writeFileSync(path.join(dir, 'x.code-workspace'), '{ "folders": [{ "path": "." }], "settings": { "hybris.checks.scope": "customExtensions", "hybris.review.baseBranch": "develop" } }');
    expect(readSettings(dir, path.join(dir, 'x.code-workspace')).settings).toEqual({ hybris: { checks: { scope: 'openFiles' }, review: { baseBranch: 'develop' } } });
    expect(readSettings(path.join(dir, 'nothing')).settings).toEqual({});
    expect(() => readSettings(dir, path.join(dir, 'missing.code-workspace'))).toThrow(SettingsError);
    writeFileSync(path.join(dir, '.vscode/settings.json'), '{ "hybris.checks.scope": }');
    expect(() => readSettings(dir)).toThrow(new RegExp(`^${path.join(dir, '.vscode/settings.json').replace(/[.\\]/g, '\\$&')}: line 1: `));
  });
});

const PROBLEMS: ReportedProblem[] = [
  { path: 'hybris/a.impex', range: { start: { line: 3, column: 5 }, end: { line: 3, column: 9 } }, severity: 'error', kind: 'impex', code: 'unknown-type', message: 'Unknown type "Nope"' },
  { path: 'hybris/a.impex', range: { start: { line: 4, column: 1 }, end: { line: 4, column: 2 } }, severity: 'error', kind: 'impex', code: 'syntax', message: 'Unclosed quote' },
  { path: 'hybris/b.xml', range: { start: { line: 1, column: 1 }, end: { line: 2, column: 1 } }, severity: 'info', kind: 'itemsXml', code: 'list-relation', message: 'A list' },
  { path: 'hybris/c.fxs', range: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } }, severity: 'hint', kind: 'flexibleSearch', code: 'type-case', message: 'Case' },
];
const REPORT: Report = {
  tool: { name: 'hybris-check', version: '1.2.3' },
  projects: [{ hybrisDir: 'hybris', platform: true, extensions: 3, ownExtensions: 1 }],
  scope: 'customExtensions',
  java: true,
  minSeverity: 'info',
  problems: PROBLEMS,
  seconds: 1.234,
};

describe('the formats', () => {
  it('text: path:line:column: severity: message [kind.code], then a summary', () => {
    expect(textReport(REPORT).split('\n')).toEqual([
      'hybris/a.impex:3:5: error: Unknown type "Nope" [impex.unknown-type]',
      'hybris/a.impex:4:1: error: Unclosed quote [impex.syntax]',
      'hybris/b.xml:1:1: info: A list [itemsXml.list-relation]',
      'hybris/c.fxs:1:1: hint: Case [flexibleSearch.type-case]',
      '2 errors, 0 warnings, 1 info in 3 files; 3 extensions, 1.2 s',
      '',
    ]);
    expect(textReport({ ...REPORT, problems: [], minSeverity: 'hint' })).toBe('0 errors, 0 warnings, 0 infos, 0 hints in 0 files; 3 extensions, 1.2 s\n');
  });

  it('JSON: a version, the project, the counts and the problems', () => {
    const json = JSON.parse(jsonReport({ ...REPORT, changed: { ref: 'main', mergeBase: 'abc', files: 2 } }));
    expect(Object.keys(json)).toEqual(['version', 'tool', 'projects', 'scope', 'java', 'changed', 'minSeverity', 'counts', 'problems']);
    expect(json).toMatchObject({ version: 1, tool: { name: 'hybris-check', version: '1.2.3' }, changed: { ref: 'main', mergeBase: 'abc', files: 2 }, counts: { error: 2, warning: 0, info: 1, hint: 1, files: 3 } });
    expect(json.problems[0]).toEqual(PROBLEMS[0]);
    expect(JSON.parse(jsonReport(REPORT)).changed).toBeNull();
  });

  it('SARIF 2.1.0: one run, a rule for every check and for other codes, results with relative locations', () => {
    const sarif = JSON.parse(sarifReport(REPORT));
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.$schema).toMatch(/sarif-2\.1\.0/);
    expect(sarif.runs).toHaveLength(1);
    const [run] = sarif.runs;
    const rules = run.tool.driver.rules as { id: string; name: string; shortDescription: { text: string }; fullDescription: { text: string }; defaultConfiguration: { level: string; enabled?: boolean } }[];
    expect(run.tool.driver).toMatchObject({ name: 'hybris-check', version: '1.2.3' });
    // Every check, and the parsers' syntax errors seen in the results.
    expect(rules.map((r) => r.id)).toEqual([...CHECKS.map((c) => `${c.kind}/${c.code}`), 'impex/syntax']);
    expect(new Set(rules.map((r) => r.id)).size).toBe(rules.length);
    for (const rule of rules) {
      expect(rule.name).toMatch(/^[A-Z][A-Za-z]+$/);
      expect(rule.shortDescription.text.length).toBeGreaterThan(0);
      expect(['error', 'warning', 'note']).toContain(rule.defaultConfiguration.level);
    }
    expect(rules.find((r) => r.id === 'impex/unknown-type')).toMatchObject({ name: 'ImpexUnknownType', defaultConfiguration: { level: 'error' } });
    expect(rules.find((r) => r.id === 'localization/missing-name')?.defaultConfiguration).toEqual({ level: 'note', enabled: false });
    expect(run.results).toHaveLength(4);
    for (const result of run.results) {
      expect(rules[result.ruleIndex]!.id).toBe(result.ruleId);
      expect(['error', 'warning', 'note']).toContain(result.level);
      expect(typeof result.message.text).toBe('string');
      const location = result.locations[0].physicalLocation;
      expect(location.artifactLocation.uri).not.toMatch(/^\/|^file:/);
      expect(location.artifactLocation.uriBaseId).toBe('SRCROOT');
      expect(location.region.startLine).toBeGreaterThanOrEqual(1);
      expect(location.region.startColumn).toBeGreaterThanOrEqual(1);
    }
    expect(run.results[0]).toEqual({
      ruleId: 'impex/unknown-type',
      ruleIndex: CHECKS.findIndex((c) => c.kind === 'impex' && c.code === 'unknown-type'),
      level: 'error',
      message: { text: 'Unknown type "Nope"' },
      locations: [{ physicalLocation: { artifactLocation: { uri: 'hybris/a.impex', uriBaseId: 'SRCROOT' }, region: { startLine: 3, startColumn: 5, endLine: 3, endColumn: 9 } } }],
    });
    expect(run.results.map((r: { level: string }) => r.level)).toEqual(['error', 'error', 'note', 'note']);
  });
});

describe('a run on the shop fixture', { timeout: 20_000 }, () => {
  it('prints the problems at info and above, relative to the folder, and exits with 0 without errors', async () => {
    const { code, out, err } = await run([]);
    expect(code).toBe(0);
    expect(out.split('\n').slice(0, -2)).toEqual([
      expect.stringMatching(/^hybris\/bin\/custom\/autoloaded\/shopextras\/resources\/shopextras-spring\.xml:20:12: warning: This "productReviewPopulator" replaces .* \[springXml\.missing-dependency\]$/),
    ]);
    expect(out).toMatch(/\n0 errors, 1 warning, 0 infos in 1 file; 10 extensions, \d+\.\d s\n$/);
    expect(err).toContain('10 extensions, 44 types');
  });

  it('exits with 1 for a problem at --fail-on or above, and turns a check up with --check', async () => {
    expect((await run(['--fail-on', 'warning', '--quiet'])).code).toBe(1);
    expect((await run(['--fail-on', 'hint', '--min-severity', 'warning', '--quiet'])).code).toBe(1);
    const raised = await run(['--check', 'springXml.missing-dependency=error', '--quiet']);
    expect(raised.code).toBe(1);
    expect(raised.out).toContain(': error: This "productReviewPopulator"');
    expect(raised.err).toBe('');
    const off = await run(['--check', 'springXml.missing-dependency=off', '--fail-on', 'info']);
    expect(off.code).toBe(0);
    expect(off.out).toMatch(/^0 errors, 0 warnings, 0 infos in 0 files/);
    expect((await run(['--fail-on', 'none', '--check', 'springXml.missing-dependency=error', '--quiet'])).code).toBe(0);
  });

  it('has the queries of Java files checked elsewhere when it can (the bundle: a worker thread), and here should that fail', async () => {
    const problems = (out: string) => (JSON.parse(out) as { problems: ReportedProblem[] }).problems;
    const args = ['--format', 'json', '--min-severity', 'hint', '--quiet', '--check', 'flexibleSearch.literal-value=info'];
    const here = problems((await run(args)).out);
    let given: JavaCheckInput | undefined;
    const elsewhere = await run(args, shop, {}, async (input) => javaQueryProblems((given = structuredClone(input))));
    expect(given?.files.length).toBeGreaterThan(10);
    expect(given?.files.every((f) => f.endsWith('.java'))).toBe(true);
    expect(problems(elsewhere.out)).toEqual(here);
    const failed = await run(args, shop, {}, () => Promise.reject(new Error('no threads')));
    expect(failed.err).toBe("hybris-check: the worker thread for the queries in Java files failed (no threads); they're checked in this thread\n");
    expect(problems(failed.out)).toEqual(here);
    // Without the Java check nothing is asked for.
    let asked = false;
    await run([...args, '--no-java'], shop, {}, async () => ((asked = true), []));
    expect(asked).toBe(false);
  });

  it('reads every localization file only for the check of missing names, which needs them', async () => {
    const missing = (out: string) => (JSON.parse(out) as { problems: ReportedProblem[] }).problems.filter((p) => p.code === 'missing-name');
    expect(missing((await run(['--format', 'json', '--quiet'])).out)).toEqual([]);
    const on = missing((await run(['--format', 'json', '--quiet', '--check', 'localization.missing-name=info'])).out);
    expect(on.length).toBe(7);
    expect(new Set(on.map((p) => `${p.kind} ${p.severity}`))).toEqual(new Set(['localization info']));
  });

  it('takes the settings of .vscode/settings.json, and the options over them', async () => {
    const dir = tempDir('settings-run');
    cpSync(shop, dir, { recursive: true });
    mkdirSync(path.join(dir, '.vscode'));
    writeFileSync(path.join(dir, '.vscode/settings.json'), '{ "hybris.checks.springXml.missingDependency": "error", "hybris.checks.scope": "openFiles", }');
    const fromSettings = await run(['--min-severity', 'hint', '--format', 'json', '--quiet'], dir);
    const json = JSON.parse(fromSettings.out);
    expect(fromSettings.code).toBe(1);
    expect(json).toMatchObject({ scope: 'openFiles', counts: { error: 1 } });
    // With openFiles, no ImpEx, query, process or Groovy file is checked.
    expect(json.problems.map((p: ReportedProblem) => p.kind).sort()).toEqual(['beansXml', 'beansXml', 'beansXml', 'beansXml', 'springXml']);
    const overridden = JSON.parse((await run(['--min-severity', 'hint', '--format', 'json', '--quiet', '--scope', 'customExtensions', '--check', 'springXml.missing-dependency=default'], dir)).out);
    expect(overridden).toMatchObject({ scope: 'customExtensions', counts: { error: 0, warning: 1, hint: 6 } });
  });

  it('writes the report into --output, and nothing into the project', async () => {
    const dir = tempDir('output');
    const file = path.join(dir, 'report.sarif');
    const { code, out, err } = await run(['--format', 'sarif', '--output', file]);
    expect(code).toBe(0);
    expect(out).toBe('');
    expect(err).toContain(`Report written to ${file}`);
    expect(JSON.parse(readFileSync(file, 'utf8')).runs[0].results).toHaveLength(1);
    const refused = await run(['--output', path.join(shop, 'hybris', 'report.txt')]);
    expect(refused.code).toBe(2);
    expect(refused.err).toContain('the command line writes nothing into a project');
    expect((await run(['--cache-dir', path.join(shop, 'hybris', 'cache')])).code).toBe(2);
  });

  it('keeps parsed files in --cache-dir and reports the same with them', async () => {
    const cache = tempDir('cache');
    const first = await run(['--format', 'json', '--cache-dir', cache, '--min-severity', 'hint']);
    const second = await run(['--format', 'json', '--cache-dir', cache, '--min-severity', 'hint']);
    expect(second.err).toMatch(/cache: [1-9]\d* hits, 0 misses/);
    expect(JSON.parse(second.out).problems).toEqual(JSON.parse(first.out).problems);
  });

  it('exits with 2 for a usage error, a folder without a project and a broken settings file', async () => {
    const usage = await run(['--colour']);
    expect(usage).toMatchObject({ code: 2, out: '' });
    expect(usage.err).toBe('hybris-check: Unknown option --colour\nhybris-check --help lists the options.\n');
    const empty = tempDir('empty');
    const none = await run([empty]);
    expect(none.code).toBe(2);
    expect(none.err).toContain(`no SAP Commerce installation in ${empty}`);
    mkdirSync(path.join(empty, '.vscode'));
    writeFileSync(path.join(empty, '.vscode/settings.json'), '{ broken');
    expect(await run([empty])).toMatchObject({ code: 2, err: expect.stringContaining('settings.json: line 1:') });
  });

  it('answers --help, --version and --list-checks', async () => {
    expect(await run(['--help'])).toMatchObject({ code: 0, out: expect.stringContaining('Usage: hybris-check [folder] [options]') });
    expect(await run(['--version'])).toEqual({ code: 0, out: 'hybris-check 1.2.3\n', err: '' });
    const list = await run(['--list-checks']);
    expect(list.out).toMatch(/^configuration\.invalid-file +error +hybris\.checks\.configuration\.invalidFile\n/);
    expect(list.out).toMatch(/\nlocalization\.missing-name +off +hybris\.checks\.localization\.missingName\n/);
  });

  it('finds the project below the folder, and checks one without the platform', async () => {
    const below = tempDir('below');
    cpSync(shop, path.join(below, 'repo', 'shop'), { recursive: true });
    expect(JSON.parse((await run([below, '--format', 'json', '--quiet'])).out).projects).toEqual([{ hybrisDir: 'repo/shop/hybris', platform: true, extensions: 10, ownExtensions: 5 }]);
    const customOnly = await run([path.join(fixtures, 'custom-only'), '--format', 'json', '--quiet']);
    expect(customOnly.code).toBeLessThan(2);
    expect(JSON.parse(customOnly.out).projects).toEqual([expect.objectContaining({ hybrisDir: 'core-customize/hybris', platform: false })]);
  });

  it('takes HYBRIS_OPT_CONFIG_DIR from the environment over the setting', async () => {
    const dir = tempDir('optional');
    mkdirSync(path.join(dir, '.vscode'));
    writeFileSync(path.join(dir, '.vscode/settings.json'), '{ "hybris.tests.environment": { "HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/from-setting" } }');
    cpSync(shop, dir, { recursive: true });
    expect((await run([dir], dir)).err).toContain(`HYBRIS_OPT_CONFIG_DIR): ${path.join(dir, 'from-setting')}`);
    expect((await run([dir], dir, { HYBRIS_OPT_CONFIG_DIR: '/elsewhere' })).err).toContain('HYBRIS_OPT_CONFIG_DIR): /elsewhere');
  });
});

describe('--changed', { timeout: 30_000 }, () => {
  const git = (root: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' }).toString();
  const repository = () => {
    const root = tempDir('changed');
    cpSync(shop, root, { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    git(root, 'add', '.');
    git(root, 'commit', '--quiet', '-m', 'base');
    git(root, 'checkout', '--quiet', '-b', 'feature');
    return root;
  };
  const CORE = 'hybris/bin/custom/shop/shopcore/resources';

  it('keeps the problems of the files changed against the base, committed, uncommitted or untracked, with the review against it', async () => {
    const root = repository();
    // Committed: an attribute's type changed (a review problem); uncommitted: an unknown type in
    // an ImpEx file; untracked: a new ImpEx file with one.
    const items = path.join(root, CORE, 'shopcore-items.xml');
    writeFileSync(items, readFileSync(items, 'utf8').replace('<attribute qualifier="years" type="java.lang.Integer">', '<attribute qualifier="years" type="java.lang.String">'));
    git(root, 'commit', '--quiet', '-am', 'years');
    const impex = path.join(root, CORE, 'shopcore/import/essentialdata-warranties.impex');
    writeFileSync(impex, `${readFileSync(impex, 'utf8')}\nINSERT_UPDATE NoSuchType;code[unique=true]\n;x\n`);
    writeFileSync(path.join(root, CORE, 'shopcore/import/extra.impex'), 'INSERT_UPDATE AlsoNoType;code[unique=true]\n;x\n');

    const { code, out, err } = await run(['--changed', '--format', 'json', '--min-severity', 'hint'], root);
    expect(err).toContain('Changed against main');
    expect(code).toBe(1);
    const json = JSON.parse(out);
    expect(json.changed).toMatchObject({ ref: 'main', files: 3 });
    expect(json.problems.map((p: ReportedProblem) => `${path.basename(p.path)} ${p.kind}.${p.code}`)).toEqual([
      'shopcore-items.xml typeSystemChanges.attribute-type-changed',
      'essentialdata-warranties.impex impex.unknown-type',
      'extra.impex impex.unknown-type',
    ]);
    // Without --changed: the other files' problems, and no review.
    const all = JSON.parse((await run(['--format', 'json', '--min-severity', 'hint', '--quiet'], root)).out);
    expect(all.changed).toBeNull();
    expect(all.problems.length).toBeGreaterThan(5);
    expect(all.problems.some((p: ReportedProblem) => p.kind === 'typeSystemChanges')).toBe(false);
  });

  it('takes a branch, then the setting, and exits with 2 when there is no base', async () => {
    const root = repository();
    git(root, 'branch', 'develop');
    expect(JSON.parse((await run(['--changed', 'develop', '--format', 'json', '--quiet'], root)).out).changed).toMatchObject({ ref: 'develop', files: 0 });
    const missing = await run(['--changed=nope'], root);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain('--changed: the base branch "nope" in --changed doesn\'t exist');
    mkdirSync(path.join(root, '.vscode'));
    writeFileSync(path.join(root, '.vscode/settings.json'), '{ "hybris.review.baseBranch": "develop" }');
    const fromSetting = await run(['--changed', '--format', 'json'], root);
    // The settings file itself is untracked: a changed file, without problems.
    expect(JSON.parse(fromSetting.out).changed).toMatchObject({ ref: 'develop', files: 1 });
    const outside = tempDir('not-git');
    cpSync(shop, outside, { recursive: true });
    expect(await run(['--changed'], outside)).toMatchObject({ code: 2, err: expect.stringContaining('is not in a git repository') });
  });
});
