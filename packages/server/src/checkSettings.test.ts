import { describe, expect, it } from 'vitest';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { CheckSettings, impexFormatOptions } from './checkSettings';

const problem = (code: string, severity: DiagnosticSeverity): Diagnostic => ({
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
  message: code,
  severity,
  code,
  source: 'SAP Commerce',
});

describe('the check settings', () => {
  it('hide, change or keep the problems of one kind, and tell each problem its setting', () => {
    const settings = new CheckSettings();
    settings.update({ hybris: { checks: { impex: { unknownType: 'off', unknownMacro: 'error', typeCase: 'default' } } } });
    const result = settings.apply('impex', [
      problem('unknown-type', DiagnosticSeverity.Error),
      problem('unknown-macro', DiagnosticSeverity.Warning),
      problem('type-case', DiagnosticSeverity.Hint),
      problem('syntax', DiagnosticSeverity.Error),
    ]);
    expect(result.map((d) => `${d.code}:${d.severity}:${(d.data as { check?: string } | undefined)?.check ?? '-'}`)).toEqual([
      'unknown-macro:1:hybris.checks.impex.unknownMacro',
      'type-case:4:hybris.checks.impex.typeCase',
      'syntax:1:-',
    ]);
    // The same code of another kind keeps its own setting.
    expect(settings.apply('flexibleSearch', [problem('unknown-type', DiagnosticSeverity.Error)])).toHaveLength(1);
    // What a check gives its quick fixes is kept.
    expect(settings.apply('springXml', [{ ...problem('unknown-bean', DiagnosticSeverity.Error), data: { context: 'web:shopocc' } }])[0]!.data).toEqual({ context: 'web:shopocc', check: 'hybris.checks.springXml.unknownBean' });
  });
});

describe('the ImpEx formatting settings', () => {
  it('become formatter options, leaving out what the formatter has no option for or the wrong type', () => {
    expect(impexFormatOptions({ alignment: 'values', maxBlankLines: 1, aroundEquals: 'space', spaceBeforeSemicolonInValues: 'yes', bogus: true })).toEqual({
      alignment: 'values',
      maxBlankLines: 1,
      aroundEquals: 'space',
    });
    expect(impexFormatOptions(undefined)).toEqual({});
  });
});
