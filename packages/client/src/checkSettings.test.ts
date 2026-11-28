// The hybris.checks.* settings in package.json come from the registry of checks in core.
// After changing the registry: UPDATE_CHECK_SETTINGS=1 npx vitest run packages/client/src/checkSettings.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CHECK_KINDS, CHECKS, checkSettingKey, type CheckKind } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';

const manifestPath = path.resolve(import.meta.dirname, '../package.json');
const SEVERITY_NAMES = { error: 'error', warning: 'warning', info: 'information', hint: 'hint' };

function checkSections() {
  return (Object.entries(CHECK_KINDS) as [CheckKind, string][]).map(([kind, label]) => ({
    title: `SAP Commerce: ${label} checks`,
    properties: Object.fromEntries(
      CHECKS.filter((c) => c.kind === kind).map((c, order) => [
        checkSettingKey(kind, c.code),
        {
          type: 'string',
          enum: ['default', 'error', 'warning', 'information', 'hint', 'off'],
          enumDescriptions: ["The check's own severity", 'Error', 'Warning', 'Information', 'Hint', 'Not reported'],
          default: 'default',
          markdownDescription: `${c.description} ${c.offByDefault ? 'Off unless set to a severity; when on, usually' : 'Usually'} ${c.severity === 'error' ? 'an' : 'a'} ${SEVERITY_NAMES[c.severity]}.`,
          order,
        },
      ]),
    ),
  }));
}

describe('the settings of the checks', () => {
  it('are in package.json, one per check, grouped by kind of file', () => {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const sections = manifest.contributes.configuration as { title: string }[];
    // The other settings come first, as written.
    const expected = [...sections.filter((s) => !s.title.endsWith(' checks')), ...checkSections()];
    if (process.env.UPDATE_CHECK_SETTINGS) {
      manifest.contributes.configuration = expected;
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
      return;
    }
    expect(sections).toEqual(expected);
  });
});
