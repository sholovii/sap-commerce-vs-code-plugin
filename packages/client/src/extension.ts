import path from 'node:path';
import * as vscode from 'vscode';
import { LanguageClient, TransportKind, type LanguageClientOptions, type ServerOptions } from 'vscode-languageclient/node';
import { detectLayouts, findLayoutsInFolder, MARKER_GLOB, type HybrisLayout } from '@vscode-hybris/core';
import {
  XML_LANGUAGES,
  COMPILED_BEAN_CLASS_REQUEST,
  EXTENSIONS_REQUEST,
  IMPEX_COLUMN_REQUEST,
  IMPEX_ROW_QUERY_REQUEST,
  declarationLink,
  JAVA_HOVER_LINKS_REQUEST,
  PROJECTS_CHANGED,
  SERVER_INFO_REQUEST,
  SERVER_NAME,
  TESTS_REQUEST,
  TYPES_REQUEST,
  type ExtensionListEntry,
  type ImpexColumnParams,
  type InitializationOptions,
  type ProjectSummary,
  type ServerInfo,
} from '@vscode-hybris/server/protocol';
import { ANT_TASK_TYPE, AntTaskProvider } from './antTasks';
import { ExtensionsTree } from './extensionsTree';
import { attachDebugger } from './attachDebugger';
import { findType } from './findType';
import { classNameAt, findClassWithJava, redHatJavaAnswers, registerJavaHoverLinks } from './javaExtension';
import { downloadLibrarySources, type LibrarySourcesOptions } from './librarySources';
import { setUpJavaNavigation, watchJavaNavigation, type JavaNavigationStatus, type JavaSetupOptions } from './javaSetup';
import type { JavaNavigationState } from './javaSetupOffer';
import { goToTestOrClass, runChangedTests } from './tests/testCommands';
import { SapCommerceTests } from './tests/testController';
import { registerWelcome } from './welcome';
import { registerJarDocuments } from './jarDocuments';
import { registerMcpServer, type McpOffer } from './mcpProvider';
import { showItemTypeHierarchy } from './typeHierarchy';
import { registerTypeSystemReview } from './typeSystemReview';
import { registerProcessFlows, type ProcessFlows } from './processFlow';
import { definitionFromWorkingCopy, hoverFromWorkingCopy, workingFileOf } from './workingCopy';
import { registerXmlLanguages } from './xmlLanguages';
import { connectSchemas, connectWidgetsSchema, type WidgetsSchema } from './xmlSchemas';

const SHOW_SERVER_INFO = 'hybris.showServerInfo';

/** What `activate` returns. Used by the extension tests and, later, by other extensions. */
export interface HybrisExtensionApi {
  readonly layouts: readonly HybrisLayout[];
  readonly statusBarText: string;
  /** Milliseconds from activation until the language server was ready. */
  readonly startupMs: number;
  serverInfo(): Promise<ServerInfo>;
  /** Top-level labels of the extensions tree, for tests. */
  extensionTreeLabels(): string[];
  /** The loaded extensions of every installation, for tests. */
  extensions(): Promise<ExtensionListEntry[]>;
  /** Resolves to the number of schemas given to Red Hat XML once it's active (0 without it). */
  readonly schemaAssociations: Promise<number>;
  /** What widgets files got: associations and the catalog, once the server has found the Backoffice (none without it). */
  readonly widgetsSchema: Promise<WidgetsSchema>;
  /** The Test Explorer integration, for tests. */
  readonly tests: SapCommerceTests;
  /** The state of Java navigation as the status bar shows it, worked out now; for tests. */
  javaNavigationState(): Promise<JavaNavigationState | 'no-platform'>;
  /** Runs Review Type System Changes and returns the page it shows; for tests. */
  reviewTypeSystemChanges(): Promise<vscode.TextDocument | undefined>;
  /** The views of Show Process Flow; for tests. */
  processFlows: ProcessFlows;
  /** The MCP server offered to VS Code's agent mode; for tests. */
  readonly mcp: McpOffer;
}

let client: LanguageClient | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<HybrisExtensionApi> {
  const started = Date.now();
  const layouts = await findLayouts();
  void vscode.commands.executeCommand('setContext', 'hybris.active', layouts.length > 0);
  const schemaAssociations = connectSchemas(layouts, context);
  if (layouts.length > 0) registerXmlLanguages(context);
  registerJarDocuments(context);
  if (layouts.length > 0) registerWelcome(context);
  // Before the language server starts: VS Code may ask for the MCP servers at once.
  const mcp = registerMcpServer(context, layouts);
  const languageClient = createClient(context, layouts);
  client = languageClient;
  // Its checks ask the language server, which starts below; they wait for it.
  const java: JavaNavigationStatus | undefined = layouts.length > 0 ? watchJavaNavigation(layouts, context, languageClient) : undefined;

  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  statusBar.name = 'SAP Commerce';
  statusBar.text = '$(sync~spin) SAP Commerce';
  statusBar.tooltip = 'Starting the SAP Commerce language server';
  statusBar.command = SHOW_SERVER_INFO;
  statusBar.show();
  context.subscriptions.push(statusBar);

  const serverInfo = () => languageClient.sendRequest(SERVER_INFO_REQUEST);
  const tree = new ExtensionsTree(() => languageClient.sendRequest(EXTENSIONS_REQUEST));
  const tests = new SapCommerceTests(() => languageClient.sendRequest(TESTS_REQUEST));
  context.subscriptions.push(tests);
  const review = registerTypeSystemReview(context, languageClient);
  const processFlows = registerProcessFlows(context, languageClient);

  context.subscriptions.push(
    vscode.window.createTreeView('hybris.extensions', { treeDataProvider: tree, showCollapseAll: true }),
    vscode.commands.registerCommand('hybris.extensions.refresh', async () => {
      await tree.refresh();
      java?.check(true, 0);
    }),
    vscode.commands.registerCommand('hybris.findType', () =>
      findType(() => languageClient.sendRequest(TYPES_REQUEST)),
    ),
    vscode.commands.registerCommand('hybris.showLocations', showLocations),
    vscode.commands.registerCommand('hybris.attachDebugger', () => attachDebugger(layouts)),
    vscode.commands.registerCommand('hybris.tests.runChanged', () => runChangedTests(languageClient, tests)),
    vscode.commands.registerCommand('hybris.tests.goToTestOrClass', (options?: { uri?: vscode.Uri; choose?: string } | vscode.Uri) =>
      goToTestOrClass(languageClient, options instanceof vscode.Uri ? { uri: options } : (options ?? {})),
    ),
    vscode.commands.registerCommand('hybris.impex.rowToFlexibleSearch', () => openRowQuery(languageClient)),
    vscode.commands.registerCommand('hybris.impex.moveColumnLeft', () => editColumn(languageClient, 'moveLeft')),
    vscode.commands.registerCommand('hybris.impex.moveColumnRight', () => editColumn(languageClient, 'moveRight')),
    vscode.commands.registerCommand('hybris.impex.insertColumn', () => editColumn(languageClient, 'insert')),
    vscode.commands.registerCommand('hybris.impex.removeColumn', () => editColumn(languageClient, 'remove')),
    vscode.commands.registerCommand('hybris.java.setUp', async (options?: JavaSetupOptions) => {
      const done = await setUpJavaNavigation(layouts, context, languageClient, options);
      await java?.update();
      return done;
    }),
    vscode.commands.registerCommand('hybris.java.downloadSources', (options?: LibrarySourcesOptions) => downloadLibrarySources(layouts, context, languageClient, options)),
    vscode.commands.registerCommand('hybris.java.goToDeclaration', () => goToDeclaration(languageClient)),
    vscode.commands.registerCommand('hybris.java.showItemTypeHierarchy', () => showItemTypeHierarchy(languageClient)),
    vscode.tasks.registerTaskProvider(ANT_TASK_TYPE, new AntTaskProvider(layouts)),
    vscode.commands.registerCommand('hybris.checks.set', setCheck),
    vscode.commands.registerCommand('hybris.checks.configure', configureCheck),
    vscode.commands.registerCommand('hybris.review.typeSystemChanges', () => review.show()),
    vscode.commands.registerCommand('hybris.checks.open', () => vscode.commands.executeCommand('workbench.action.openSettings', 'hybris.checks')),
    vscode.commands.registerCommand(SHOW_SERVER_INFO, async () => {
      const info = await serverInfo();
      const found =
        info.projects.map((p) => `${p.extensionCount} extensions loaded in ${p.hybrisDir}${reviewText(p)}`).join('; ') ||
        'no installation found';
      void vscode.window.showInformationMessage(`${info.name} ${info.version}: ${found}`);
    }),
  );

  // Red Hat Java gets plain commands; what a link opens is for goToDeclaration.
  registerJavaHoverLinks(context, (params, token) =>
    languageClient.sendRequest(JAVA_HOVER_LINKS_REQUEST, params, token).then((links) => (links ?? []).map(({ title, command, arguments: args }) => ({ title, command, ...(args ? { arguments: args } : {}) }))),
  );

  let widgetsSchema: Promise<WidgetsSchema> = Promise.resolve({ associations: 0 });
  try {
    await languageClient.start();
    context.subscriptions.push(
      languageClient.onNotification(PROJECTS_CHANGED, async () => {
        await tree.refresh();
        // Extensions came or went: the Java classpath may be out of date.
        java?.check(true);
        statusBar.tooltip = describeProjects((await serverInfo()).projects);
      }),
    );
    const info = await serverInfo();
    // The widgets schema is in the Backoffice's cockpit jar: the server knows where the extension is.
    widgetsSchema = languageClient
      .sendRequest(EXTENSIONS_REQUEST)
      .then((extensions) => connectWidgetsSchema(extensions.filter((e) => e.name === 'backoffice').map((e) => e.dir), context))
      .catch(() => ({ associations: 0 }));
    await tree.refresh();
    await tests.refresh();
    statusBar.text = '$(database) SAP Commerce';
    statusBar.tooltip = describeProjects(info.projects);
  } catch (error) {
    statusBar.text = '$(warning) SAP Commerce';
    statusBar.tooltip = `The language server didn't start: ${String(error)}`;
  }

  const startupMs = Date.now() - started;
  return {
    layouts,
    get statusBarText() {
      return statusBar.text;
    },
    startupMs,
    serverInfo,
    extensionTreeLabels: () => tree.rootLabels(),
    javaNavigationState: async () => (await java?.update()) ?? 'no-platform',
    reviewTypeSystemChanges: () => review.show(),
    processFlows,
    extensions: () => languageClient.sendRequest(EXTENSIONS_REQUEST),
    schemaAssociations,
    widgetsSchema,
    tests,
    mcp,
  };
}

export async function deactivate(): Promise<void> {
  await client?.stop();
  client = undefined;
}

function createClient(context: vscode.ExtensionContext, layouts: HybrisLayout[]): LanguageClient {
  const serverModule = context.asAbsolutePath(path.join('dist', 'server.js'));
  const serverOptions: ServerOptions = {
    run: { module: serverModule, transport: TransportKind.ipc },
    debug: {
      module: serverModule,
      transport: TransportKind.ipc,
      options: { execArgv: ['--nolazy', '--inspect=6009'] },
    },
  };
  const initializationOptions: InitializationOptions = {
    layouts,
    workspaceFolders: (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath),
    checks: vscode.workspace.getConfiguration('hybris').get('checks'),
    impexFormat: vscode.workspace.getConfiguration('hybris.impex').get('format'),
    injectedBeanLens: vscode.workspace.getConfiguration('hybris.java').get<boolean>('injectedBeanLens') ?? true,
    // HYBRIS_OPT_CONFIG_DIR: the optional config folder's properties.
    testEnvironment: vscode.workspace.getConfiguration('hybris.tests').get('environment'),
    // git runs only in a trusted workspace (its config can name commands); trust granted later is sent then.
    review: { trusted: vscode.workspace.isTrusted, baseBranch: vscode.workspace.getConfiguration('hybris.review').get<string>('baseBranch') ?? '' },
  };
  if (context.storageUri) initializationOptions.storageDir = context.storageUri.fsPath;
  const clientOptions: LanguageClientOptions = {
    // No scheme filter, so features also work in diff and PR views.
    documentSelector: [
      ...XML_LANGUAGES.map((language) => ({ language })),
      { language: 'java' },
      { language: 'impex' },
      { language: 'flexiblesearch' },
      { language: 'polyglotquery' },
      // Queries in the strings of Groovy scripts and tests (VS Code's own Groovy support is a grammar only).
      { language: 'groovy' },
      // Configuration properties, and the links on the Spring files project.properties names.
      // Red Hat Java gives .properties files a language of its own.
      { language: 'properties' },
      { language: 'java-properties' },
    ],
    initializationOptions,
    synchronize: {
      // Changes of the check settings go to the server, which publishes the problems again; of the
      // test environment too, for the optional config folder in HYBRIS_OPT_CONFIG_DIR; of the
      // injected beans' lenses, which the server asks the editor to show again. A section, not
      // the setting's key: the client leaves out a key whose value is false.
      configurationSection: ['hybris.checks', 'hybris.impex.format', 'hybris.tests', 'hybris.review', 'hybris.java'],
      fileEvents: [
        vscode.workspace.createFileSystemWatcher('**/*.{xml,properties,impex,fxs,flexsearch,pgq,groovy}'),
        // Generated classes, and classes component scans find.
        vscode.workspace.createFileSystemWatcher('**/*.java'),
      ],
    },
    middleware: {
      // A class with no source in the project may be in a jar: ask the Java extension, if it
      // runs. Also for a bean name whose bean is such a class.
      provideDefinition: async (document, position, token, next) => {
        // A read-only view (Git's index or HEAD): the working copy's definition, Red Hat Java's too.
        const fromWorkingCopy = await definitionFromWorkingCopy(document, position);
        if (fromWorkingCopy) return fromWorkingCopy;
        if (redHatJavaAnswers(document, position)) return null;
        const result = await next(document, position, token);
        if (Array.isArray(result) ? result.length : result) return result;
        const className =
          ((XML_LANGUAGES as readonly string[]).includes(document.languageId) ? classNameAt(document, position) : undefined) ??
          (await client?.sendRequest(COMPILED_BEAN_CLASS_REQUEST, { textDocument: { uri: document.uri.toString() }, position }).catch(() => null)) ??
          undefined;
        return (className && (await findClassWithJava(className))) || result;
      },
      // Where Red Hat Java has its own hover, it carries our links (registerJavaHoverLinks).
      provideHover: async (document, position, token, next) => {
        if (workingFileOf(document)) return (await hoverFromWorkingCopy(document, position)) ?? next(document, position, token);
        return redHatJavaAnswers(document, position) ? null : next(document, position, token);
      },
    },
  };
  return new LanguageClient('hybris', SERVER_NAME, serverOptions, clientOptions);
}

/** Writes a check's setting: in the workspace settings when a folder is open, else the user's. */
async function setCheck(key: string, value: string): Promise<void> {
  const target = vscode.workspace.workspaceFolders?.length ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration().update(key, value, target);
}

/** Lets the user pick a check's severity. */
async function configureCheck(key: string): Promise<void> {
  const current = vscode.workspace.getConfiguration().get<string>(key) ?? 'default';
  const choices: { label: string; value: string; description?: string }[] = [
    { label: "The check's own severity", value: 'default' },
    { label: 'Error', value: 'error' },
    { label: 'Warning', value: 'warning' },
    { label: 'Information', value: 'information' },
    { label: 'Hint', value: 'hint' },
    { label: 'Off', value: 'off' },
  ].map((c) => (c.value === current ? { ...c, description: 'now' } : c));
  const picked = await vscode.window.showQuickPick(choices, { title: key, placeHolder: 'Severity of this check' });
  if (picked) await setCheck(key, picked.value);
}

/** From a Model class, enum or DTO under the cursor in Java, to where items.xml or beans.xml declares it. */
async function goToDeclaration(languageClient: LanguageClient): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const commands = await languageClient.sendRequest(JAVA_HOVER_LINKS_REQUEST, {
    textDocument: { uri: editor.document.uri.toString() },
    position: editor.selection.active,
  });
  const command = declarationLink(commands ?? []);
  if (!command) {
    void vscode.window.showInformationMessage('The name under the cursor is no Model class, generated enum or DTO bean.');
    return;
  }
  await vscode.commands.executeCommand(command.command, ...(command.arguments ?? []));
}

/** Opens one location, or shows several in a peek view. Arguments come from the server as JSON. */
async function showLocations(uri: string, position: { line: number; character: number }, locations: { uri: string; range: { start: { line: number; character: number }; end: { line: number; character: number } } }[]) {
  const toRange = (r: (typeof locations)[number]['range']) => new vscode.Range(r.start.line, r.start.character, r.end.line, r.end.character);
  if (locations.length === 1) {
    await vscode.window.showTextDocument(vscode.Uri.parse(locations[0]!.uri), { selection: toRange(locations[0]!.range) });
    return;
  }
  await vscode.commands.executeCommand(
    'editor.action.showReferences',
    vscode.Uri.parse(uri),
    new vscode.Position(position.line, position.character),
    locations.map((l) => new vscode.Location(vscode.Uri.parse(l.uri), toRange(l.range))),
  );
}

/** Opens the FlexibleSearch query for the ImpEx data row under the cursor, next to the ImpEx file. */
async function openRowQuery(languageClient: LanguageClient): Promise<vscode.TextDocument | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'impex') return undefined;
  const result = await languageClient.sendRequest(IMPEX_ROW_QUERY_REQUEST, {
    textDocument: { uri: editor.document.uri.toString() },
    position: editor.selection.active,
  });
  if (!result) {
    void vscode.window.showInformationMessage('Put the cursor on an ImpEx data row to build its FlexibleSearch query.');
    return undefined;
  }
  // No comment line: the query should paste as it is into the hAC FlexibleSearch console.
  const document = await vscode.workspace.openTextDocument({ language: 'flexiblesearch', content: `${result.query}\n` });
  await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preview: true });
  return document;
}

/**
 * A column command on the ImpEx block under the cursor, as one undo step; the cursor follows the
 * column. Says why when the server doesn't do it. Returns whether the text changed, or the reason.
 */
async function editColumn(languageClient: LanguageClient, command: ImpexColumnParams['command']): Promise<boolean | string> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'impex') return false;
  const { document } = editor;
  const version = document.version;
  const answer = await languageClient.sendRequest(IMPEX_COLUMN_REQUEST, { textDocument: { uri: document.uri.toString() }, position: editor.selection.active, command });
  if (!answer) return false;
  if ('refused' in answer) {
    void vscode.window.showInformationMessage(answer.refused);
    return answer.refused;
  }
  // Typed into meanwhile: the edits are for the text before.
  if (document.version !== version) return false;
  const done = await editor.edit((builder) => {
    for (const edit of answer.edits) builder.replace(new vscode.Range(edit.range.start.line, edit.range.start.character, edit.range.end.line, edit.range.end.character), edit.newText);
  });
  if (!done) return false;
  const cursor = new vscode.Position(answer.cursor.line, answer.cursor.character);
  editor.selection = new vscode.Selection(cursor, cursor);
  editor.revealRange(new vscode.Range(cursor, cursor));
  return answer.edits.length > 0;
}

/** Checks the usual folders first; searches the whole workspace only if that finds nothing. */
async function findLayouts(): Promise<HybrisLayout[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const direct = folders.flatMap((f) => (f.uri.scheme === 'file' ? findLayoutsInFolder(f.uri.fsPath) : []));
  if (direct.length > 0) return direct;
  const markers = await vscode.workspace.findFiles(MARKER_GLOB, '**/node_modules/**');
  return detectLayouts(markers.map((uri) => uri.fsPath));
}

/** The review against the base branch, for the server info. */
function reviewText(project: ProjectSummary): string {
  const review = project.review;
  if (!review) return '';
  if (review.state === 'off') return ` (type system review off: ${review.reason})`;
  if (review.state === 'reading') return ' (type system review: reading the base branch)';
  return ` (type system review against ${review.ref}: ${review.changedItemsFiles} items.xml files changed)`;
}

function describeProjects(projects: readonly ProjectSummary[]): string {
  if (projects.length === 0) return 'SAP Commerce: no installation found in this workspace';
  return projects
    .map((p) => {
      const platform = p.platformInstalled ? '' : ' (platform not installed)';
      const problems = p.problemCount > 0 ? `\n${p.problemCount} configuration problem(s), see the Problems panel` : '';
      return (
        `SAP Commerce at ${p.hybrisDir}${platform}\n` +
        `${p.extensionCount} extensions loaded (${p.byArea.custom} custom), found in ${p.durationMs} ms${problems}`
      );
    })
    .join('\n\n');
}
