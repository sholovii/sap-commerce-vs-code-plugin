// The command line's report in its three formats: text as compilers print it, JSON of a
// documented shape, and SARIF 2.1.0 for code scanning.
import path from 'node:path';
import { CHECK_KINDS, CHECKS, type CheckKind, type CheckSeverity } from '@vscode-hybris/core';
import { DiagnosticSeverity } from 'vscode-languageserver';
import type { FoundProblem } from './projectRun';

/** The version of the JSON report's shape: raised when a field changes or goes. */
export const JSON_REPORT_VERSION = 1;

export const SEVERITY_ORDER: readonly CheckSeverity[] = ['error', 'warning', 'info', 'hint'];

const FROM_LSP: Record<number, CheckSeverity> = {
  [DiagnosticSeverity.Error]: 'error',
  [DiagnosticSeverity.Warning]: 'warning',
  [DiagnosticSeverity.Information]: 'info',
  [DiagnosticSeverity.Hint]: 'hint',
};

/** A problem as reported: its path relative to the folder, 1-based lines and columns. */
export interface ReportedProblem {
  /** Relative to the folder, with `/`; a file in a jar is `<jar>!/<entry>`. */
  path: string;
  /** Lines and columns from 1; columns count UTF-16 code units, as the editor does; the end is just after the last character. */
  range: { start: { line: number; column: number }; end: { line: number; column: number } };
  severity: CheckSeverity;
  kind: CheckKind;
  /** The check's code (`unknown-type`), or `syntax` and the like for what the parsers find. */
  code: string;
  message: string;
}

export interface ReportProject {
  /** The hybris folder, relative to the folder ('.' for the folder itself). */
  hybrisDir: string;
  platform: boolean;
  extensions: number;
  ownExtensions: number;
}

export interface Report {
  tool: { name: string; version: string };
  projects: ReportProject[];
  scope: 'openFiles' | 'customExtensions';
  java: boolean;
  /** With --changed: the branch, the merge base, and how many files changed. */
  changed?: { ref: string; mergeBase: string; files: number };
  minSeverity: CheckSeverity;
  problems: ReportedProblem[];
  /** For the text's summary line. */
  seconds: number;
}

export function severityOf(problem: FoundProblem): CheckSeverity {
  return FROM_LSP[problem.diagnostic.severity ?? DiagnosticSeverity.Error] ?? 'error';
}

export function atLeast(severity: CheckSeverity, floor: CheckSeverity): boolean {
  return SEVERITY_ORDER.indexOf(severity) <= SEVERITY_ORDER.indexOf(floor);
}

/** The problems as reported, relative to `folder`, sorted by path and position. */
export function toReported(found: readonly FoundProblem[], folder: string): ReportedProblem[] {
  const problems = found.map((p): ReportedProblem => {
    const { start, end } = p.diagnostic.range;
    return {
      path: relativePath(folder, p.file),
      range: { start: { line: start.line + 1, column: start.character + 1 }, end: { line: end.line + 1, column: end.character + 1 } },
      severity: severityOf(p),
      kind: p.kind,
      code: typeof p.diagnostic.code === 'string' || typeof p.diagnostic.code === 'number' ? String(p.diagnostic.code) : 'problem',
      message: typeof p.diagnostic.message === 'string' ? p.diagnostic.message : p.diagnostic.message.value,
    };
  });
  return problems.sort(compareProblems);
}

export function compareProblems(a: ReportedProblem, b: ReportedProblem): number {
  const byPath = a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  return (
    byPath ||
    a.range.start.line - b.range.start.line ||
    a.range.start.column - b.range.start.column ||
    a.range.end.line - b.range.end.line ||
    a.range.end.column - b.range.end.column ||
    SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
    (a.message < b.message ? -1 : a.message > b.message ? 1 : 0)
  );
}

/** A path relative to the folder, with `/`; one outside it stays absolute. */
export function relativePath(folder: string, file: string): string {
  const relative = path.relative(folder, file);
  const shown = relative.startsWith('..') || path.isAbsolute(relative) ? file : relative;
  return shown.split(path.sep).join('/');
}

export function counts(problems: readonly ReportedProblem[]): Record<CheckSeverity, number> & { files: number } {
  const result = { error: 0, warning: 0, info: 0, hint: 0, files: new Set(problems.map((p) => p.path)).size };
  for (const p of problems) result[p.severity]++;
  return result;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** `path:line:column: severity: message [kind.code]`, one a line, then a summary line. */
export function textReport(report: Report): string {
  const lines = report.problems.map((p) => `${p.path}:${p.range.start.line}:${p.range.start.column}: ${p.severity}: ${p.message.replace(/\s*\n\s*/g, ' ')} [${p.kind}.${p.code}]`);
  const c = counts(report.problems);
  const severities = [plural(c.error, 'error'), plural(c.warning, 'warning'), plural(c.info, 'info')];
  if (report.minSeverity === 'hint') severities.push(plural(c.hint, 'hint'));
  const extensions = report.projects.reduce((n, p) => n + p.extensions, 0);
  lines.push(`${severities.join(', ')} in ${plural(c.files, 'file')}; ${plural(extensions, 'extension')}, ${report.seconds.toFixed(1)} s`);
  return `${lines.join('\n')}\n`;
}

/** The JSON report: see the user guide for its fields. */
export function jsonReport(report: Report): string {
  const { error, warning, info, hint, files } = counts(report.problems);
  return `${JSON.stringify(
    {
      version: JSON_REPORT_VERSION,
      tool: report.tool,
      projects: report.projects,
      scope: report.scope,
      java: report.java,
      changed: report.changed ?? null,
      minSeverity: report.minSeverity,
      counts: { error, warning, info, hint, files },
      problems: report.problems,
    },
    null,
    2,
  )}\n`;
}

const SARIF_LEVEL: Record<CheckSeverity, 'error' | 'warning' | 'note'> = { error: 'error', warning: 'warning', info: 'note', hint: 'note' };

/** What the parsers find, which the table of checks doesn't list: they stay errors. */
const PARSER_CODES: Record<string, string> = { syntax: 'A syntax error the parser finds.' };

/**
 * SARIF 2.1.0: one run; the rules are the table of checks (`kind/code`, with its description and
 * default level) and any other code a result has; each result has a relative location from the
 * folder (`uriBaseId` SRCROOT) and a region with 1-based lines and columns.
 */
export function sarifReport(report: Report): string {
  const rules: { id: string; name: string; shortDescription: { text: string }; fullDescription: { text: string }; defaultConfiguration: { level: string; enabled?: boolean }; properties: { kind: string } }[] = CHECKS.map((check) => ({
    id: `${check.kind}/${check.code}`,
    name: ruleName(check.kind, check.code),
    shortDescription: { text: firstSentence(check.description) },
    fullDescription: { text: check.description },
    defaultConfiguration: { level: SARIF_LEVEL[check.severity], ...(check.offByDefault ? { enabled: false } : {}) },
    properties: { kind: CHECK_KINDS[check.kind] },
  }));
  const index = new Map(rules.map((rule, i) => [rule.id, i]));
  const results = report.problems.map((p) => {
    const id = `${p.kind}/${p.code}`;
    if (!index.has(id)) {
      const text = PARSER_CODES[p.code] ?? `${CHECK_KINDS[p.kind]}: ${p.code}.`;
      index.set(id, rules.length);
      rules.push({ id, name: ruleName(p.kind, p.code), shortDescription: { text }, fullDescription: { text }, defaultConfiguration: { level: SARIF_LEVEL[p.severity] }, properties: { kind: CHECK_KINDS[p.kind] } });
    }
    return {
      ruleId: id,
      ruleIndex: index.get(id)!,
      level: SARIF_LEVEL[p.severity],
      message: { text: p.message },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: encodeURI(p.path), uriBaseId: 'SRCROOT' },
            region: { startLine: p.range.start.line, startColumn: p.range.start.column, endLine: p.range.end.line, endColumn: p.range.end.column },
          },
        },
      ],
    };
  });
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: report.tool.name, version: report.tool.version, semanticVersion: report.tool.version, rules } },
        columnKind: 'utf16CodeUnits',
        results,
      },
    ],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}

/** `impex`, `unknown-type` → `ImpexUnknownType`. */
function ruleName(kind: string, code: string): string {
  return `${kind}-${code}`.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase()).replace(/-/g, '');
}

function firstSentence(text: string): string {
  const match = /^(.+?[.:])(\s|$)/.exec(text);
  return match ? match[1]! : text;
}
