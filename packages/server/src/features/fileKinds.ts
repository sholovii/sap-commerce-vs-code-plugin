// The table of file kinds. A new kind of file is one more entry here (in the place that decides
// between it and the others), with its features in its own module.
import type { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import type { ProjectState } from '../workspace';
import { backofficeFile } from './backoffice';
import { widgetsFile } from './backofficeWidgets';
import { beansFile } from './beansXml';
import { extensionInfoFile, localExtensionsFile } from './extensionConfig';
import type { FileKind } from './fileKind';
import { flexibleSearchFile, polyglotFile } from './flexibleSearch';
import { groovyFile } from './groovy';
import { impexFile } from './impex';
import { itemsFile } from './itemsXml';
import { javaFile } from './java';
import { localizationFile } from './localization';
import { processFile } from './processXml';
import { propertiesFile } from './properties';
import { springFile } from './springXml';

/** In the order they're tried: the first kind a document matches is its kind. */
export const FILE_KINDS: readonly FileKind[] = [
  impexFile,
  polyglotFile,
  flexibleSearchFile,
  itemsFile,
  backofficeFile,
  // Widgets files by their root element: a module's, the Backoffice's own and the files they import.
  widgetsFile,
  beansFile,
  localizationFile,
  propertiesFile,
  springFile,
  javaFile,
  groovyFile,
  // Business process files have no fixed name: the root element tells.
  processFile,
  localExtensionsFile,
  extensionInfoFile,
];

/** An ImpEx or query document, by its language or extension. */
export function scriptKindOf(document: TextDocument): FileKind | undefined {
  return FILE_KINDS.find((kind) => kind.script?.(document));
}

/** What a file of a project is, when it isn't an ImpEx or query file. */
export function kindInProject(project: ProjectState, file: string, text: string): FileKind | undefined {
  return FILE_KINDS.find((kind) => kind.inProject?.(project, file, text));
}

/** What a document is without a project, for its outline. */
export function kindWithoutProject(document: TextDocument): FileKind | undefined {
  const path = URI.parse(document.uri).path;
  const text = document.getText();
  return scriptKindOf(document) ?? FILE_KINDS.find((kind) => kind.withoutProject?.(path, text));
}

/** The kind a file of a project takes its links from. */
export function linksOf(project: ProjectState, file: string): FileKind['links'] {
  return FILE_KINDS.find((kind) => kind.links?.of(project, file))?.links;
}

/** Open documents whose problems are published while they're open. */
export function isValidated(document: TextDocument): boolean {
  return FILE_KINDS.some((kind) => kind.problems?.whileOpen(document));
}

/** How a closed file of the project-wide checks is checked, if it's one. */
export function savedProblemsOf(file: string, text: string): FileKind['problems'] {
  return FILE_KINDS.find((kind) => kind.problems?.saved?.of(file, text))?.problems;
}
