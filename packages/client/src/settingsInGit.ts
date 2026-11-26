// Where the Java setup's settings land in git: they hold paths of this machine, so they
// shouldn't be committed. For a folder opened on its own the setup writes
// .vscode/settings.json; git may ignore that file, track it, or neither.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SETTINGS = '.vscode/settings.json';

/** none: not a git repository, or git isn't installed. */
export type SettingsInGit = 'none' | 'ignored' | 'untracked' | 'tracked';

function git(folder: string, args: string[]): { ok: boolean; out: string } {
  try {
    return { ok: true, out: execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() };
  } catch {
    return { ok: false, out: '' };
  }
}

/** What git does with the folder's .vscode/settings.json. */
export function settingsInGit(folder: string): SettingsInGit {
  if (git(folder, ['rev-parse', '--is-inside-work-tree']).out !== 'true') return 'none';
  if (git(folder, ['ls-files', '--error-unmatch', SETTINGS]).ok) return 'tracked';
  return git(folder, ['check-ignore', '-q', SETTINGS]).ok ? 'ignored' : 'untracked';
}

/**
 * Keeps the folder's .vscode/settings.json out of git in this clone only: a line in
 * .git/info/exclude, which isn't committed. Returns the exclude file, or undefined.
 */
export function excludeSettings(folder: string): string | undefined {
  const excludePath = git(folder, ['rev-parse', '--git-path', 'info/exclude']);
  if (!excludePath.ok || !excludePath.out) return undefined;
  const file = path.resolve(folder, excludePath.out);
  // The pattern is relative to the repository's top, which may be above the folder.
  const prefix = git(folder, ['rev-parse', '--show-prefix']).out;
  const line = `/${prefix}${SETTINGS}`;
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
  if (existing.split(/\r?\n/).includes(line)) return file;
  mkdirSync(path.dirname(file), { recursive: true });
  const separator = existing && !existing.endsWith('\n') ? '\n' : '';
  appendFileSync(file, `${separator}# Java settings of SAP Commerce: Set Up Java Navigation (paths of this machine)\n${line}\n`);
  return file;
}
