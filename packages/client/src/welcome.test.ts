import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { releaseHeadline } = await import('./welcome');

describe('the changelog', () => {
  const changelog = readFileSync(path.resolve(import.meta.dirname, '../CHANGELOG.md'), 'utf8');
  const version = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')).version as string;

  it("has an entry for the extension's version, whose first line is the update note's headline", () => {
    expect(releaseHeadline(changelog, version)).toBeTruthy();
    expect(releaseHeadline('## 2.0.0\n\n- File icons for items.xml and beans.xml. The XML files get\n  their own languages.\n- next\n', '2.0.0')).toBe('File icons for items.xml and beans.xml');
    expect(releaseHeadline('## 1.2.0\n\n- **Bold** first\n- second\n\n## 1.1.0\n\n- old\n', '1.2.0')).toBe('Bold first');
    expect(releaseHeadline(changelog, '9.9.9')).toBeUndefined();
  });
});
