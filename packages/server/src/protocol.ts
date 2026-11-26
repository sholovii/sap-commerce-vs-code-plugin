// Messages shared by the extension and the language server. Types only, plus method names.
import type { ExtensionArea, HybrisLayout, LoadReason, Range, TestClass, TypeKind } from '@vscode-hybris/core';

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
}

/** Custom request: every type and DTO bean, for the "Find type" picker. */
/** The scheme of files inside jars (`hybris-jar:/path/x.jar!/META-INF/a-spring.xml`), which the client serves read-only. */
export const JAR_SCHEME = 'hybris-jar';

export const TYPES_METHOD = 'hybris/types';

/** Custom request: links for the Java extension's hover at a position (a TextDocumentPositionParams). */
export const JAVA_HOVER_LINKS_METHOD = 'hybris/javaHoverLinks';

export interface TypeListEntry {
  code: string;
  kind: TypeKind | 'bean';
  extension: string;
  extends?: string;
  location: Location;
}

/** Custom request: extensions of every installation, for the tree view. */
export const EXTENSIONS_METHOD = 'hybris/extensions';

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

export interface TestListEntry {
  hybrisDir: string;
  /** Where ant runs; undefined when the platform isn't installed (tests can't run). */
  platformDir?: string;
  /** Folder of the JUnit reports ant writes. */
  junitDir: string;
  tests: TestClass[];
}

/** Notification from the server: extensions or types changed; views should refresh. */
export const PROJECTS_CHANGED_NOTIFICATION = 'hybris/projectsChanged';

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
}

/** Custom request: returns what the server knows about itself and the workspace. */
export const SERVER_INFO_METHOD = 'hybris/serverInfo';

export interface ServerInfo {
  name: string;
  version: string;
  layouts: HybrisLayout[];
  projects: ProjectSummary[];
}

/** Custom request: the FlexibleSearch query for the ImpEx data row at a position (a TextDocumentPositionParams). */
export const IMPEX_ROW_QUERY_METHOD = 'hybris/impexRowQuery';

/**
 * For a bean name at a position whose bean is a compiled class without source (a component in
 * a jar): that class's name, so the client can ask the Java extension for it. Params are
 * TextDocumentPositionParams; the result is a class name or null.
 */
export const COMPILED_BEAN_CLASS_METHOD = 'hybris/compiledBeanClass';

export interface ImpexRowQuery {
  query: string;
  /** Type searched. */
  type: string;
  /** 1-based line of the row. */
  line: number;
}
