// The files a branch changes against its base, read with git: the base is the merge base of HEAD
// with the default branch (or the branch a setting names), and the changes are the working tree's
// against it, so uncommitted and untracked files count. Nothing here knows about items.xml: the
// review of type system changes uses it, and running the tests of changed classes can.
//
// Running git runs code the repository can name (its config), so the server calls this only once
// the client says the workspace is trusted. git is always spawned with an argument list, never
// through a shell; the configured branch is checked before it's passed, and the options below turn
// off what the repository's config could run for these read-only commands.
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '@vscode-hybris/core';

export interface GitBase {
  /** The repository's top folder. */
  root: string;
  /** The branch compared against, as found: `origin/main`, or the configured one. */
  ref: string;
  /** The commit the branch left it at. */
  mergeBase: string;
  /** HEAD now, to tell when it moved. */
  head: string;
}

export type BaseResult = { ok: true; base: GitBase } | { ok: false; reason: string };

export type FileChange = 'added' | 'modified' | 'deleted';

export interface ChangedFile {
  /** Absolute path. */
  file: string;
  change: FileChange;
}

/** Branches tried after `origin/HEAD`, in order, each locally and on origin. */
const DEFAULT_BRANCHES = ['main', 'master', 'develop'];

/** What the config could make these commands run, turned off. */
const SAFE_OPTIONS = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-c', 'diff.external=', '-c', 'core.pager=cat'];

const TIMEOUT_MS = 15_000;

export class GitError extends Error {}

/** Runs git with `args` in `cwd`; resolves its output. No shell, no prompts. */
export function git(cwd: string, args: readonly string[], options: { allowFailure?: boolean } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...SAFE_OPTIONS, ...args],
      {
        cwd,
        timeout: TIMEOUT_MS,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', LC_ALL: 'C' },
      },
      (error, stdout, stderr) => {
        if (error && !options.allowFailure) {
          const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
          reject(new GitError(missing ? 'git was not found on the PATH' : (stderr.trim() || error.message).split('\n')[0]));
          return;
        }
        resolve(error ? '' : stdout);
      },
    );
  });
}

/** Whether a configured branch name may be passed to git: a plain ref name, no option, no revision syntax. */
export function isSafeRefName(name: string): boolean {
  return /^[A-Za-z0-9._/-]+$/.test(name) && !name.startsWith('-') && !name.includes('..') && !name.endsWith('/') && !name.endsWith('.lock');
}

/**
 * The base of the branch checked out in the repository that holds `folder`: with `configured`,
 * that branch; else `origin/HEAD`, else main, master or develop (local, then on origin).
 * `source` names where `configured` came from, for the reasons.
 */
export async function resolveBase(folder: string, configured?: string, source = 'hybris.review.baseBranch'): Promise<BaseResult> {
  let root: string;
  try {
    root = path.resolve((await git(folder, ['rev-parse', '--show-toplevel'])).trim());
  } catch (error) {
    return { ok: false, reason: error instanceof GitError && error.message.includes('not found') ? error.message : `${folder} is not in a git repository` };
  }
  const commit = async (ref: string) => (await git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFailure: true })).trim();
  const head = await commit('HEAD');
  if (!head) return { ok: false, reason: 'the repository has no commit yet' };

  let ref: string | undefined;
  if (configured?.trim()) {
    const name = configured.trim();
    if (!isSafeRefName(name)) return { ok: false, reason: `the base branch "${name}" in ${source} is not a branch name` };
    for (const candidate of [name, `origin/${name}`]) {
      if (await commit(candidate)) {
        ref = candidate;
        break;
      }
    }
    if (!ref) return { ok: false, reason: `the base branch "${name}" in ${source} doesn't exist` };
  } else {
    const originHead = (await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], { allowFailure: true })).trim();
    const candidates = [...(originHead ? [originHead] : []), ...DEFAULT_BRANCHES.flatMap((b) => [b, `origin/${b}`])];
    for (const candidate of candidates) {
      if (isSafeRefName(candidate) && (await commit(candidate))) {
        ref = candidate;
        break;
      }
    }
    if (!ref) return { ok: false, reason: `no base branch found (no origin/HEAD, main, master or develop); ${source} names one` };
  }
  const mergeBase = (await git(root, ['merge-base', 'HEAD', ref], { allowFailure: true })).trim();
  if (!mergeBase) return { ok: false, reason: `HEAD and ${ref} have no commit in common` };
  return { ok: true, base: { root, ref, mergeBase, head } };
}

/** The files that differ between the merge base and the working tree, untracked ones included. */
export async function changedFiles(base: GitBase): Promise<ChangedFile[]> {
  const result = new Map<string, ChangedFile>();
  const diff = await git(base.root, ['diff', '--name-status', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', base.mergeBase, '--']);
  const parts = diff.split('\0');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i]!;
    const file = path.join(base.root, parts[i + 1]!);
    result.set(file, { file, change: status.startsWith('A') ? 'added' : status.startsWith('D') ? 'deleted' : 'modified' });
  }
  const untracked = await git(base.root, ['ls-files', '--others', '--exclude-standard', '-z']);
  for (const relative of untracked.split('\0')) {
    if (relative) {
      const file = path.join(base.root, relative);
      result.set(file, { file, change: 'added' });
    }
  }
  return [...result.values()].sort((a, b) => a.file.localeCompare(b.file));
}

/** A file's text at a commit, or undefined when the commit doesn't have it. */
export async function fileAtCommit(base: GitBase, commit: string, file: string): Promise<string | undefined> {
  const relative = path.relative(base.root, file).split(path.sep).join('/');
  if (relative.startsWith('..') || !/^[0-9a-f]{7,64}$/.test(commit)) return undefined;
  try {
    return await git(base.root, ['show', '--no-textconv', `${commit}:${relative}`]);
  } catch {
    return undefined;
  }
}

/**
 * Maps git's paths to the project's: git gives real paths (macOS: /private/var for /var), the
 * project has its own. Undefined for a file outside both.
 */
export function projectPaths(hybrisDir: string, root: string): (file: string) => string | undefined {
  const realHybris = realPath(hybrisDir);
  return (file) => {
    if (isInside(realHybris, file)) return path.join(hybrisDir, path.relative(realHybris, file));
    return isInside(root, file) ? file : undefined;
  };
}

/** The real path of a file, or of its nearest folder that exists with the rest appended. */
export function realPath(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    const parent = path.dirname(file);
    return parent === file ? file : path.join(realPath(parent), path.basename(file));
  }
}
