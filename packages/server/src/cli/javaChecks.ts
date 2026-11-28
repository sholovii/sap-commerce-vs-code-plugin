// The check of the queries in the strings of own Java files, from plain data: what the type index
// is made of, the platform's presence, the languages and the files. So the command line can run it
// in a worker thread while the main thread reads the jars (the bundle's main.ts), and in this
// thread otherwise, with the same code and the same result.
import { readText, TypeIndex, type FxsValidationContext, type ItemsFile } from '@vscode-hybris/core';
import type { Diagnostic } from 'vscode-languageserver';
import { projectLanguages } from '../features/flexibleSearch';
import { javaQueriesIn, javaQueryDiagnosticsIn } from '../features/javaQueries';
import type { ProjectState } from '../workspace';

/** What the check needs, without the project: structured-clonable, for a worker thread. */
export interface JavaCheckInput {
  /** The project's type index is made of these (TypeIndex.files), in this order. */
  itemsFiles: readonly ItemsFile[];
  platformInstalled: boolean;
  /** From lang.packs; undefined skips the language check. */
  languages?: string[];
  /** The files to check, in the order their problems are reported. */
  files: string[];
}

/** The problems of one file, before the check settings are applied. */
export interface JavaFileProblems {
  file: string;
  diagnostics: Diagnostic[];
}

/** The input for the project's Java files, as fxsContext gives the query check its context. */
export function javaCheckInput(project: ProjectState, files: string[]): JavaCheckInput {
  const languages = projectLanguages(project);
  return { itemsFiles: project.types.files, platformInstalled: Boolean(project.layout.platformDir), ...(languages ? { languages: [...languages] } : {}), files };
}

/**
 * The problems of the queries in each file, files that can't be read left out. In this thread
 * the project's own type index is given; a worker makes one of the same items.xml files.
 */
export function javaQueryProblems(input: JavaCheckInput, types: TypeIndex = new TypeIndex(input.itemsFiles)): JavaFileProblems[] {
  const context: FxsValidationContext = { types, platformInstalled: input.platformInstalled, ...(input.languages ? { languages: new Set(input.languages) } : {}) };
  const found: JavaFileProblems[] = [];
  for (const file of input.files) {
    let text: string;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    found.push({ file, diagnostics: javaQueryDiagnosticsIn(context, javaQueriesIn(text).of(types), text) });
  }
  return found;
}
