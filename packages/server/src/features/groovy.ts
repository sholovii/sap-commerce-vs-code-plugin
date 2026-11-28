// Groovy scripts and tests: the queries in their strings, with the features of queries in Java
// strings (problems, definition, references, hover, completion, the type for the Type Hierarchy).
// Nothing else in a Groovy file is ours.
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { FileKind, Here } from './fileKind';
import { flexibleSearchFixes } from './flexibleSearch';
import { groovyQueriesIn, javaQueryCompletions, javaQueryDefinition, javaQueryDiagnostics, javaQueryHover, javaQueryPrepareRename, javaQueryReferences, javaQueryRename, javaQueryType, type JavaQueryHere } from './javaQueries';

const isGroovy = (file: string) => file.toLowerCase().endsWith('.groovy');

function queriesHere(here: Here, partial = false): JavaQueryHere {
  return { project: here.project, uri: here.uri, text: here.text, offset: here.offset, queries: here.parsed(groovyQueriesIn).of(here.project.types, partial) };
}

export const groovyFile: FileKind = {
  name: 'groovy',
  inProject: (_project, file) => isGroovy(file),
  definition: (here) => javaQueryDefinition(queriesHere(here)) ?? null,
  references: (here, includeDeclaration) => javaQueryReferences(queriesHere(here), includeDeclaration) ?? null,
  hover: (here) => javaQueryHover(queriesHere(here)) ?? null,
  // In a string that holds a query, or is starting to.
  completion: (here) => javaQueryCompletions(queriesHere(here, true), { start: here.position, end: here.position }) ?? null,
  typeAt: (here) => javaQueryType(queriesHere(here)),
  // F2 on a table alias in a query string; elsewhere nothing of ours.
  prepareRename: { inProject: (here) => javaQueryPrepareRename(queriesHere(here)) },
  rename: { inProject: (here, newName) => javaQueryRename(queriesHere(here), newName) },
  problems: {
    checks: 'flexibleSearch',
    whileOpen: (document: TextDocument) => document.languageId === 'groovy' || isGroovy(document.uri),
    open: (here) => javaQueryDiagnostics(here.project, queriesHere(here).queries, here.text, 'groovy'),
    saved: { of: isGroovy, check: (project, _file, text) => javaQueryDiagnostics(project, groovyQueriesIn(text).of(project.types), text, 'groovy') },
  },
  quickFixes: flexibleSearchFixes,
};
