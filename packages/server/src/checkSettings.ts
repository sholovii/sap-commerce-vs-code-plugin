// The hybris.checks.* settings, applied to the problems the server publishes: a check turned off
// is left out, one with another severity gets it. Each problem keeps the key of its setting (in
// `data.check`), for the quick fixes that change it. Also the hybris.impex.format.* settings.
import { checkSettingKey, configuredSeverity, DEFAULT_IMPEX_FORMAT, findCheck, type CheckKind, type CheckSeverity, type ImpexFormatOptions } from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';

const TO_CHECK: Record<number, CheckSeverity> = {
  [DiagnosticSeverity.Error]: 'error',
  [DiagnosticSeverity.Warning]: 'warning',
  [DiagnosticSeverity.Information]: 'info',
  [DiagnosticSeverity.Hint]: 'hint',
};
const TO_LSP: Record<CheckSeverity, DiagnosticSeverity> = {
  error: DiagnosticSeverity.Error,
  warning: DiagnosticSeverity.Warning,
  info: DiagnosticSeverity.Information,
  hint: DiagnosticSeverity.Hint,
};

/** What a problem carries for the quick fixes. */
export interface CheckData {
  check: string;
}

export class CheckSettings {
  private values = new Map<string, string>();

  /** Takes the settings as VS Code sends them: `{ hybris: { checks: { impex: { unknownType: 'off' } } } }`, or flat keys. */
  update(raw: unknown): void {
    const values = new Map<string, string>();
    const walk = (value: unknown, prefix: string) => {
      if (typeof value === 'string') values.set(prefix, value);
      else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, prefix ? `${prefix}.${k}` : k);
    };
    walk(raw, '');
    this.values = values;
  }

  /** A setting's value as sent, by its full key. */
  value(key: string): string | undefined {
    return this.values.get(key);
  }

  /** The problems of one kind of file as the settings want them. */
  apply(kind: CheckKind, diagnostics: Diagnostic[]): Diagnostic[] {
    const result: Diagnostic[] = [];
    for (const diagnostic of diagnostics) {
      const code = typeof diagnostic.code === 'string' ? diagnostic.code : undefined;
      if (!code || !findCheck(kind, code)) {
        result.push(diagnostic);
        continue;
      }
      const severity = configuredSeverity(kind, code, TO_CHECK[diagnostic.severity ?? DiagnosticSeverity.Error] ?? 'error', this.values);
      if (!severity) continue;
      // Kept: what the check put there for its quick fixes.
      const data: CheckData = { ...(diagnostic.data && typeof diagnostic.data === 'object' ? diagnostic.data : {}), check: checkSettingKey(kind, code) };
      result.push({ ...diagnostic, severity: TO_LSP[severity], data });
    }
    return result;
  }

  /** The same for problems grouped by file. */
  applyByFile(kind: CheckKind, byFile: Map<string, Diagnostic[]>): Map<string, Diagnostic[]> {
    return new Map([...byFile].map(([file, diagnostics]) => [file, this.apply(kind, diagnostics)]));
  }
}

/** The ImpEx formatting options from the hybris.impex.format settings; unknown or wrong values are left out. */
export function impexFormatOptions(raw: unknown): Partial<ImpexFormatOptions> {
  const options: Record<string, unknown> = {};
  if (!raw || typeof raw !== 'object') return options;
  for (const [key, value] of Object.entries(raw)) {
    const fallback = (DEFAULT_IMPEX_FORMAT as unknown as Record<string, unknown>)[key];
    if (fallback !== undefined && typeof value === typeof fallback) options[key] = value;
  }
  return options as Partial<ImpexFormatOptions>;
}
