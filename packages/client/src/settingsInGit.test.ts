import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { excludeSettings, settingsInGit } from './settingsInGit';

describe('the Java settings in git', () => {
  let root: string;
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' });
  const settings = (folder = root) => {
    mkdirSync(path.join(folder, '.vscode'), { recursive: true });
    writeFileSync(path.join(folder, '.vscode', 'settings.json'), '{}\n');
  };

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-git-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('are nothing to git outside a repository', () => {
    expect(settingsInGit(root)).toBe('none');
  });

  it('are untracked until excluded in this clone, which leaves .gitignore alone', () => {
    git('init', '-q');
    settings();
    expect(settingsInGit(root)).toBe('untracked');
    const exclude = excludeSettings(root)!;
    expect(readFileSync(exclude, 'utf8')).toContain('/.vscode/settings.json\n');
    expect(settingsInGit(root)).toBe('ignored');
    // A second time adds nothing.
    excludeSettings(root);
    expect(readFileSync(exclude, 'utf8').match(/settings\.json/g)).toHaveLength(1);
  });

  it('are excluded with the path from the top of the repository, for a folder inside it', () => {
    git('init', '-q');
    const folder = path.join(root, 'core-customize');
    mkdirSync(folder);
    settings(folder);
    excludeSettings(folder);
    expect(readFileSync(path.join(root, '.git', 'info', 'exclude'), 'utf8')).toContain('/core-customize/.vscode/settings.json\n');
    expect(settingsInGit(folder)).toBe('ignored');
  });

  it('are ignored when .gitignore says so, and tracked when committed', () => {
    git('init', '-q');
    settings();
    writeFileSync(path.join(root, '.gitignore'), '.vscode/\n');
    expect(settingsInGit(root)).toBe('ignored');
    git('add', '-f', '.vscode/settings.json');
    expect(settingsInGit(root)).toBe('tracked');
  });
});
