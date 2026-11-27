// The review of type system changes against the base branch, over the protocol, in a temporary
// git repository made from a copy of the shop fixture: main has fixtures/review's shopcore-items.xml,
// the branch the fixture's own (uncommitted at first).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DidChangeConfigurationNotification, type Diagnostic } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { isSafeRefName, resolveBase } from './changedFiles';
import { GIT_CHANGED, REVIEW_CHANGED, SERVER_INFO_REQUEST, TYPE_SYSTEM_REVIEW_REQUEST, WORKSPACE_TRUSTED } from './protocol';
import { startServer, type TestServer } from './serverHarness';

const fixtures = path.resolve(import.meta.dirname, '../../../fixtures');
const ITEMS = 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml';

// The server reads the base 2 s after it starts, and settled() waits for that.
describe('review of type system changes against the base branch', { timeout: 20_000 }, () => {
  let root: string;
  let server: TestServer | undefined;
  const run = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' }).toString();
  const items = () => path.join(root, ITEMS);
  const uri = () => URI.file(items()).toString();
  const codes = (diagnostics: Diagnostic[]) => diagnostics.filter((d) => d.data?.check?.startsWith('hybris.checks.typeSystemChanges')).map((d) => d.code).sort();
  const start = async (trusted: boolean, baseBranch?: string) => {
    server = await startServer({
      initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root], review: { trusted, ...(baseBranch ? { baseBranch } : {}) } },
    });
    await server.settled();
    return server;
  };
  /** Once the review was read again after `action`. */
  const reviewed = async (action: () => unknown) => {
    const read = server!.notification(REVIEW_CHANGED.method);
    await action();
    await read;
    await server!.settled();
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-review-'));
    cpSync(path.join(fixtures, 'shop'), root, { recursive: true });
    writeFileSync(items(), readFileSync(path.join(fixtures, 'review/shopcore-items.base.xml')));
    run('init', '--quiet', '--initial-branch=main');
    run('add', '.');
    run('commit', '--quiet', '-m', 'base');
    run('checkout', '--quiet', '-b', 'feature');
    cpSync(path.join(fixtures, 'shop', 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml'), items());
  });
  afterEach(async () => {
    await server?.stop();
    server = undefined;
    rmSync(root, { recursive: true, force: true });
  });

  it('reports what the branch changes, uncommitted changes included, and follows a commit and a switch of branch', async () => {
    const s = await start(true);
    const expected = [
      'attribute-removed',
      'attribute-type-changed',
      'cardinality-changed',
      'column-type-changed',
      'deployment-changed',
      'deployment-changed',
      'enum-value-removed',
      'localized-changed',
      'made-mandatory',
      'made-unique',
      'persistence-changed',
      'probable-rename',
      'qualifier-renamed',
      'qualifier-renamed',
      'type-removed',
      'unique-index-added',
    ];
    expect(codes(await s.diagnostics(uri(), (d) => codes(d).length > 0))).toEqual(expected);
    const info = await s.client.sendRequest(SERVER_INFO_REQUEST);
    expect(info.projects[0]!.review).toMatchObject({ state: 'ready', ref: 'main', changedItemsFiles: 1 });

    // A commit on the branch: the same against the merge base.
    run('commit', '--quiet', '-am', 'branch');
    await reviewed(() => s.client.sendNotification(GIT_CHANGED));
    expect(codes(await s.diagnostics(uri()))).toEqual(expected);

    // Back on main: nothing differs.
    run('checkout', '--quiet', 'main');
    await reviewed(() => s.client.sendNotification(GIT_CHANGED));
    expect(codes(await s.diagnostics(uri(), (d) => codes(d).length === 0))).toEqual([]);
  });

  it('follows an edit of items.xml in the editor before it is saved', async () => {
    run('checkout', '--quiet', '--', '.');
    const s = await start(true);
    const document = await s.open(items(), { text: readFileSync(items(), 'utf8') });
    await reviewed(() => document.change(document.text.replace('<value code="LIFETIME"/>', '')));
    expect(codes(await s.diagnostics(uri(), (d) => codes(d).length > 0))).toEqual(['enum-value-removed']);
  });

  it('compares a moved items.xml with the file it was moved from', async () => {
    // The branch moves the extension (as a CCv2 restructuring does) and changes nothing else in it.
    run('checkout', '--quiet', '--', '.');
    run('mv', 'hybris/bin/custom/shop/shopcore', 'hybris/bin/custom/moved-shopcore');
    writeFileSync(path.join(root, 'hybris/bin/custom/moved-shopcore/resources/shopcore-items.xml'), readFileSync(path.join(fixtures, 'review/shopcore-items.base.xml')));
    const s = await start(true);
    const { markdown } = await s.client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST);
    expect(markdown).toContain('1 items.xml file differs');
    expect(markdown).toContain('No type, attribute, relation, enum value or index differs.');
  });

  it('runs no git until the workspace is trusted, and says why in the server info', async () => {
    const s = await start(false);
    expect((await s.client.sendRequest(SERVER_INFO_REQUEST)).projects[0]!.review).toEqual({ state: 'off', reason: 'the workspace is not trusted, so git is not run' });
    expect(codes(await s.diagnostics(uri(), () => true))).toEqual([]);
    const summary = await s.client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST);
    expect(summary.markdown).toContain('Not available: the workspace is not trusted');
    await reviewed(() => s.client.sendNotification(WORKSPACE_TRUSTED));
    expect(codes(await s.diagnostics(uri(), (d) => codes(d).length > 0))).toHaveLength(16);
  });

  it('takes the base branch from the setting, and says when it does not exist', async () => {
    const s = await start(true, 'release');
    expect((await s.client.sendRequest(SERVER_INFO_REQUEST)).projects[0]!.review).toEqual({ state: 'off', reason: 'the base branch "release" in hybris.review.baseBranch doesn\'t exist' });
    await reviewed(() => s.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { review: { baseBranch: 'main' } } } }));
    expect((await s.client.sendRequest(SERVER_INFO_REQUEST)).projects[0]!.review).toMatchObject({ state: 'ready', ref: 'main' });
  });

  it('gives a summary per extension, each change a link, saying whether an update is enough', async () => {
    const s = await start(true);
    const { state, markdown } = await s.client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST);
    expect(state).toBe('ready');
    expect(markdown).toContain('Compared with `main`');
    expect(markdown).toContain('**An update is not enough** for 12 changes');
    expect(markdown).toContain('## shopcore');
    expect(markdown).toMatch(new RegExp(`- Changed \\[Warranty\\.years\\]\\(${uri().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#L\\d+\\): type java\\.lang\\.String → java\\.lang\\.Integer`));
    expect(markdown).toContain('- Removed [WarrantyClaim](');
  });

  it('finds the base, and refuses branch names that could be options', async () => {
    expect(isSafeRefName('main')).toBe(true);
    expect(isSafeRefName('release/2026.1')).toBe(true);
    for (const name of ['--output=x', '-x', 'a..b', 'HEAD@{1}', 'a b', 'main^', 'x;rm']) expect(isSafeRefName(name), name).toBe(false);
    expect(await resolveBase(path.join(root, 'hybris'), '--upload-pack=touch')).toEqual({ ok: false, reason: 'the base branch "--upload-pack=touch" in hybris.review.baseBranch is not a branch name' });
    const found = await resolveBase(path.join(root, 'hybris'));
    expect(found.ok && found.base.ref).toBe('main');
    expect(await resolveBase(os.tmpdir())).toMatchObject({ ok: false });
  });
});
