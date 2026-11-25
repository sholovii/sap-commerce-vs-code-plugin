import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { missingReadOnlyPatterns, READ_ONLY_PATTERNS, withReadOnlyPatterns } from './readOnlyPatterns';

describe('read-only patterns', () => {
  it('match the defaults in package.json', () => {
    const manifest = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'));
    const defaults = manifest.contributes.configurationDefaults['files.readonlyInclude'];
    expect(Object.keys(defaults)).toEqual([...READ_ONLY_PATTERNS]);
  });

  it('notice when a user setting replaced the defaults', () => {
    expect(missingReadOnlyPatterns(Object.fromEntries(READ_ONLY_PATTERNS.map((p) => [p, true])))).toEqual([]);
    expect(missingReadOnlyPatterns({ '**/vendor/**': true })).toEqual([...READ_ONLY_PATTERNS]);
    expect(missingReadOnlyPatterns(undefined)).toEqual([...READ_ONLY_PATTERNS]);
  });

  it('keep existing patterns when adding ours', () => {
    const merged = withReadOnlyPatterns({ '**/vendor/**': true });
    expect(merged['**/vendor/**']).toBe(true);
    expect(missingReadOnlyPatterns(merged)).toEqual([]);
  });
});
