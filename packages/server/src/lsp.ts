// Small conversions between core types and LSP types.
import { jarEntryOf, type Location as CoreLocation, type Position, type Problem, type Range, type SpringBean } from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic, type Location } from 'vscode-languageserver';
import { URI } from 'vscode-uri';

import { JAR_SCHEME } from './protocol';

/** A file's URI; a file inside a jar (`<jar>!/<entry>`) gets one the client serves from the jar. */
export const toUri = (file: string): string => {
  if (!jarEntryOf(file)) return URI.file(file).toString();
  const slashed = file.replaceAll('\\', '/');
  return URI.from({ scheme: JAR_SCHEME, path: slashed.startsWith('/') ? slashed : `/${slashed}` }).toString();
};

/** The `<jar>!/<entry>` path of a jar file's URI. */
export const jarFileOf = (uri: string): string | undefined => {
  const parsed = URI.parse(uri);
  if (parsed.scheme !== JAR_SCHEME) return undefined;
  // A Windows path comes as /C:/…
  return /^\/[A-Za-z]:\//.test(parsed.path) ? parsed.path.slice(1) : parsed.path;
};

/** File path of a `file:` URI; undefined for other schemes. */
export const toFile = (uri: string): string | undefined => {
  const parsed = URI.parse(uri);
  return parsed.scheme === 'file' ? parsed.fsPath : undefined;
};

export const toLocation = (location: CoreLocation): Location => ({ uri: toUri(location.file), range: location.range });

/** Where a bean is declared; none for a compiled class without source (the Java extension finds those). */
export const beanLocation = (bean: SpringBean): Location | undefined => (bean.compiled ? undefined : toLocation(bean.location));

/** Markdown link that opens a file at a line. */
export const fileLink = (label: string, location: CoreLocation): string =>
  `[${label}](${toUri(location.file)}#L${location.range.start.line + 1})`;

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information };

export function toDiagnostic(problem: Problem): Diagnostic {
  return {
    severity: SEVERITY[problem.severity],
    range: problem.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    message: problem.message,
    source: 'SAP Commerce',
    code: problem.code,
  };
}

/** Whether two ranges share at least one position. */
export function overlaps(a: Range, b: Range): boolean {
  return !isBefore(a.end, b.start) && !isBefore(b.end, a.start);
}

export function contains(range: Range, position: Position): boolean {
  return !isBefore(position, range.start) && !isBefore(range.end, position);
}

function isBefore(a: Position, b: Position): boolean {
  return a.line < b.line || (a.line === b.line && a.character < b.character);
}

/**
 * The class a `jdt://contents/<jar>/<package>/<Class>.java` document of Red Hat Java shows: a
 * class from a jar, such as a Model class from models.jar with the generated sources attached.
 */
export function jdtClassName(uri: string): string | undefined {
  const parsed = URI.parse(uri);
  if (parsed.scheme !== 'jdt' || parsed.authority !== 'contents') return undefined;
  const parts = parsed.path.split('/').filter(Boolean);
  const name = parts.at(-1);
  if (parts.length < 3 || !name || !/\.(java|class)$/.test(name)) return undefined;
  const simple = name.replace(/\.(java|class)$/, '');
  const packageName = parts.at(-2)!;
  return packageName === '(default package)' ? simple : `${packageName}.${simple}`;
}
