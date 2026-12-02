// Messages shared by the extension and the language server: each custom request and
// notification with the types of its parameters and result, which both sides use, so they can't
// disagree. Bundled into both the extension and the server: at runtime this imports only
// vscode-jsonrpc's message types, which both bundles have already (no server or client library).
import type { ExtensionArea, HybrisLayout, ImpexColumnCommand, JavaClasspath, LoadReason, PackedClassFolder, Range, TestClass, TestKind, TypeKind } from '@vscode-hybris/core';
import { NotificationType0, RequestType, RequestType0 } from 'vscode-jsonrpc';
import type { Command, Position, TextDocumentPositionParams, TextEdit } from 'vscode-languageserver';

/** Same shape as an LSP Location. */
export interface Location {
  uri: string;
  range: Range;
}

export const SERVER_NAME = 'SAP Commerce Language Server';

/**
 * XML and this extension's own XML languages (for their icons): items.xml, beans.xml and
 * business processes. Red Hat XML handles them all (xmlLanguageParticipants in package.json).
 */
export const PROCESS_LANGUAGE = 'hybris-process-xml';
export const XML_LANGUAGES = ['xml', 'hybris-items-xml', 'hybris-beans-xml', PROCESS_LANGUAGE] as const;

/** Sent by the client in the `initialize` request. */
export interface InitializationOptions {
  layouts: HybrisLayout[];
  /** Folder for caches; none keeps them in memory only. */
  storageDir?: string;
  /** Workspace folders, to map documents of diff and PR views back to files. */
  workspaceFolders?: string[];
  /** The hybris.checks settings at start, as `{ impex: { unknownType: 'off' } }`; changes come as configuration changes. */
  checks?: unknown;
  /** The hybris.impex.format settings at start. */
  impexFormat?: unknown;
  /** The hybris.java.injectedBeanLens setting at start; changes come as configuration changes. */
  injectedBeanLens?: boolean;
  /** The hybris.tests.environment setting at start, for HYBRIS_OPT_CONFIG_DIR; changes come as configuration changes. */
  testEnvironment?: unknown;
  /** For the review against the base branch: whether git may run (the workspace is trusted), and hybris.review.baseBranch. */
  review?: { trusted: boolean; baseBranch?: string };
}

/** The scheme of files inside jars (`hybris-jar:/path/x.jar!/META-INF/a-spring.xml`), which the client serves read-only. */
export const JAR_SCHEME = 'hybris-jar';

/** Custom request: every type and DTO bean, for the "Find type" picker. */
export const TYPES_METHOD = 'hybris/types';
export const TYPES_REQUEST = new RequestType0<TypeListEntry[], void>(TYPES_METHOD);

/** Custom request: links for the Java extension's hover at a position. */
export const JAVA_HOVER_LINKS_METHOD = 'hybris/javaHoverLinks';
export const JAVA_HOVER_LINKS_REQUEST = new RequestType<TextDocumentPositionParams, JavaHoverLink[], void>(JAVA_HOVER_LINKS_METHOD);

/** A link of the Java hover, with what it opens: the declaration in items.xml or beans.xml, or the Spring beans of a class. */
export interface JavaHoverLink extends Command {
  opens: 'itemsXml' | 'beansXml' | 'springBeans';
}

/** The link "Go to items.xml or beans.xml declaration" follows. */
export function declarationLink(links: readonly JavaHoverLink[]): JavaHoverLink | undefined {
  return links.find((link) => link.opens === 'itemsXml' || link.opens === 'beansXml');
}

export interface TypeListEntry {
  code: string;
  kind: TypeKind | 'bean';
  extension: string;
  extends?: string;
  location: Location;
}

/** Custom request: extensions of every installation, for the tree view. */
export const EXTENSIONS_METHOD = 'hybris/extensions';
export const EXTENSIONS_REQUEST = new RequestType0<ExtensionListEntry[], void>(EXTENSIONS_METHOD);

export interface ExtensionListEntry {
  hybrisDir: string;
  name: string;
  dir: string;
  area: ExtensionArea;
  reason: LoadReason;
  requiredBy?: string;
  requires: string[];
  webRoot?: string;
  /** Key files that exist, in a fixed order. */
  files: { label: string; file: string }[];
}

/** Custom request: the project's own tests, per installation. */
export const TESTS_METHOD = 'hybris/tests';
export const TESTS_REQUEST = new RequestType0<TestListEntry[], void>(TESTS_METHOD);

export interface TestListEntry {
  hybrisDir: string;
  /** Where ant runs; undefined when the platform isn't installed (tests can't run). */
  platformDir?: string;
  /** Folder of the JUnit reports ant writes. */
  junitDir: string;
  /**
   * `standalone.javaoptions` as the platform reads it (expanded): the test targets start the test
   * JVM with these, so a debug run passes them again with a debug agent added.
   */
  javaOptions?: string;
  tests: TestClass[];
}

/**
 * Custom request: the tests of the files changed against the base branch (as the review reads it),
 * per project. Reads git now. `baseBranch` is hybris.review.baseBranch as the client reads it at
 * the time (the server's copy may lag a change of the setting).
 */
export const CHANGED_TESTS_REQUEST = new RequestType<{ baseBranch?: string }, ChangedTestsEntry[], void>('hybris/changedTests');

export type ChangedTestsEntry =
  | { hybrisDir: string; state: 'off'; reason: string }
  | {
      hybrisDir: string;
      state: 'ready';
      /** The branch compared against, and the commit the branch left it at. */
      ref: string;
      mergeBase: string;
      changedFiles: number;
      changedJavaFiles: number;
      /** How long git took. */
      gitMs: number;
      tests: { qualifiedName: string; kind: TestKind; extension: string; reason: 'test changed' | 'class changed'; because: string }[];
    };

/** Custom request: the tests of a class, or the class of a test, by name in its extension. */
export const TEST_OR_CLASS_REQUEST = new RequestType<{ textDocument: { uri: string } }, TestOrClassAnswer, void>('hybris/testOrClass');

export interface TestOrClassAnswer {
  /** What was looked for; undefined when the file isn't in a source folder. */
  target?: 'test' | 'class';
  found: { file: string; qualifiedName: string }[];
  /** Why nothing was found. */
  reason?: string;
}

/**
 * Custom request: the item type named at a position, for Show Item Type Hierarchy in Java, where
 * the Type Hierarchy view's provider isn't registered. `location` is where its item in the view
 * goes to (its declaration in items.xml): the view is opened there.
 */
export const ITEM_TYPE_AT_REQUEST = new RequestType<TextDocumentPositionParams, ItemTypeAtAnswer | null, void>('hybris/itemTypeAt');

export interface ItemTypeAtAnswer {
  code: string;
  location: { uri: string; range: Range };
}

/** Notification from the server: extensions or types changed; views should refresh. */
export const PROJECTS_CHANGED_NOTIFICATION = 'hybris/projectsChanged';
export const PROJECTS_CHANGED = new NotificationType0(PROJECTS_CHANGED_NOTIFICATION);

/** What the server found for one installation. */
export interface ProjectSummary {
  hybrisDir: string;
  platformInstalled: boolean;
  /** Loaded extensions. */
  extensionCount: number;
  byArea: Record<ExtensionArea, number>;
  /** Extensions found on disk, loaded or not. */
  availableCount: number;
  problemCount: number;
  durationMs: number;
  /** The review of type system changes against the base branch. */
  review?: ReviewStatus;
}

/** Where the review against the base branch stands: off (and why), being read, or read. */
export type ReviewStatus =
  | { state: 'off'; reason: string }
  | { state: 'reading' }
  | {
      state: 'ready';
      /** The repository's top folder. */
      root: string;
      /** The base branch, as found or configured. */
      ref: string;
      mergeBase: string;
      head: string;
      /** Files that differ from the merge base, untracked ones included. */
      changedFiles: number;
      changedItemsFiles: number;
    };

/** Custom request: returns what the server knows about itself and the workspace. */
export const SERVER_INFO_METHOD = 'hybris/serverInfo';
export const SERVER_INFO_REQUEST = new RequestType0<ServerInfo, void>(SERVER_INFO_METHOD);

export interface ServerInfo {
  name: string;
  version: string;
  layouts: HybrisLayout[];
  projects: ProjectSummary[];
}

/** Custom request: the FlexibleSearch query for the ImpEx data row at a position. */
export const IMPEX_ROW_QUERY_METHOD = 'hybris/impexRowQuery';
export const IMPEX_ROW_QUERY_REQUEST = new RequestType<TextDocumentPositionParams, ImpexRowQuery | null, void>(IMPEX_ROW_QUERY_METHOD);

/**
 * Custom request: a column command on the ImpEx block at a position: the edits and where the
 * cursor goes after them, or why it isn't done. Null when the document isn't an ImpEx file.
 */
export const IMPEX_COLUMN_METHOD = 'hybris/impexColumn';
export const IMPEX_COLUMN_REQUEST = new RequestType<ImpexColumnParams, ImpexColumnAnswer | null, void>(IMPEX_COLUMN_METHOD);

export interface ImpexColumnParams extends TextDocumentPositionParams {
  command: ImpexColumnCommand;
}

export type ImpexColumnAnswer = { edits: TextEdit[]; cursor: Position } | { refused: string };

/**
 * For a bean name at a position whose bean is a compiled class without source (a component in
 * a jar), or a class name with no source in the project (an ImpEx translator): that class's
 * name, so the client can ask the Java extension for it.
 */
export const COMPILED_BEAN_CLASS_METHOD = 'hybris/compiledBeanClass';
export const COMPILED_BEAN_CLASS_REQUEST = new RequestType<TextDocumentPositionParams, string | null, void>(COMPILED_BEAN_CLASS_METHOD);

export interface ImpexRowQuery {
  query: string;
  /** Type searched. */
  type: string;
  /** 1-based line of the row. */
  line: number;
}

// --- Set Up Java Navigation and Download Library Sources ---------------------------------------
// The server has the project model, so it works out the classpath and packs SAP's class folders,
// a folder at a time so it keeps answering. The client asks the user, writes the settings, keeps
// the status bar and downloads sources. Each request names an installation by its hybris folder
// and answers null when the server has no such installation.

/** Which installation: its hybris folder, as in the layouts. */
export interface InstallationParams {
  hybrisDir: string;
}

export interface JavaClasspathAnswer {
  classpath: JavaClasspath;
  /** classpathFingerprint of it: what the setup stores, to tell when it's out of date. */
  fingerprint: string;
  /** The jars that bundle other libraries' classes (classpathBundles.ts), which the setup lists as copies. */
  bundles: string[];
}

/** Custom request: the installation's Java classpath, from the project the server has loaded. */
export const JAVA_CLASSPATH_REQUEST = new RequestType<InstallationParams, JavaClasspathAnswer | null, void>('hybris/javaClasspath');

export interface JavaClasspathCurrentParams extends InstallationParams {
  /** Where the setup packed the class folders into jars (the client's storage). */
  jarDir: string;
  /** The bundles' copies the setup listed: [original, copy] pairs. */
  copies: [string, string][];
}

export interface JavaClasspathCurrentAnswer {
  fingerprint: string;
  /** Whether every packed jar is as new as its class folder, and every copy as new as its bundle. */
  jarsCurrent: boolean;
}

/** Custom request: for the status bar, the classpath's fingerprint now and whether the packed jars are current. */
export const JAVA_CLASSPATH_CURRENT_REQUEST = new RequestType<JavaClasspathCurrentParams, JavaClasspathCurrentAnswer | null, void>('hybris/javaClasspathCurrent');

export interface JavaPackParams extends InstallationParams {
  jarDir: string;
  /** For LSP's work done progress: the server reports "n of m" through it. */
  workDoneToken?: string | number;
}

export interface JavaPackAnswer {
  /** The classpath that was packed, which the settings are written from. */
  classpath: JavaClasspath;
  fingerprint: string;
  packed: PackedClassFolder[];
  /** How many jars were written: the others were current. */
  written: number;
  /** Bundle → its copy without the classes other jars have; a bundle that couldn't be copied stays as it is. */
  replaced: Record<string, string>;
}

/**
 * Custom request: packs the class folders whose jar is missing or older than its classes into
 * `jarDir`, and copies the bundles there without the classes other jars have. Fails (an error
 * answer) when a class folder can't be packed; a jar being written replaces the old one only
 * once complete.
 */
export const JAVA_PACK_REQUEST = new RequestType<JavaPackParams, JavaPackAnswer | null, void>('hybris/javaPack');

// --- Review of type system changes against the base branch ------------------------------------

/** Notification from the client: the workspace is trusted now, so git may run. */
export const WORKSPACE_TRUSTED = new NotificationType0('hybris/workspaceTrusted');

/** Notification from the client: git's state may have changed (a commit, a switch of branch, a fetch). */
export const GIT_CHANGED = new NotificationType0('hybris/gitChanged');

/** Notification from the server: the review against the base branch was read again. */
export const REVIEW_CHANGED = new NotificationType0('hybris/reviewChanged');

export interface TypeSystemReviewAnswer {
  /** `ready` when every project's review is read (or off); `reading` while one is still being read. */
  state: 'ready' | 'reading';
  /** The summary, as Markdown with a link on each change. */
  markdown: string;
}

/** Custom request: the summary of the type system changes against the base branch. Answers at once, from what was read last. */
export const TYPE_SYSTEM_REVIEW_REQUEST = new RequestType0<TypeSystemReviewAnswer, void>('hybris/typeSystemReview');

/** A box of the process flow picture: the node's id (or what a click goes to), where it's written in the file. */
export interface ProcessFlowNode {
  id: string;
  range: Range;
}

export type ProcessFlowAnswer =
  /** The picture, and for each box (its `data-node` index) where a click goes. */
  | { state: 'flow'; svg: string; width: number; height: number; nodes: ProcessFlowNode[]; name?: string }
  /** The XML doesn't parse: the view keeps its last picture. */
  | { state: 'broken'; message: string; line: number }
  /** No process: not a process definition, or the file can't be read. */
  | { state: 'none'; message: string };

/**
 * Custom request: the flow of a business process file as an SVG picture, laid out from the text
 * as edited (or as saved, when it isn't open).
 */
export const PROCESS_FLOW_REQUEST = new RequestType<{ textDocument: { uri: string } }, ProcessFlowAnswer, void>('hybris/processFlow');
