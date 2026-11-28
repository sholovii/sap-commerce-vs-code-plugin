// With hybris.checks.scope set to customExtensions: the ImpEx, query, business process and Groovy
// files of the project's own extensions are checked in the background, not only while open, so
// the Problems view lists them. This module finds the files; the server checks them.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { isInside, type CheckKind } from '@vscode-hybris/core';
import type { Diagnostic } from 'vscode-languageserver';
import type { CheckSettings } from './checkSettings';
import { savedProblemsOf } from './features/fileKinds';
import type { ProjectState } from './workspace';

const QUERY_FILE = /\.(fxs|flexsearch|pgq)$/i;

function queryFiles(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) queryFiles(full, found);
    else if (entry.isFile() && QUERY_FILE.test(entry.name)) found.push(full);
  }
  return found;
}

/**
 * The files of the project's own extensions to check: ImpEx, queries, the process files the core
 * context loads, and the Groovy files anywhere in the extensions (scripts in resources, Spock tests
 * in testsrc and web/testsrc); for the queries in their strings.
 */
export function projectCheckFiles(project: ProjectState): string[] {
  const own = project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other');
  const processes = project.processes.processes(project.spring).map((p) => p.file).filter((f) => own.some((e) => isInside(e.dir, f)));
  return [...project.impex.impexFiles(), ...own.flatMap((e) => queryFiles(path.join(e.dir, 'resources'))), ...processes, ...project.groovyFiles()];
}

/** The problems of one closed file of the project-wide checks, as the settings want them, and the kind of check; undefined for a file of no such kind. */
export function savedFileProblems(project: ProjectState, file: string, text: string, checks: CheckSettings): { kind: CheckKind; diagnostics: Diagnostic[] } | undefined {
  const problems = savedProblemsOf(file, text);
  const found = problems?.saved?.check(project, file, text);
  return found && problems ? { kind: problems.checks, diagnostics: checks.apply(problems.checks, found) } : undefined;
}
