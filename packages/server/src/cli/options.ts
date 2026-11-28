// The command line's arguments, read by hand (no dependency for it).
import { CHECKS, checkSettingKey, type CheckKind, type CheckSeverity } from '@vscode-hybris/core';

export type ReportFormat = 'text' | 'json' | 'sarif';
export type Scope = 'openFiles' | 'customExtensions';
/** What a problem must be at least to be reported, or to fail the run. */
export type SeverityFloor = CheckSeverity;

export interface CheckOptions {
  /** The folder the project is found from, as given (resolved by the caller). */
  folder: string;
  format: ReportFormat;
  output?: string;
  workspace?: string;
  /** From --scope; else the setting, else customExtensions. */
  scope?: Scope;
  /** Settings keys (`hybris.checks.impex.unknownType`) to values, from --check. */
  checks: Map<string, string>;
  /** --changed: undefined when not given; '' for the default base. */
  changed?: string;
  minSeverity: SeverityFloor;
  /** 'none': the exit code never says a problem was found. */
  failOn: SeverityFloor | 'none';
  /** Queries in the strings of own Java files (off with --no-java). */
  java: boolean;
  cacheDir?: string;
  quiet: boolean;
}

export type ParsedArguments = { kind: 'run'; options: CheckOptions } | { kind: 'help' } | { kind: 'version' } | { kind: 'listChecks' } | { kind: 'error'; message: string };

const SEVERITIES: readonly CheckSeverity[] = ['error', 'warning', 'info', 'hint'];
const CHECK_VALUES = new Map([
  ['default', 'default'],
  ['off', 'off'],
  ['error', 'error'],
  ['warning', 'warning'],
  ['info', 'information'],
  ['information', 'information'],
  ['hint', 'hint'],
]);

export const USAGE = `Usage: hybris-check [folder] [options]

Checks the SAP Commerce project in folder (default: the current folder) as the
editor does with hybris.checks.scope set to customExtensions, with the settings of
folder/.vscode/settings.json.

Options:
  --format text|json|sarif   The report's format (default: text)
  --output <file>            Write the report to a file instead of stdout
  --workspace <file>         Also read the settings block of a .code-workspace file
                             (folder/.vscode/settings.json wins over it)
  --scope customExtensions|openFiles
                             Which ImpEx, query, process and Groovy files are checked
                             (default: hybris.checks.scope, else customExtensions)
  --check <kind.code>=<severity>
                             One check's severity: error, warning, info, hint, off or
                             default; for example --check impex.unknown-type=warning.
                             Can be given more than once.
  --changed [<branch>]       Only the problems of files changed against the branch
                             (from the merge base, with uncommitted and untracked files),
                             and the type system review against it. Without a branch:
                             hybris.review.baseBranch, else origin/HEAD, main, master or
                             develop. Use --changed=<branch> or put --changed last when
                             the folder follows.
  --min-severity error|warning|info|hint
                             Leave out problems below this (default: info; hints are
                             left out, as in the Problems view)
  --fail-on error|warning|info|hint|none
                             Exit with 1 when a reported problem is at least this
                             (default: error)
  --no-java                  Skip the queries in the strings of own Java files
  --cache-dir <folder>       Keep the parsed files there between runs (default: none)
  --quiet                    No progress on stderr, only errors
  --list-checks              List every check with its default severity
  --help                     Show this text
  --version                  Show the version

Exit codes: 0 no problem at or above --fail-on, 1 at least one, 2 a usage error,
no project found, or the project couldn't be loaded.
`;

/** The arguments after `node hybris-check.js`. */
export function parseArguments(args: readonly string[]): ParsedArguments {
  const options: CheckOptions = { folder: '.', format: 'text', checks: new Map(), minSeverity: 'info', failOn: 'error', java: true, quiet: false };
  let folder: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    const inline = eq > 0 ? arg.slice(eq + 1) : undefined;
    /** The option's value: after `=`, or the next argument. */
    const value = (): string | undefined => {
      if (inline !== undefined) return inline;
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) return undefined;
      i++;
      return next;
    };
    const flag = (): ParsedArguments | undefined => (inline !== undefined ? { kind: 'error', message: `${name} takes no value` } : undefined);
    switch (name) {
      case '--help':
      case '-h':
        return flag() ?? { kind: 'help' };
      case '--version':
        return flag() ?? { kind: 'version' };
      case '--list-checks':
        return flag() ?? { kind: 'listChecks' };
      case '--format': {
        const v = value();
        if (v !== 'text' && v !== 'json' && v !== 'sarif') return { kind: 'error', message: `--format takes text, json or sarif${v === undefined ? '' : `, not "${v}"`}` };
        options.format = v;
        break;
      }
      case '--output':
      case '--workspace':
      case '--cache-dir': {
        const v = value();
        if (!v) return { kind: 'error', message: `${name} takes a path` };
        if (name === '--output') options.output = v;
        else if (name === '--workspace') options.workspace = v;
        else options.cacheDir = v;
        break;
      }
      case '--scope': {
        const v = value();
        if (v !== 'customExtensions' && v !== 'openFiles') return { kind: 'error', message: `--scope takes customExtensions or openFiles${v === undefined ? '' : `, not "${v}"`}` };
        options.scope = v;
        break;
      }
      case '--check': {
        const v = value();
        const parsed = v === undefined ? undefined : parseCheck(v);
        if (!parsed || 'error' in parsed) return { kind: 'error', message: parsed?.error ?? '--check takes <kind.code>=<severity>, for example impex.unknown-type=warning' };
        options.checks.set(parsed.key, parsed.value);
        break;
      }
      case '--changed': {
        // The next argument is the branch unless it's an option.
        const v = inline ?? (args[i + 1] !== undefined && !args[i + 1]!.startsWith('-') ? args[++i] : undefined);
        options.changed = v ?? '';
        break;
      }
      case '--min-severity':
      case '--fail-on': {
        const v = value();
        const allowed: readonly string[] = name === '--fail-on' ? [...SEVERITIES, 'none'] : SEVERITIES;
        if (!v || !allowed.includes(v)) return { kind: 'error', message: `${name} takes ${allowed.join(', ')}${v === undefined ? '' : `, not "${v}"`}` };
        if (name === '--fail-on') options.failOn = v as SeverityFloor | 'none';
        else options.minSeverity = v as SeverityFloor;
        break;
      }
      case '--no-java':
        if (flag()) return flag()!;
        options.java = false;
        break;
      case '--quiet':
        if (flag()) return flag()!;
        options.quiet = true;
        break;
      default:
        if (arg.startsWith('-') && arg !== '-') return { kind: 'error', message: `Unknown option ${name}` };
        if (folder !== undefined) return { kind: 'error', message: `One folder only: "${folder}" and "${arg}"` };
        folder = arg;
    }
  }
  if (folder !== undefined) options.folder = folder;
  return { kind: 'run', options };
}

/**
 * `impex.unknown-type=warning`, `impex.unknownType=off` or `hybris.checks.impex.unknownType=error`:
 * the setting's key and its value as the settings write it.
 */
export function parseCheck(text: string): { key: string; value: string } | { error: string } {
  const eq = text.lastIndexOf('=');
  if (eq <= 0) return { error: `--check takes <kind.code>=<severity>, not "${text}"` };
  const name = text.slice(0, eq).trim().replace(/^hybris\.checks\./, '');
  const value = CHECK_VALUES.get(text.slice(eq + 1).trim().toLowerCase());
  if (!value) return { error: `--check ${name}: the severity is one of error, warning, info, hint, off or default, not "${text.slice(eq + 1)}"` };
  const dot = name.indexOf('.');
  const kind = name.slice(0, dot) as CheckKind;
  const code = name.slice(dot + 1);
  const check = dot > 0 ? CHECKS.find((c) => c.kind === kind && (c.code === code || checkSettingKey(c.kind, c.code) === `hybris.checks.${name}`)) : undefined;
  if (!check) return { error: `--check: no check ${name} (--list-checks lists them)` };
  return { key: checkSettingKey(check.kind, check.code), value };
}
