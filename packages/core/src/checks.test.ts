import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHECKS, checkSettingKey, configuredSeverity, problemData, type CheckKind } from './checks';

/** The codes a checker's problem type allows, read from its source. */
function codesIn(file: string): string[] {
  const text = readFileSync(path.join(import.meta.dirname, file), 'utf8');
  const union = /export type \w*ProblemCode\s*=\s*((?:\s*\|?\s*'[a-z-]+')+)/.exec(text);
  return [...(union?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map((m) => m[1]!).filter((c) => c !== 'syntax');
}

describe('the checks', () => {
  it('are all in the registry, and nothing else is', () => {
    const sources: Record<CheckKind, string | string[]> = {
      configuration: 'project/problems.ts',
      itemsXml: 'typeSystem/itemsChecks.ts',
      beansXml: 'typeSystem/beansChecks.ts',
      backoffice: ['backoffice/backofficeChecks.ts', 'backoffice/widgetIndex.ts'],
      impex: 'impex/analysis.ts',
      flexibleSearch: 'flexibleSearch/analysis.ts',
      businessProcess: 'processes/processXml.ts',
      springXml: 'spring/springChecks.ts',
      properties: 'project/propertyChecks.ts',
      localization: 'typeSystem/localization.ts',
      typeSystemChanges: 'typeSystem/typeSystemChanges.ts',
    };
    for (const [kind, files] of Object.entries(sources) as [CheckKind, string | string[]][]) {
      expect(CHECKS.filter((c) => c.kind === kind).map((c) => c.code).sort(), kind).toEqual([files].flat().flatMap(codesIn).sort());
    }
  });

  it('have settings keyed by kind, and a value that keeps, changes or hides the severity', () => {
    expect(checkSettingKey('impex', 'unknown-type')).toBe('hybris.checks.impex.unknownType');
    const settings = new Map([
      ['hybris.checks.impex.unknownType', 'off'],
      ['hybris.checks.impex.unknownMacro', 'information'],
      ['hybris.checks.impex.typeCase', 'default'],
    ]);
    expect(configuredSeverity('impex', 'unknown-type', 'error', settings)).toBeUndefined();
    expect(configuredSeverity('impex', 'unknown-macro', 'warning', settings)).toBe('info');
    expect(configuredSeverity('impex', 'type-case', 'hint', settings)).toBe('hint');
    // Another kind's check of the same code isn't touched; syntax errors have no setting.
    expect(configuredSeverity('flexibleSearch', 'unknown-type', 'error', settings)).toBe('error');
    expect(configuredSeverity('impex', 'syntax', 'error', new Map([['hybris.checks.impex.syntax', 'off']]))).toBe('error');
  });

  it('leave a check that is off by default off until a severity is set', () => {
    const key = checkSettingKey('localization', 'missing-name');
    expect(configuredSeverity('localization', 'missing-name', 'info', new Map())).toBeUndefined();
    expect(configuredSeverity('localization', 'missing-name', 'info', new Map([[key, 'default']]))).toBeUndefined();
    expect(configuredSeverity('localization', 'missing-name', 'info', new Map([[key, 'information']]))).toBe('info');
    expect(configuredSeverity('localization', 'missing-name', 'info', new Map([[key, 'warning']]))).toBe('warning');
    expect(configuredSeverity('localization', 'unknown-type', 'warning', new Map())).toBe('warning');
  });
});

describe('problem data', () => {
  it('reads what comes back from the editor, leaving out what is of the wrong type', () => {
    const data = { owner: 'Warranty', enumType: 'WarrantyType', context: 'web:shopocc', replacements: ['a.B', 3], missing: '$END_USERRIGHTS', check: 'hybris.checks.impex.unknownType' };
    expect(problemData(data)).toEqual({ ...data, replacements: ['a.B'] });
    expect(problemData({ owner: 1, context: null, replacements: 'a.B', missing: '$END', other: 'x' })).toEqual({});
    expect(problemData(undefined)).toEqual({});
    expect(problemData('owner')).toEqual({});
  });
});
