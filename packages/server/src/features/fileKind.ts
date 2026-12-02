// What the server answers for one kind of file. Each kind has one entry, next to its features;
// the table in fileKinds.ts lists them, and a handler finds the entry once and calls its member.
// A member left out means the kind doesn't answer that request.
import type { CheckKind, ImpexColumnCommand, ImpexFormatOptions, SpringBean } from '@vscode-hybris/core';
import type {
  CodeLens,
  CompletionItem,
  Diagnostic,
  DocumentHighlight,
  DocumentLink,
  DocumentSymbol,
  FoldingRange,
  Hover,
  Location,
  Position,
  Range,
  TextEdit,
} from 'vscode-languageserver';
import type { TextDocument } from 'vscode-languageserver-textdocument';
import type { Parse } from '../documentCache';
import type { ImpexColumnAnswer, ImpexRowQuery, JavaHoverLink } from '../protocol';
import type { ProjectState } from '../workspace';
import type { QuickFixes } from './quickFixes';

/** An open document at a position (the start of the document for requests without one). */
export interface DocumentHere {
  uri: string;
  text: string;
  position: Position;
  offset: number;
  range(span: { start: number; end: number }): Range;
  /** What `parse` makes of the text, reused while it doesn't change (see DocumentCache). */
  parsed<T>(parse: Parse<T>): T;
}

/** An open document of a project. */
export interface Here extends DocumentHere {
  /** The file it stands for; '' for an unsaved ImpEx or query file. */
  file: string;
  project: ProjectState;
  kind: FileKind;
}

/**
 * A request that some kinds answer from the document alone: those don't wait for the projects to
 * load and need none. The others get the project, as every other request does.
 */
export type Answer<R, A extends unknown[] = []> = { fromDocument(here: DocumentHere, ...args: A): R } | { inProject(here: Here, ...args: A): R };

export interface FormattingSettings {
  impex: Partial<ImpexFormatOptions>;
}

export interface LensSettings {
  /** hybris.java.injectedBeanLens: the lenses on injected fields and setters. */
  injectedBeans: boolean;
}

export interface FileKind {
  /** For tests and logs. */
  readonly name: string;

  // How a document is found to be of this kind; the table's order decides between kinds.

  /**
   * Our own languages (ImpEx, queries): by the language or the extension alone, for every
   * request. They work unsaved and outside the installation, in the only project then.
   */
  script?(document: TextDocument): boolean;
  /** Any other kind: a file of a project, by its path and text. */
  inProject?(project: ProjectState, file: string, text: string): boolean;
  /** For the outline, which needs no project: by the path of the URI and the text. */
  withoutProject?(path: string, text: string): boolean;

  definition?(here: Here): Location[] | null;
  references?(here: Here, includeDeclaration: boolean): Location[] | null;
  hover?(here: Here): Hover | null;
  completion?(here: Here): CompletionItem[] | null;
  codeLenses?(here: Here, settings: LensSettings): CodeLens[] | null;
  highlights?: Answer<DocumentHighlight[] | null>;
  prepareRename?: Answer<{ range: Range; placeholder: string } | null>;
  rename?: Answer<TextEdit[] | null, [newName: string]>;
  /** The whole document, or the blocks in `range`. */
  formatting?(here: Here, range: Range | undefined, settings: FormattingSettings): TextEdit[] | null;
  symbols?(here: DocumentHere): DocumentSymbol[] | null;
  folding?(here: DocumentHere): FoldingRange[] | null;
  /** Links on the files a document names; asked of any file of a project, without waiting for the projects. */
  links?: { of(project: ProjectState, file: string): boolean; links(project: ProjectState, file: string, text: string): DocumentLink[] | null };

  /** The Spring bean at the cursor, for opening a compiled one's class. */
  compiledBean?(here: Here): SpringBean | undefined;
  /** A class at the cursor that has no source in the project, for opening it from its jar. */
  compiledClass?(here: Here): string | undefined;
  /** An ImpEx row as a FlexibleSearch query. */
  rowQuery?(here: Here): ImpexRowQuery | null;
  /** A command on the ImpEx column at the cursor; formatted blocks stay formatted with these settings. */
  column?(here: Here, command: ImpexColumnCommand, settings: FormattingSettings): ImpexColumnAnswer | null;
  /** The code of the type named at the cursor, for the Type Hierarchy view (whether the index knows it or not). */
  typeAt?(here: Here): string | undefined;
  /** Links for the Java extension's hover. */
  hoverLinks?(here: Here): JavaHoverLink[];

  /** Quick fixes for the problems of this kind's checks, by their code. */
  quickFixes?: QuickFixes;

  /** Problems published while a document is open, and by the project-wide checks for closed files. */
  problems?: {
    /** Which hybris.checks settings apply. */
    checks: CheckKind;
    /** Open documents whose problems are published while open, and cleared once closed. */
    whileOpen(document: TextDocument): boolean;
    open(here: Here): Diagnostic[];
    /** A closed file: whether it's this kind, and its problems (undefined: none to publish). */
    saved?: { of(file: string, text: string): boolean; check(project: ProjectState, file: string, text: string): Diagnostic[] | undefined };
  };
}
