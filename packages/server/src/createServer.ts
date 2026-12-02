import { existsSync } from 'node:fs';
import path from 'node:path';
import { beansXmlPath, discoverTests, isInside, isWidgetsXml, itemsXmlPath, normalizeDrive, problemData, readText } from '@vscode-hybris/core';
import {
  CodeActionKind,
  CodeLensRefreshRequest,
  DocumentHighlightRequest,
  DocumentLinkRequest,
  FoldingRangeRequest,
  RenameRequest,
  DocumentFormattingRequest,
  DocumentSymbolRequest,
  DocumentRangeFormattingRequest,
  ErrorCodes,
  FileChangeType,
  ResponseError,
  TextDocuments,
  TextDocumentSyncKind,
  TypeHierarchyPrepareRequest,
  type Connection,
  type Diagnostic,
  type FileEvent,
  type InitializeResult,
  type Position,
  type Range,
} from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { DocumentCache } from './documentCache';
import type { Answer, DocumentHere, FileKind, Here } from './features/fileKind';
import { isValidated, kindInProject, kindWithoutProject, linksOf, scriptKindOf } from './features/fileKinds';
import { quickFixes } from './features/quickFixes';
import { beanList, beanSymbols, typeList, typeSymbols } from './features/symbols';
import { hierarchyDataOf, hierarchyItem, hierarchyLocation, hierarchyType, subtypeItems, supertypeItems } from './features/typeHierarchy';
import { jarFileOf, jdtClassName, toUri } from './lsp';
import {
  CHANGED_TESTS_REQUEST,
  COMPILED_BEAN_CLASS_REQUEST,
  EXTENSIONS_REQUEST,
  GIT_CHANGED,
  IMPEX_COLUMN_REQUEST,
  IMPEX_ROW_QUERY_REQUEST,
  ITEM_TYPE_AT_REQUEST,
  JAVA_CLASSPATH_CURRENT_REQUEST,
  JAVA_CLASSPATH_REQUEST,
  JAVA_HOVER_LINKS_REQUEST,
  JAVA_PACK_REQUEST,
  PROCESS_FLOW_REQUEST,
  PROJECTS_CHANGED,
  REVIEW_CHANGED,
  SERVER_INFO_REQUEST,
  XML_LANGUAGES,
  SERVER_NAME,
  TESTS_REQUEST,
  TEST_OR_CLASS_REQUEST,
  TYPES_REQUEST,
  TYPE_SYSTEM_REVIEW_REQUEST,
  WORKSPACE_TRUSTED,
  type ExtensionListEntry,
  type InitializationOptions,
} from './protocol';
import { CheckSettings, impexFormatOptions } from './checkSettings';
import { ProblemHub } from './problemHub';
import { classpathCurrent, classpathOf, javaSteps, packClasspath, type JavaSteps } from './javaSetup';
import { processFlowOf } from './processFlow';
import { projectCheckFiles, savedFileProblems } from './projectChecks';
import { projectProblemsByFile } from './projectProblems';
import { createServerInfo, readInitializationOptions, summarizeProject } from './serverInfo';
import { changedTestsOf, testOrClassOf } from './testsOfChanges';
import { reviewMarkdown, TypeSystemReview } from './typeSystemReview';
import { Workspace, type DiskChange, type LoadStats, type ProjectState } from './workspace';

export interface ServerOptions {
  /** The extension version: shown in serverInfo, and part of the cache key. */
  version: string;
}

export interface HybrisServer {
  /** Stops the timers and waits for the background work (for tests; the process just ends otherwise). */
  dispose(): Promise<void>;
  /** Resolves once no timer is pending (but the ImpEx warm-up's) and no work is running (for tests). */
  idle(): Promise<void>;
}

/** Registers every handler on the connection, holds the state behind them, and starts listening. */
export function createServer(connection: Connection, { version }: ServerOptions): HybrisServer {
  const documents = new TextDocuments(TextDocument);
  let options: InitializationOptions = { layouts: [] };
  let workspace: Workspace | undefined;
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const checks = new CheckSettings();
  let impexFormat = impexFormatOptions(undefined);
  /** hybris.java.injectedBeanLens. */
  let injectedBeanLens = true;
  /** Whether the client asks for the code lenses again when told to (workspace/codeLens/refresh). */
  let lensRefresh = false;
  /** Projects whose beans by type are being read, for the lenses on injected fields. */
  const readingBeanTypes = new Set<ProjectState>();
  // What dispose() stops and waits for; nothing is scheduled once it has been called.
  let disposed = false;
  let warmUp: ReturnType<typeof setTimeout> | undefined;
  const background = new Set<Promise<void>>();
  // What idle() waits for: timers pending and timers' work running, besides the background.
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let timersRunning = 0;
  const idleWaiters: (() => void)[] = [];
  /** Projects whose last load failed: the user is told once, not on every retry. */
  const failedLoads = new Set<ProjectState>();
  /** The review against the base branch: git runs only once the client says the workspace is trusted. */
  let gitAllowed = false;
  let baseBranch: string | undefined;
  const reviews = new Map<ProjectState, TypeSystemReview>();

  /**
   * Runs work nothing waits on the answer of (timers, background tasks, notifications, messages
   * sent): a throw or rejection is logged and the server carries on. Nothing else catches it, and
   * an uncaught one would end the process.
   */
  async function guard(what: string, work: () => unknown): Promise<void> {
    try {
      await work();
    } catch (error) {
      logFailure(what, error);
    }
  }

  function logFailure(what: string, error: unknown): void {
    const text = `${what} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
    try {
      connection.console.error(text);
    } catch {
      // The connection is gone: stderr is all that's left.
      console.error(text);
    }
  }

  /** A guarded timer; stopped with cancel(). */
  function later(what: string, delayMs: number, work: () => unknown): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      timers.delete(timer);
      timersRunning++;
      void guard(what, work).finally(() => {
        timersRunning--;
        settle();
      });
    }, delayMs);
    timers.add(timer);
    return timer;
  }

  function cancel(timer: ReturnType<typeof setTimeout> | undefined): void {
    if (timer === undefined) return;
    clearTimeout(timer);
    timers.delete(timer);
    settle();
  }

  /** A guarded task dispose() waits for. */
  function inBackground(what: string, work: () => Promise<void>): void {
    const task = guard(what, work);
    background.add(task);
    void task.finally(() => {
      background.delete(task);
      settle();
    });
  }

  function isIdle(): boolean {
    return timersRunning === 0 && background.size === 0 && [...timers].every((timer) => timer === warmUp);
  }

  function settle(): void {
    if (isIdle()) for (const resolve of idleWaiters.splice(0)) resolve();
  }

  function sendProblems(uri: string, diagnostics: Diagnostic[]): void {
    void guard(`Sending the problems of ${uri}`, () => connection.sendDiagnostics({ uri, diagnostics }));
  }

  /**
   * Every problem goes out through here. `project`: the configuration, items.xml, beans.xml,
   * Backoffice and Spring checks of every project, replaced together. `open`: an open document's
   * problems. `saved`: a closed file's as saved, from the project-wide checks; while the file is
   * open its `open` entry hides them, and they come back once it's closed.
   */
  const problems = new ProblemHub({ sources: ['project', 'open', 'saved'] as const, hides: { open: ['saved'] }, send: sendProblems });

  connection.onInitialize((params): InitializeResult => {
    options = readInitializationOptions(params.initializationOptions);
    checks.update({ hybris: { checks: options.checks } });
    impexFormat = impexFormatOptions(options.impexFormat);
    injectedBeanLens = options.injectedBeanLens ?? true;
    lensRefresh = params.capabilities.workspace?.codeLens?.refreshSupport === true;
    gitAllowed = options.review?.trusted ?? false;
    baseBranch = options.review?.baseBranch;
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        definitionProvider: true,
        referencesProvider: true,
        hoverProvider: true,
        workspaceSymbolProvider: true,
        codeLensProvider: {},
        codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
        // " for XML attribute values; the others for ImpEx headers, modifiers and macros, and
        // FlexibleSearch braces, aliases and languages.
        completionProvider: { triggerCharacters: ['"', '$', ';', '[', '(', ',', '=', '{', '.', ':'] },
      },
      serverInfo: { name: SERVER_NAME, version },
    };
  });

  connection.onInitialized(() => {
    // Formatting only for our languages: registered statically it would compete with the XML and Java formatters.
    const selector = { documentSelector: [{ language: 'impex' }, { language: 'flexiblesearch' }, { language: 'polyglotquery' }] };
    // Outlines of ImpEx, and of the XML files we name things better in than the generic XML outline
    // (for other XML files the handler answers nothing).
    const xml = XML_LANGUAGES.map((language) => ({ language }));
    void guard('Registering the formatting, outline, folding, highlight, link and rename handlers', () =>
      Promise.all([
        connection.client.register(DocumentFormattingRequest.type, selector),
        connection.client.register(DocumentRangeFormattingRequest.type, selector),
        connection.client.register(DocumentSymbolRequest.type, { documentSelector: [...xml, { language: 'impex' }] }),
        // Folding of ImpEx (XML and Java fold by their own extensions); highlights of names in our
        // files; links on the files Spring XML and properties name.
        connection.client.register(FoldingRangeRequest.type, { documentSelector: [{ language: 'impex' }] }),
        connection.client.register(DocumentHighlightRequest.type, { documentSelector: [{ language: 'impex' }, ...xml] }),
        connection.client.register(DocumentLinkRequest.type, { documentSelector: [...xml, { language: 'properties' }, { language: 'java-properties' }] }),
        // Rename of ImpEx macros and ids, process nodes, and table aliases of queries, also in Java
        // and Groovy strings. In Java, Red Hat Java renames too: VS Code asks the providers in turn
        // until one's prepareRename gives a range, so ours answers null or refuses outside an alias
        // of a query string, and Java's is asked then.
        connection.client.register(RenameRequest.type, {
          documentSelector: [{ language: 'impex' }, ...xml, ...selector.documentSelector, { language: 'java' }, { language: 'groovy' }],
          prepareProvider: true,
        }),
        // The Type Hierarchy view of item types. Not Java: VS Code asks only the first provider of a
        // document, and Red Hat Java has its own; there Show Item Type Hierarchy opens the view.
        // Groovy (types in query strings): VS Code's own Groovy support has no Type Hierarchy.
        connection.client.register(TypeHierarchyPrepareRequest.type, { documentSelector: [...xml, ...selector.documentSelector, { language: 'groovy' }] }),
      ]),
    );
    // Ready whatever happens here: every request waits for it.
    try {
      workspace = new Workspace(options.layouts, options.storageDir, version, openText);
      takeTestEnvironment(options.testEnvironment);
      const loaded = workspace.projects.filter(loadProject);
      for (const project of loaded) inBackground(`Reading the jars of ${project.layout.hybrisDir}`, () => readCompiledInBackground(project));
      for (const project of loaded) inBackground(`Reading where ${project.layout.hybrisDir} reads properties`, () => readPropertyUses(project));
      for (const project of loaded) inBackground(`Reading the type localization files of ${project.layout.hybrisDir}`, () => readLocalizations(project));
    } catch (error) {
      logFailure('Loading the projects', error);
    } finally {
      markReady();
    }
    void guard('Publishing problems', publishDiagnostics);
    validateOpenScripts();
    // git off the startup path: the review is read once the rest has started.
    if (gitAllowed) scheduleReview(2000);
    // Reading the ImpEx files of a large project takes a few seconds; do it before anyone asks,
    // a few files at a time so requests are answered in between.
    warmUp = later('Indexing ImpEx files', 3000, () => {
      inBackground('Indexing ImpEx files', async () => {
        for (const project of workspace?.projects ?? []) {
          // One project failing leaves the others indexed.
          await guard(`Indexing the ImpEx files of ${project.layout.hybrisDir}`, async () => {
            await project.impex.warmInBackground(project.types);
            connection.console.info(`${project.layout.hybrisDir}: ${project.impex.impexFiles().length} ImpEx files indexed in ${project.impex.lastRefreshMs} ms`);
          });
        }
        inBackground('The project-wide checks', checkProject);
      });
    });
  });

  // --- Requests -----------------------------------------------------------------------
  // Each kind of file answers through its entry in the table (features/fileKinds.ts).

  connection.onDefinition(async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.definition?.(here) ?? null;
  });

  connection.onReferences(async ({ textDocument, position, context }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.references?.(here, context.includeDeclaration) ?? null;
  });

  connection.onHover(async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.hover?.(here) ?? null;
  });

  connection.onCompletion(async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.completion?.(here) ?? null;
  });

  connection.onDocumentFormatting(async ({ textDocument }) => formatting(textDocument.uri));

  connection.onDocumentRangeFormatting(async ({ textDocument, range }) => formatting(textDocument.uri, range));

  async function formatting(uri: string, range?: Range) {
    const here = await locate(uri, { line: 0, character: 0 });
    return here?.kind.formatting?.(here, range, { impex: impexFormat }) ?? null;
  }

  connection.onRequest(IMPEX_ROW_QUERY_REQUEST, async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.rowQuery?.(here) ?? null;
  });

  connection.onRequest(IMPEX_COLUMN_REQUEST, async ({ textDocument, position, command }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.column?.(here, command, { impex: impexFormat }) ?? null;
  });

  connection.onRequest(COMPILED_BEAN_CLASS_REQUEST, async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    const className = here?.kind.compiledClass?.(here);
    if (className) return className;
    const bean = here?.kind.compiledBean?.(here);
    // A @Bean method's bean opens its configuration class.
    return bean?.compiled ? (bean.declaringClass ?? bean.className ?? null) : null;
  });

  // On a problem: the closest known names, or what's missing; and for a check, turning it off or
  // giving it another severity (the client writes the setting).
  connection.onCodeAction(async ({ textDocument, context }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const at = context.diagnostics.length ? await locate(textDocument.uri, { line: 0, character: 0 }) : undefined;
    return context.diagnostics.flatMap((diagnostic) => {
      if (diagnostic.source !== 'SAP Commerce') return [];
      // A document of no kind (or none any more) still gets the check's own actions.
      const fixes = at ? quickFixes(at.kind.quickFixes, at, diagnostic) : [];
      const check = problemData(diagnostic.data).check;
      if (!check) return fixes;
      return [
        ...fixes,
        { title: `Turn off this check (${check})`, kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], command: { title: 'Turn off', command: 'hybris.checks.set', arguments: [check, 'off'] } },
        { title: "Change this check's severity…", kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], command: { title: 'Change severity', command: 'hybris.checks.configure', arguments: [check] } },
      ];
    });
  });

  // Rename of ImpEx macros and ids and of query aliases in files (from the document alone), of
  // process nodes, and of query aliases in Java and Groovy strings.
  connection.onPrepareRename(({ textDocument, position }) => ask(textDocument.uri, position, (kind) => kind.prepareRename));

  connection.onRenameRequest(async ({ textDocument, position, newName }) => {
    const edits = await ask(textDocument.uri, position, (kind) => kind.rename, newName);
    return edits ? { changes: { [textDocument.uri]: edits } } : null;
  });

  // From the document alone: no project, nothing to wait for.
  connection.onDocumentSymbol(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    return kindWithoutProject(document)?.symbols?.(documentHere(document, { line: 0, character: 0 })) ?? null;
  });

  connection.onFoldingRanges(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    return scriptKindOf(document)?.folding?.(documentHere(document, { line: 0, character: 0 })) ?? null;
  });

  connection.onDocumentHighlight(({ textDocument, position }) => ask(textDocument.uri, position, (kind) => kind.highlights));

  // Without waiting for the projects: a document opened before they're loaded has none yet.
  connection.onDocumentLinks(async ({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    const file = document && fileOf(textDocument.uri);
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!document || !file || !project) return null;
    return linksOf(project, file)?.links(project, file, document.getText()) ?? null;
  });

  connection.onCodeLens(async ({ textDocument }) => {
    const here = await locate(textDocument.uri, { line: 0, character: 0 });
    const lenses = here?.kind.codeLenses?.(here, { injectedBeans: injectedBeanLens }) ?? null;
    // A lens wanted the beans by type, which aren't read yet: answered by name now, by type once they are.
    if (here?.project.takeBeanTypesAsked()) readBeanTypes(here.project);
    return lenses;
  });

  /**
   * Reads the beans by type of a project in the background (about a second on a large project, off
   * the path of requests), then asks the client for the code lenses again.
   */
  function readBeanTypes(project: ProjectState): void {
    if (disposed || readingBeanTypes.has(project)) return;
    readingBeanTypes.add(project);
    inBackground(`Reading the beans by type of ${project.layout.hybrisDir}`, async () => {
      try {
        // The Spring index may change meanwhile: then again, a few times at most.
        for (let attempt = 0; attempt < 3 && !disposed; attempt++) {
          const started = Date.now();
          if (!(await project.buildBeanTypesInBackground())) {
            if (!project.jarContents) return;
            continue;
          }
          const stats = project.beanTypes()?.stats;
          connection.console.info(`${project.layout.hybrisDir}: ${stats?.beans ?? 0} beans read by type in ${Date.now() - started} ms (${stats?.classesRead ?? 0} classes)`);
          if (lensRefresh && injectedBeanLens) void guard('Asking for the code lenses again', () => connection.sendRequest(CodeLensRefreshRequest.type));
          return;
        }
      } finally {
        readingBeanTypes.delete(project);
      }
    });
  }

  connection.onWorkspaceSymbol(async ({ query }) => {
    await ready;
    return workspace?.projects.flatMap((p) => [...typeSymbols(p.types, query), ...beanSymbols(p.beans, p.spring, query)]) ?? [];
  });

  connection.onRequest(TYPES_REQUEST, async () => {
    await ready;
    return workspace?.projects.flatMap((p) => [...typeList(p.types), ...beanList(p.beans)]) ?? [];
  });

  // The Type Hierarchy view: the type the file names at the cursor; its items carry the
  // installation and the code, so expanding one needs no document.
  connection.languages.typeHierarchy.onPrepare(async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    const info = here && typeHere(here);
    return here && info ? [hierarchyItem(info, here.project.layout.hybrisDir)] : null;
  });

  connection.languages.typeHierarchy.onSupertypes(async ({ item }) => {
    const found = await hierarchyProject(item.data);
    return found ? supertypeItems(found.project.types, found.code, found.project.layout.hybrisDir) : [];
  });

  connection.languages.typeHierarchy.onSubtypes(async ({ item }) => {
    const found = await hierarchyProject(item.data);
    return found ? subtypeItems(found.project.types, found.code, found.project.layout.hybrisDir) : [];
  });

  /** The project and type code an item of the view came from; none once the installation is gone. */
  async function hierarchyProject(data: unknown): Promise<{ project: ProjectState; code: string } | undefined> {
    await ready;
    const found = hierarchyDataOf(data);
    const project = found && workspace?.projects.find((p) => p.layout.hybrisDir === found.hybrisDir);
    return project && found ? { project, code: found.code } : undefined;
  }

  connection.onRequest(ITEM_TYPE_AT_REQUEST, async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    const info = here && typeHere(here);
    return info ? { code: info.code, location: hierarchyLocation(info) } : null;
  });

  /** The type at the cursor if the index has it and it has a hierarchy: none for an unknown name. */
  function typeHere(here: Here) {
    const code = here.kind.typeAt?.(here);
    return code ? hierarchyType(here.project.types, code) : undefined;
  }

  // Needs no project: the picture comes from the text alone.
  connection.onRequest(PROCESS_FLOW_REQUEST, async ({ textDocument }) => {
    const open = documents.get(textDocument.uri)?.getText();
    if (open !== undefined) return processFlowOf(open);
    const file = fileOf(textDocument.uri);
    return processFlowOf(file && existsSync(file) ? readText(file) : undefined);
  });

  connection.onRequest(JAVA_HOVER_LINKS_REQUEST, async ({ textDocument, position }) => {
    const here = await locate(textDocument.uri, position);
    return here?.kind.hoverLinks?.(here) ?? [];
  });

  connection.onRequest(TESTS_REQUEST, async () => {
    await ready;
    return (
      workspace?.projects.map((p) => ({
        hybrisDir: p.layout.hybrisDir,
        ...(p.layout.platformDir ? { platformDir: p.layout.platformDir } : {}),
        junitDir: path.join(p.layout.hybrisDir, 'log', 'junit'),
        ...javaOptionsOf(p),
        tests: discoverTests(p.model),
      })) ?? []
    );
  });

  // Reads git now, so the answer waits for it (a fraction of a second); only in a trusted workspace.
  connection.onRequest(CHANGED_TESTS_REQUEST, async (params) => {
    await ready;
    const branch = params?.baseBranch !== undefined ? params.baseBranch || undefined : baseBranch;
    const answers = [];
    for (const project of workspace?.projects ?? []) {
      const answer = await changedTestsOf(project, gitAllowed, branch);
      connection.console.info(
        `${project.layout.hybrisDir}: tests of changed classes ${answer.state === 'ready' ? `against ${answer.ref}: ${answer.tests.length} of ${answer.changedJavaFiles} changed Java files (git ${answer.gitMs} ms)` : `off: ${answer.reason}`}`,
      );
      answers.push(answer);
    }
    return answers;
  });

  connection.onRequest(TEST_OR_CLASS_REQUEST, async ({ textDocument }) => {
    await ready;
    const file = fileOf(textDocument.uri);
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!file || !project) return { found: [], reason: 'This file is not in an SAP Commerce installation of the workspace.' };
    return testOrClassOf(project, file);
  });

  function javaOptionsOf(project: ProjectState): { javaOptions?: string } {
    const value = project.propertyIndex().expanded('standalone.javaoptions');
    return value === undefined ? {} : { javaOptions: value };
  }

  connection.onRequest(EXTENSIONS_REQUEST, async () => {
    await ready;
    return workspace?.projects.flatMap(extensionList) ?? [];
  });

  connection.onRequest(SERVER_INFO_REQUEST, async () => {
    await ready;
    const projects = workspace?.projects ?? [];
    return createServerInfo(options, version, projects.map((p) => p.model), (model) => {
      const project = projects.find((p) => p.model === model);
      return project ? reviewOf(project).state : undefined;
    });
  });

  // From what was read last: git never holds up a request. While it's being read the answer says
  // so, and REVIEW_CHANGED follows once it's read.
  connection.onRequest(TYPE_SYSTEM_REVIEW_REQUEST, async () => {
    await ready;
    const projects = workspace?.projects ?? [];
    const reading = projects.some((p) => reviewOf(p).state.state === 'reading') || (gitAllowed && reviewRunning);
    return {
      state: reading ? 'reading' : 'ready',
      markdown: reviewMarkdown(projects.map((p) => ({ hybrisDir: p.layout.hybrisDir, review: reviewOf(p), loadOrder: p.model.extensions.map((e) => e.name) }))),
    };
  });

  connection.onNotification(WORKSPACE_TRUSTED, () =>
    guard('Taking in the trust of the workspace', () => {
      gitAllowed = true;
      scheduleReview(0);
    }),
  );

  // A commit, a switch of branch, a fetch: the client tells us (.git is outside the file watcher).
  connection.onNotification(GIT_CHANGED, () => guard('Taking in a change in git', () => scheduleReview(1000)));

  // --- Set Up Java Navigation (javaSetup.ts) -------------------------------------------

  /** The project the client names by its hybris folder. */
  async function installation(hybrisDir: string): Promise<ProjectState | undefined> {
    await ready;
    return workspace?.projects.find((p) => p.layout.hybrisDir === hybrisDir);
  }

  connection.onRequest(JAVA_CLASSPATH_REQUEST, async ({ hybrisDir }) => {
    const project = await installation(hybrisDir);
    return project ? javaJob(() => classpathOf(project.model, javaWork())) : null;
  });

  connection.onRequest(JAVA_CLASSPATH_CURRENT_REQUEST, async ({ hybrisDir, jarDir, copies }) => {
    const project = await installation(hybrisDir);
    return project ? javaJob(() => classpathCurrent(project.model, jarDir, copies, javaWork())) : null;
  });

  // The classpath of the model when the pack starts: a reload meanwhile leaves it to the next
  // status check, which finds the fingerprint changed and offers the update.
  connection.onRequest(JAVA_PACK_REQUEST, async (params) => {
    const project = await installation(params.hybrisDir);
    if (!project) return null;
    const progress = connection.window.attachWorkDoneProgress(params.workDoneToken);
    try {
      return await javaJob(async () => {
        const { classpath, fingerprint } = await classpathOf(project.model, javaWork());
        progress.begin('Packing SAP module classes into jars', 0);
        const result = await packClasspath(classpath, params.jarDir, {
          ...javaWork(),
          progress: (done, total) => progress.report(Math.round((done / total) * 100), `${done} of ${total} class folders`),
        });
        return { classpath, fingerprint, ...result };
      });
    } catch (error) {
      logFailure(`Packing the class folders of ${params.hybrisDir} into ${params.jarDir}`, error);
      // The message as it is, for the client to show.
      throw new ResponseError(ErrorCodes.InternalError, error instanceof Error ? error.message : String(error));
    } finally {
      progress.done();
    }
  });

  /** The steps of the Java work, which stop at the next turn once the server is disposed. */
  function javaWork(): JavaSteps {
    return {
      ...javaSteps,
      turn: async () => {
        await javaSteps.turn();
        if (disposed) throw new Error('The language server is stopping');
      },
    };
  }

  let javaQueue: Promise<unknown> = Promise.resolve();

  /**
   * One piece of Java work at a time (two packs into one folder would write the same files, and
   * a check during a pack would see it half done), which dispose() and idle() wait for. Its
   * result or error is the request's.
   */
  function javaJob<T>(work: () => Promise<T>): Promise<T> {
    const run = javaQueue.then(work);
    javaQueue = run.catch(() => {});
    const task = run.then(
      () => {},
      () => {},
    );
    background.add(task);
    void task.finally(() => {
      background.delete(task);
      settle();
    });
    return run;
  }

  // --- Keeping up with changes ---------------------------------------------------------

  // The client sends the hybris.checks and hybris.impex.format settings when they change: publish
  // the problems again (the formatter reads its options when asked).
  connection.onDidChangeConfiguration(({ settings }) =>
    guard('Applying the changed settings', async () => {
      checks.update(settings);
      scheduleProjectChecks(0);
      const hybris = (
        settings as { hybris?: { impex?: { format?: unknown }; tests?: { environment?: unknown }; review?: { baseBranch?: unknown }; java?: { injectedBeanLens?: unknown } } } | undefined
      )?.hybris;
      if (hybris?.java && typeof hybris.java.injectedBeanLens === 'boolean' && hybris.java.injectedBeanLens !== injectedBeanLens) {
        injectedBeanLens = hybris.java.injectedBeanLens;
        if (lensRefresh) void guard('Asking for the code lenses again', () => connection.sendRequest(CodeLensRefreshRequest.type));
      }
      if (hybris?.review) {
        const configured = typeof hybris.review.baseBranch === 'string' ? hybris.review.baseBranch : undefined;
        if (configured !== baseBranch) {
          baseBranch = configured;
          scheduleReview(0);
        }
      }
      impexFormat = impexFormatOptions(hybris?.impex?.format);
      await ready;
      // Another optional config folder: other properties, and maybe other Spring files.
      if (hybris?.tests) takeTestEnvironment(hybris.tests.environment);
      publishDiagnostics();
      validateOpenScripts();
    }),
  );

  const pendingUpdates = new Map<string, ReturnType<typeof setTimeout>>();

  documents.onDidChangeContent(({ document }) =>
    guard(`Taking in the edit of ${document.uri}`, () => {
      scheduleUpdate(document.uri, 300);
      // Backoffice config and widgets problems are published with the other configuration problems.
      if (document.uri.endsWith('-backoffice-config.xml') || (document.uri.toLowerCase().endsWith('.xml') && isWidgetsXml(document.getText()))) schedulePublish(300);
      if (isValidated(document)) scheduleScriptValidation(document.uri, 300);
    }),
  );
  documents.onDidClose(({ document }) =>
    guard(`Closing ${document.uri}`, () => {
      scheduleUpdate(document.uri, 0);
      parsedDocuments.forget(document.uri);
      if (isValidated(document)) {
        cancel(pendingValidations.get(document.uri));
        pendingValidations.delete(document.uri);
        // Checked project-wide: its problems as saved on disk (shown once the open ones are cleared).
        const file = fileOf(document.uri);
        const project = file && problems.has('saved', document.uri) ? workspace?.projectFor(file) : undefined;
        if (project && file) problems.set('saved', document.uri, checkFile(project, file) ?? []);
      }
      problems.clear('open', document.uri);
    }),
  );

  connection.onDidChangeWatchedFiles(({ changes }) => guard('Taking in the files changed on disk', () => filesChanged(changes)));

  async function filesChanged(changes: FileEvent[]): Promise<void> {
    await ready;
    // Each project takes its changes in one go: each index it changed rebuilt once.
    const byProject = new Map<ProjectState, DiskChange[]>();
    for (const change of changes) {
      const file = fileOf(change.uri);
      const project = file ? workspace?.projectFor(file) : undefined;
      if (!file || !project) continue;
      const kind = change.type === FileChangeType.Created ? 'created' : change.type === FileChangeType.Deleted ? 'deleted' : 'changed';
      byProject.set(project, [...(byProject.get(project) ?? []), { file, change: kind, open: Boolean(documents.get(change.uri)) }]);
    }
    const reload = new Set<ProjectState>();
    let problemsChanged = false;
    for (const [project, list] of byProject) {
      const taken = project.takeChanges(list);
      if (taken.reload) reload.add(project);
      if (taken.problems) problemsChanged = true;
    }
    const loaded = [...reload].filter(loadProject);
    for (const project of loaded) inBackground(`Reading the jars of ${project.layout.hybrisDir}`, () => readCompiledInBackground(project));
    for (const project of loaded) inBackground(`Reading where ${project.layout.hybrisDir} reads properties`, () => readPropertyUses(project));
    for (const project of loaded) inBackground(`Reading the type localization files of ${project.layout.hybrisDir}`, () => readLocalizations(project));
    if (reload.size > 0 || problemsChanged) publishDiagnostics();
    if (reload.size > 0) {
      void guard('Telling the client the projects changed', () => connection.sendNotification(PROJECTS_CHANGED));
    }
    // Types or properties may have changed under the open ImpEx and query files.
    if (changes.some((c) => !c.uri.endsWith('.impex'))) validateOpenScripts();
    // Saved, added or removed ImpEx, query and process files, or what they depend on, project-wide.
    if (changes.some((c) => c.uri.endsWith('-items.xml')) || reload.size > 0) scheduleReview(1000);
    if (checksProjectWide()) scheduleProjectChecks(changes.some((c) => /-(items|beans)\.xml$|\.properties$/.test(c.uri)) ? 2000 : 500);
    scheduleCacheSave();
  }

  let pendingSave: ReturnType<typeof setTimeout> | undefined;

  /**
   * Writes the caches a little after the changes, off the path that answers requests (a Spring
   * cache is tens of MB): changes that come in a row are written once. A save lost because the
   * process ended costs a parse of those files at the next start.
   */
  function scheduleCacheSave(): void {
    if (disposed || !workspace?.projects.some((p) => p.hasUnsavedCaches())) return;
    cancel(pendingSave);
    pendingSave = later('Saving the caches', 2000, saveCaches);
  }

  /** A save that is waiting, now. */
  function flushCacheSave(): void {
    if (pendingSave === undefined) return;
    cancel(pendingSave);
    saveCaches();
  }

  // VS Code asks before it ends the server.
  connection.onShutdown(() => flushCacheSave());

  function saveCaches(): void {
    pendingSave = undefined;
    for (const project of workspace?.projects ?? []) void guard(`Saving the caches of ${project.layout.hybrisDir}`, () => project.saveCaches());
  }

  function scheduleUpdate(uri: string, delayMs: number): void {
    if (disposed) return;
    const file = URI.parse(uri).scheme === 'file' ? fileOf(uri) : undefined;
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!file || !project) return;
    // A property read or no longer read: the check of keys no file defines.
    if (/\.(java|xml)$/.test(file)) schedulePropertyReadCheck(project, file, delayMs);
    if (file.endsWith('.properties') && project.isPropertiesFile(file)) {
      cancel(pendingUpdates.get(file));
      pendingUpdates.set(
        file,
        later(`Reading the properties again after an edit of ${file}`, delayMs, () => {
          pendingUpdates.delete(file);
          project.updateFile(file);
          // The Spring contexts may list other files now; ImpEx's $config- keys may be defined now.
          validateOpenScripts();
          publishDiagnostics();
        }),
      );
      return;
    }
    if (project.localizations.refOf(file)) {
      cancel(pendingUpdates.get(file));
      pendingUpdates.set(
        file,
        later(`Reading the localization keys again after an edit of ${file}`, delayMs, () => {
          pendingUpdates.delete(file);
          project.localizations.edited(file);
          publishDiagnostics();
        }),
      );
      return;
    }
    if (project.isScannedJavaFile(file)) {
      // An edited class in a scanned package: rebuild the Spring index if its bean changed.
      cancel(pendingUpdates.get(file));
      pendingUpdates.set(
        file,
        later(`Updating the Spring index after an edit of ${file}`, delayMs, () => {
          pendingUpdates.delete(file);
          if (project.javaFileChanged(file, 'edited')) {
            project.rebuildSpringIndex();
            validateOpenScripts();
            publishDiagnostics();
          }
        }),
      );
      return;
    }
    if (!(project.isItemsFile(file) || project.isBeansFile(file) || project.isSpringFile(file))) return;
    cancel(pendingUpdates.get(file));
    pendingUpdates.set(
      file,
      later(`Updating the indexes after an edit of ${file}`, delayMs, () => {
        pendingUpdates.delete(file);
        project.updateFile(file);
        scheduleCacheSave();
        // Open process files check their beans against the Spring index; Spring files are checked whole.
        if (project.isSpringFile(file)) {
          validateOpenScripts();
          publishDiagnostics();
        }
        if (project.isBeansFile(file)) publishDiagnostics();
        if (project.isItemsFile(file)) {
          publishDiagnostics();
          validateOpenScripts();
          // The file may differ from the base now, or no longer.
          scheduleReview(1000);
        }
      }),
    );
  }

  // --- Open documents ----------------------------------------------------------------

  /** What the open documents parse to, for every kind of file. */
  const parsedDocuments = new DocumentCache();
  const pendingValidations = new Map<string, ReturnType<typeof setTimeout>>();

  let pendingPublish: ReturnType<typeof setTimeout> | undefined;

  function schedulePublish(delayMs: number): void {
    if (disposed) return;
    cancel(pendingPublish);
    pendingPublish = later('Publishing problems', delayMs, publishDiagnostics);
  }

  function scheduleScriptValidation(uri: string, delayMs: number): void {
    if (disposed) return;
    cancel(pendingValidations.get(uri));
    pendingValidations.set(
      uri,
      later(`Checking ${uri}`, delayMs, () => {
        pendingValidations.delete(uri);
        inBackground(`Checking ${uri}`, () => validateScript(uri));
      }),
    );
  }

  const pendingPropertyReads = new Map<string, ReturnType<typeof setTimeout>>();

  /** After an edit of a Java or Spring XML file: the project's problems again if it reads other properties now. */
  function schedulePropertyReadCheck(project: ProjectState, file: string, delayMs: number): void {
    if (disposed) return;
    cancel(pendingPropertyReads.get(file));
    pendingPropertyReads.set(
      file,
      later(`Checking the properties ${file} reads`, delayMs, () => {
        pendingPropertyReads.delete(file);
        if (project.propertyUses.warmed && project.propertyUses.changed(file, 'edited')) schedulePublish(0);
      }),
    );
  }

  /**
   * HYBRIS_OPT_CONFIG_DIR from the hybris.tests.environment setting, for every project (with
   * `${workspaceFolder}` as the folder the project is in). Returns whether a project's changed.
   */
  function takeTestEnvironment(environment: unknown): boolean {
    const raw = environment && typeof environment === 'object' ? (environment as Record<string, unknown>).HYBRIS_OPT_CONFIG_DIR : undefined;
    let changed = false;
    for (const project of workspace?.projects ?? []) {
      const folder = (options.workspaceFolders ?? []).find((f) => isInside(f, project.layout.hybrisDir));
      const dir = typeof raw === 'string' && raw.trim() ? path.resolve(folder ?? project.layout.hybrisDir, raw.replaceAll('${workspaceFolder}', folder ?? '')) : undefined;
      if (project.setOptionalConfigDir(dir)) changed = true;
    }
    if (changed) validateOpenScripts();
    return changed;
  }

  /** Reads where the project reads properties, then publishes the problems with the check of keys no file defines. */
  async function readPropertyUses(project: ProjectState): Promise<void> {
    const started = Date.now();
    const uses = project.propertyUses;
    await uses.warmInBackground();
    if (project.propertyUses !== uses) return;
    connection.console.info(`${project.layout.hybrisDir}: where properties are read, found in ${Date.now() - started} ms`);
    publishDiagnostics();
  }

  /** Reads every type localization file, then publishes the problems with the check of types and attributes without a name. */
  async function readLocalizations(project: ProjectState): Promise<void> {
    const localizations = project.localizations;
    await localizations.warmInBackground();
    if (project.localizations !== localizations) return;
    const index = localizations.index();
    connection.console.info(`${project.layout.hybrisDir}: ${index.files.length} type localization files (${index.keyCount} keys) read in ${localizations.lastReadMs} ms`);
    publishDiagnostics();
  }

  /** The problems of an open document whose kind publishes them while it's open. */
  async function validateScript(uri: string): Promise<void> {
    const here = await locate(uri, { line: 0, character: 0 });
    const kind = here?.kind.problems;
    if (here && kind) problems.set('open', uri, checks.apply(kind.checks, kind.open(here)));
  }

  function validateOpenScripts(): void {
    for (const document of documents.all()) if (isValidated(document)) scheduleScriptValidation(document.uri, 0);
  }

  // --- Helpers -------------------------------------------------------------------------

  function openText(file: string): string | undefined {
    return documents.get(toUri(file))?.getText();
  }

  /**
   * The file on disk a document stands for. Besides `file:` URIs this covers diff and PR views
   * (git:, review:, pr: and similar schemes), whose path is the file's path, or its path relative
   * to a workspace folder; and classes Red Hat Java opens from jars (jdt:), when the project has
   * their source.
   */
  function fileOf(uri: string): string | undefined {
    const parsed = URI.parse(uri);
    if (parsed.scheme === 'file') return normalizeDrive(parsed.fsPath);
    const inJar = jarFileOf(uri);
    if (inJar) return inJar;
    // A class Red Hat Java opens from a jar, when the project has its source: a Model class from
    // models.jar is its generated source, so items.xml is a lens away.
    const className = jdtClassName(uri);
    if (className) return workspace?.projects.map((p) => p.java.find(className)).find((f) => f !== undefined);
    const candidates = [parsed.fsPath, ...(options.workspaceFolders ?? []).map((folder) => path.join(folder, parsed.path))];
    return candidates.find((candidate) => workspace?.projectFor(candidate) && existsSync(candidate));
  }

  /** An open document at a position, for the requests that need no project. */
  function documentHere(document: TextDocument, position: Position, file = ''): DocumentHere {
    const { uri } = document;
    const text = document.getText();
    return {
      uri,
      text,
      position,
      offset: document.offsetAt(position),
      range: (span) => ({ start: document.positionAt(span.start), end: document.positionAt(span.end) }),
      parsed: (parse) => parsedDocuments.get(uri, text, file, parse),
    };
  }

  /**
   * The project, kind, text and cursor offset for a request; undefined outside SAP Commerce files.
   * An ImpEx or query file outside the installation, or not saved yet, belongs to the only project
   * if there's one.
   */
  async function locate(uri: string, position: Position): Promise<Here | undefined> {
    await ready;
    const document = documents.get(uri);
    if (!document) return undefined;
    const file = fileOf(uri);
    const script = scriptKindOf(document);
    const only = workspace?.projects.length === 1 ? workspace.projects[0] : undefined;
    const project = (file ? workspace?.projectFor(file) : undefined) ?? (script ? only : undefined);
    const kind = script ?? (file && project ? kindInProject(project, file, document.getText()) : undefined);
    if (!project || !kind || (!file && !script)) return undefined;
    return { ...documentHere(document, position, file ?? ''), file: file ?? '', project, kind };
  }

  /**
   * A request some kinds answer from the document alone (ImpEx highlights and rename): those
   * don't wait for the projects; the others are answered in their project.
   */
  async function ask<R, A extends unknown[]>(uri: string, position: Position, member: (kind: FileKind) => Answer<R, A> | undefined, ...args: A): Promise<R | null> {
    const document = documents.get(uri);
    if (!document) return null;
    const script = scriptKindOf(document);
    const fromDocument = script && member(script);
    if (fromDocument && 'fromDocument' in fromDocument) return fromDocument.fromDocument(documentHere(document, position), ...args);
    const here = await locate(uri, position);
    const answer = here && member(here.kind);
    if (!here || !answer) return null;
    return 'inProject' in answer ? answer.inProject(here, ...args) : answer.fromDocument(here, ...args);
  }

  function extensionList(project: ProjectState): ExtensionListEntry[] {
    return project.model.extensions.map((e) => {
      const candidates: [string, string][] = [
        ['extensioninfo.xml', e.file],
        ['project.properties', path.join(e.dir, 'project.properties')],
        [`${e.name}-items.xml`, itemsXmlPath(e.dir, e.name)],
        [`${e.name}-beans.xml`, beansXmlPath(e.dir, e.name)],
        [`${e.name}-spring.xml`, path.join(e.dir, 'resources', `${e.name}-spring.xml`)],
      ];
      return {
        hybrisDir: project.layout.hybrisDir,
        name: e.name,
        dir: e.dir,
        area: e.area,
        reason: e.reason,
        ...(e.requiredBy ? { requiredBy: e.requiredBy } : {}),
        requires: e.requires,
        ...(e.webModule?.webRoot ? { webRoot: e.webModule.webRoot } : {}),
        files: candidates.filter(([, file]) => existsSync(file)).map(([label, file]) => ({ label, file })),
      };
    });
  }

  function publishDiagnostics(): void {
    const byUri = new Map<string, Diagnostic[]>();
    for (const project of workspace?.projects ?? []) {
      for (const [file, diagnostics] of projectProblemsByFile(project, checks, openText, reviewOf(project))) byUri.set(toUri(file), diagnostics);
    }
    // Computed whole before anything changes: a throw above leaves the problems as they were.
    problems.replaceAll('project', byUri);
  }

  /**
   * After loading: the jars the startup left out (no cache yet), then the Spring index again; then
   * what every jar holds, which the Spring checks wait for.
   */
  async function readCompiledInBackground(project: ProjectState): Promise<void> {
    const started = Date.now();
    const count = await project.readCompiledInBackground();
    if (count) {
      connection.console.info(`${project.layout.hybrisDir}: ${count} jars and class folders without sources read in ${Date.now() - started} ms; Spring index rebuilt`);
      validateOpenScripts();
    }
    const jarsStarted = Date.now();
    if (!(await project.readJarsInBackground())) return;
    connection.console.info(`${project.layout.hybrisDir}: the classes and XML files of the jars read in ${Date.now() - jarsStarted} ms (${project.jarContents?.classCount ?? 0} classes); Spring index rebuilt with the XML in jars`);
    // A lens asked for the beans by type before the jars' classes were there.
    if (project.takeBeanTypesAsked()) readBeanTypes(project);
    // The widget definitions in the jars, for STUB_ ids and sockets.
    const widgets = project.widgets;
    await widgets.warmInBackground();
    if (project.widgets === widgets) connection.console.info(`${project.layout.hybrisDir}: Backoffice widgets files and definitions read in ${widgets.lastBuildMs} ms`);
    // Open process files check their beans against the index, which now has the jars' beans too;
    // ImpEx files their classes, also the closed ones.
    validateOpenScripts();
    publishDiagnostics();
    if (checksProjectWide()) scheduleProjectChecks(0);
  }

  // --- Review of type system changes against the base branch ----------------------------

  let pendingReview: ReturnType<typeof setTimeout> | undefined;
  let reviewRunning = false;
  let reviewAgain = false;

  function reviewOf(project: ProjectState): TypeSystemReview {
    let review = reviews.get(project);
    if (!review) {
      review = new TypeSystemReview(project, openText);
      reviews.set(project, review);
    }
    return review;
  }

  /** Reads the base branch again a little later (changes come in bursts), in the background. */
  function scheduleReview(delayMs: number): void {
    if (disposed) return;
    cancel(pendingReview);
    pendingReview = later('Reading the base branch', delayMs, () => inBackground('Reading the base branch', refreshReviews));
  }

  /** One read at a time; a request for another meanwhile runs it once more afterwards. */
  async function refreshReviews(): Promise<void> {
    if (reviewRunning) {
      reviewAgain = true;
      return;
    }
    reviewRunning = true;
    try {
      do {
        reviewAgain = false;
        await ready;
        let changed = false;
        const openFiles = documents.all().flatMap((d) => (d.uri.endsWith('-items.xml') ? (fileOf(d.uri) ?? []) : []));
        for (const project of workspace?.projects ?? []) {
          const started = Date.now();
          const review = reviewOf(project);
          await guard(`Reading the base branch of ${project.layout.hybrisDir}`, async () => {
            if (await review.refresh({ allowed: gitAllowed, ...(baseBranch ? { baseBranch } : {}), openFiles })) changed = true;
          });
          const state = review.state;
          connection.console.info(
            `${project.layout.hybrisDir}: type system review ${state.state === 'ready' ? `against ${state.ref} (${state.changedItemsFiles} items.xml files changed)` : state.state === 'off' ? `off: ${state.reason}` : 'being read'} in ${Date.now() - started} ms`,
          );
        }
        if (changed) publishDiagnostics();
      } while (reviewAgain && !disposed);
    } finally {
      reviewRunning = false;
    }
    void guard('Telling the client the review changed', () => connection.sendNotification(REVIEW_CHANGED));
  }

  // --- Problems of the whole project (hybris.checks.scope) ------------------------------

  let projectCheckRun = 0;
  let pendingProjectChecks: ReturnType<typeof setTimeout> | undefined;

  function checksProjectWide(): boolean {
    return checks.value('hybris.checks.scope') === 'customExtensions';
  }

  function scheduleProjectChecks(delayMs: number): void {
    if (disposed) return;
    cancel(pendingProjectChecks);
    pendingProjectChecks = later('The project-wide checks', delayMs, () => inBackground('The project-wide checks', checkProject));
  }

  /** The problems of one ImpEx, query or process file, read from disk (or the editor). */
  function checkFile(project: ProjectState, file: string): Diagnostic[] | undefined {
    let text: string;
    try {
      text = openText(file) ?? readText(file);
    } catch {
      return undefined;
    }
    return savedFileProblems(project, file, text, checks)?.diagnostics;
  }

  /**
   * Checks the ImpEx, query and process files of the project's own extensions in the background,
   * a slice at a time, as the `saved` problems (open files are checked as they're edited). With
   * the scope back to open files, clears them. One file failing leaves the others checked.
   */
  async function checkProject(): Promise<void> {
    const run = ++projectCheckRun;
    const seen = new Set<string>();
    if (checksProjectWide()) {
      let slice = performance.now();
      for (const project of workspace?.projects ?? []) {
        for (const file of projectCheckFiles(project)) {
          if (run !== projectCheckRun) return;
          const uri = toUri(file);
          seen.add(uri);
          if (documents.get(uri)) continue;
          await guard(`Checking ${file}`, () => problems.set('saved', uri, checkFile(project, file) ?? []));
          if (performance.now() - slice >= 40) {
            await new Promise((resolve) => setImmediate(resolve));
            slice = performance.now();
          }
        }
      }
    }
    for (const uri of problems.files('saved')) if (!seen.has(uri)) problems.clear('saved', uri);
  }

  /**
   * Loads a project (again); returns whether it loaded. One that fails is left empty (see
   * ProjectState.load), logged with its error, and told to the user once until it loads again.
   */
  function loadProject(project: ProjectState): boolean {
    const dir = project.layout.hybrisDir;
    try {
      logProject(project, project.load());
      failedLoads.delete(project);
      return true;
    } catch (error) {
      logFailure(`Loading the installation in ${dir}`, error);
      if (!failedLoads.has(project)) {
        failedLoads.add(project);
        const message = `SAP Commerce: the installation in ${dir} couldn't be loaded, so its files get no navigation or checks. The error is in the Output panel, under "${SERVER_NAME}". It's loaded again when localextensions.xml or an extensioninfo.xml changes.`;
        void guard('Showing that a project failed to load', () => connection.window.showErrorMessage(message));
      }
      return false;
    }
  }

  function logProject(project: ProjectState, stats: LoadStats): void {
    const s = summarizeProject(project.model);
    connection.console.info(
      `${s.hybrisDir}: ${s.extensionCount} extensions loaded (platform ${s.byArea.platform}, modules ${s.byArea.modules}, ` +
        `custom ${s.byArea.custom}, other ${s.byArea.other}) of ${s.availableCount} on disk in ${stats.discoveryMs} ms; ` +
        `${project.types.size} types in ${stats.typesMs} ms, ${project.beans.size} DTO beans in ${stats.beansMs} ms, ` +
        `${project.spring.files.size} Spring files in ${stats.springMs} ms (cache: ${stats.cacheHits} hits, ${stats.cacheMisses} misses)`,
    );
    for (const problem of project.model.problems) {
      const where = problem.file ? ` (${problem.file}${problem.range ? `:${problem.range.start.line + 1}` : ''})` : '';
      connection.console.log(`  ${problem.severity}: ${problem.message}${where}`);
    }
  }

  documents.listen(connection);
  connection.listen();

  return {
    async dispose() {
      disposed = true;
      cancel(warmUp);
      cancel(pendingPublish);
      cancel(pendingProjectChecks);
      cancel(pendingReview);
      flushCacheSave();
      for (const pending of [pendingUpdates, pendingValidations, pendingPropertyReads]) {
        for (const timer of pending.values()) cancel(timer);
        pending.clear();
      }
      // Background work can start more of itself (the warm-up starts the project checks).
      while (background.size) await Promise.allSettled([...background]);
    },
    idle() {
      return new Promise<void>((resolve) => {
        idleWaiters.push(resolve);
        settle();
      });
    },
  };
}
