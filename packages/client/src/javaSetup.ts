// SAP Commerce: Set Up Java Navigation. Gives Red Hat Java the project's classpath as an
// "unmanaged folder", so SAP's classes in jars resolve: our extensions' sources, SAP's jars, and
// SAP's module class folders packed into jars in this extension's storage (not the project).
// Points Red Hat Java at a JDK of the platform's Java version when it finds one. With Test
// Runner for Java installed, also a test configuration for SAP's unit tests. Writes
// workspace settings only after the user agrees, offers the setup once when the first Java file
// opens, and an update when the classpath changes. The settings hold paths of this machine: when
// they'd land in a .vscode/settings.json that git doesn't ignore, it offers to exclude the file
// in this clone.
// The language server, which has the project model, works out the classpath, checks whether the
// packed jars are current and packs them (server/src/javaSetup.ts), so none of it blocks the
// extension host; this side asks the user, writes the settings and keeps the status bar.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import * as vscode from 'vscode';
import { WorkDoneProgress, type LanguageClient } from 'vscode-languageclient/node';
import { jdkVersion, platformJavaVersion, javaRuntimes, javaSettings, javaTestSettings, type HybrisLayout } from '@vscode-hybris/core';
import { JAVA_CLASSPATH_CURRENT_REQUEST, JAVA_CLASSPATH_REQUEST, JAVA_PACK_REQUEST, type JavaPackAnswer } from '@vscode-hybris/server/protocol';
import { javaNavigationState, shouldOfferJavaSetup, type JavaNavigationState } from './javaSetupOffer';
import { BUNDLE_COPIES_KEY, downloadedLibrarySources, offerLibrarySources } from './librarySources';
import { excludeSettings, settingsInGit } from './settingsInGit';

/** What the Java setup asks the language server. */
export type JavaServer = Pick<LanguageClient, 'sendRequest' | 'onProgress'>;

const RED_HAT_JAVA = 'redhat.java';
const TEST_RUNNER = 'vscjava.vscode-java-test';
const FINGERPRINT_KEY = 'hybris.java.classpathFingerprint';
const OFFERED_KEY = 'hybris.java.setupOffered';

/** Where the setup packs an installation's class folders: one folder per installation, in this workspace's storage. */
function placeFor(layout: HybrisLayout, context: vscode.ExtensionContext): { folder: vscode.WorkspaceFolder; jarDir: string } | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
  if (!folder || !context.storageUri) return undefined;
  return { folder, jarDir: path.join(context.storageUri.fsPath, 'classpath', path.basename(path.dirname(layout.hybrisDir)) || 'hybris') };
}

const NOT_LOADED = (layout: HybrisLayout) => `The SAP Commerce language server hasn't loaded the installation in ${layout.hybrisDir}: set up Java navigation once it has.`;

/** The pack, on the server, with its "n of m" in the progress notification. */
async function pack(server: JavaServer, layout: HybrisLayout, jarDir: string): Promise<JavaPackAnswer | null> {
  return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Packing SAP module classes into jars…' }, async (progress) => {
    const workDoneToken = randomUUID();
    let percentage = 0;
    const listener = server.onProgress(WorkDoneProgress.type, workDoneToken, (value) => {
      if (value.kind !== 'report') return;
      progress.report({ message: value.message, increment: (value.percentage ?? percentage) - percentage });
      percentage = value.percentage ?? percentage;
    });
    try {
      return await server.sendRequest(JAVA_PACK_REQUEST, { hybrisDir: layout.hybrisDir, jarDir, workDoneToken });
    } finally {
      listener.dispose();
    }
  });
}

/**
 * A JDK of the platform's Java version: the one in hybris.tests.javaHome (which ant runs with),
 * a runtime Red Hat Java was given, or JAVA_HOME. Without a known version, javaHome only.
 */
function findJdk(version: number | undefined, folder: vscode.WorkspaceFolder, runtimes: unknown): { home: string; version: number } | undefined {
  const javaHome = vscode.workspace.getConfiguration('hybris.tests', folder.uri).get<string>('javaHome')?.replaceAll('${workspaceFolder}', folder.uri.fsPath) || undefined;
  const known = Array.isArray(runtimes) ? runtimes.map((r: unknown) => (r && typeof r === 'object' ? (r as { path?: unknown }).path : undefined)) : [];
  const candidates = [javaHome, ...known, process.env.JAVA_HOME].filter((h): h is string => typeof h === 'string' && h.length > 0);
  for (const home of candidates) {
    const found = jdkVersion(home);
    if (found && (version === undefined ? home === javaHome : found === version)) return { home, version: found };
  }
  return undefined;
}

/** For tests: skip the questions. From the command palette, both are asked. */
export interface JavaSetupOptions {
  confirm?: boolean;
  restart?: boolean;
  /** With confirm false: keep .vscode/settings.json out of git, as the dialog's first button does. */
  keepOutOfGit?: boolean;
}

export async function setUpJavaNavigation(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext, server: JavaServer, options: JavaSetupOptions = {}): Promise<boolean> {
  if (!vscode.extensions.getExtension(RED_HAT_JAVA)) {
    const show = await vscode.window.showWarningMessage(
      'Java navigation into SAP classes works through the Language Support for Java extension by Red Hat, which isn\'t installed.',
      'Show the Extension',
    );
    if (show) await vscode.commands.executeCommand('workbench.extensions.search', RED_HAT_JAVA);
    return false;
  }
  const layout = layouts.find((l) => l.platformDir) ?? layouts[0];
  if (!layout) return false;
  const place = placeFor(layout, context);
  if (!place) {
    void vscode.window.showWarningMessage('Open the folder that holds the SAP Commerce installation to set up Java navigation.');
    return false;
  }
  const plan = await server.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir: layout.hybrisDir });
  if (!plan) {
    void vscode.window.showWarningMessage(NOT_LOADED(layout));
    return false;
  }
  const { classpath, bundles } = plan;
  const bundleLine = bundles.length
    ? `• ${bundles.length} ${bundles.length === 1 ? 'jar' : 'jars'} that bundle other libraries' classes (${bundles.map((b) => path.basename(b)).join(', ')}), listed as copies without them, so those classes open from the libraries' own jars\n`
    : '';
  const noPlatform = layout.platformDir ? '' : ' The platform isn\'t on disk, so SAP\'s classes won\'t resolve until it is.';
  const config = vscode.workspace.getConfiguration('java', place.folder.uri);
  const testRunner = !!vscode.extensions.getExtension(TEST_RUNNER);
  // A workspace value replaces the user's own, so theirs are carried over.
  const userValue = (key: string) => config.inspect(key)?.workspaceValue ?? config.inspect(key)?.globalValue;
  const required = layout.platformDir ? platformJavaVersion(layout.platformDir) : undefined;
  const jdk = findJdk(required, place.folder, userValue('configuration.runtimes'));
  const jdkLine = jdk
    ? `• Java ${jdk.version} from ${jdk.home} to compile and run tests with\n`
    : required
      ? `• no JDK ${required} found, which this platform is built for: set hybris.tests.javaHome to one and run this again\n`
      : '';
  // A folder opened on its own keeps workspace settings in .vscode/settings.json, which may be in git.
  const inGit = vscode.workspace.workspaceFile ? 'none' : settingsInGit(place.folder.uri.fsPath);
  const gitLine =
    inGit === 'untracked'
      ? `\nThey go into .vscode/settings.json, which git doesn't ignore in this project, and hold paths of this machine. "Write and Keep Out of Git" adds the file to .git/info/exclude of this clone (the project's .gitignore stays as it is).\n`
      : inGit === 'tracked'
        ? `\nThey go into .vscode/settings.json, which this project has in git: the setup changes a shared file. Don't commit these settings; or open the folder through a .code-workspace file of your own, which keeps them there.\n`
        : '';
  const keep = 'Write and Keep Out of Git';
  const write = 'Write Settings';
  const buttons = inGit === 'untracked' ? [keep, write] : [write];
  const answer = options.confirm === false ? (options.keepOutOfGit ? keep : write) : await vscode.window.showInformationMessage(
    'Set up Java navigation for SAP Commerce?',
    {
      modal: true,
      detail:
        `This writes Java settings to the workspace settings:\n\n` +
        `• ${classpath.sourceFolders.length} source folders of your extensions, and ${classpath.sapSourceFolders.length} of SAP's web code that storefronts compile\n` +
        `• ${classpath.jars.length + classpath.classFolders.length} SAP libraries, ${classpath.classFolders.length} of them packed from module class folders into jars in this extension's storage\n` +
        bundleLine +
        `• import of SAP's Eclipse projects, Gradle and Maven turned off for the hybris folder\n` +
        `• SAP's media store (hybris/data/media) and log files left out of what Red Hat Java keeps track of\n` +
        `• at least 4 GB of memory for the Java language server\n` +
        jdkLine +
        (testRunner ? `• a Test Runner for Java configuration for unit tests, run in the platform folder\n` : '') +
        `\n` +
        `Red Hat Java then needs a restart to read them.${noPlatform}\n` +
        gitLine,
    },
    ...buttons,
  );
  if (answer !== write && answer !== keep) return false;

  const result = await pack(server, layout, place.jarDir);
  if (!result) {
    void vscode.window.showWarningMessage(NOT_LOADED(layout));
    return false;
  }
  // The classpath that was packed: the one the question showed, unless the project was loaded again meanwhile.
  const packedClasspath = result.classpath;
  const { settings, skippedSourceFolders } = javaSettings({
    workspaceFolder: place.folder.uri.fsPath,
    classpath: packedClasspath,
    packed: result.packed,
    exclusions: config.get<string[]>('import.exclusions'),
    vmArgs: config.get<string>('jdt.ls.vmargs') ?? undefined,
    resourceFilters: config.get<string[]>('project.resourceFilters'),
    // Sources downloaded before (Download Library Sources) stay attached.
    librarySources: downloadedLibrarySources(context, packedClasspath.jars),
    replacedJars: result.replaced,
  });
  if (jdk) settings['java.configuration.runtimes'] = javaRuntimes(jdk.home, jdk.version, userValue('configuration.runtimes'));
  if (testRunner) {
    const defaultConfig = userValue('test.defaultConfig');
    Object.assign(
      settings,
      javaTestSettings({
        platformDir: layout.platformDir,
        classpath: packedClasspath,
        existing: userValue('test.config'),
        defaultConfig: typeof defaultConfig === 'string' ? defaultConfig : undefined,
      }),
    );
  }
  for (const [key, value] of Object.entries(settings)) {
    await vscode.workspace.getConfiguration(undefined, place.folder.uri).update(key, value, vscode.ConfigurationTarget.Workspace);
  }
  await context.workspaceState.update(FINGERPRINT_KEY, result.fingerprint);
  await context.workspaceState.update(BUNDLE_COPIES_KEY, Object.entries(result.replaced));
  const excluded = answer === keep && inGit === 'untracked' ? excludeSettings(place.folder.uri.fsPath) : undefined;

  const skipped =
    (excluded ? ' .vscode/settings.json is kept out of git in this clone (.git/info/exclude).' : '') +
    (skippedSourceFolders.length ? ` ${skippedSourceFolders.length} source folders outside the workspace folder were left out.` : '') +
    (!jdk && required ? ` No JDK ${required} found: Red Hat Java compiles with the Java it runs on, and unit tests that mock classes may fail.` : '');
  if (options.confirm !== false) void offerLibrarySources(layouts, context, server, packedClasspath.jars);
  if (options.restart === false) return true;
  const restart = await vscode.window.showInformationMessage(
    `Java settings written (${result.written} jars packed).${skipped} Restart Red Hat Java now so it imports the classpath?`,
    'Restart Java',
  );
  if (restart) await vscode.commands.executeCommand('java.clean.workspace');
  return true;
}

const STATUS: Record<JavaNavigationState, { text: string; tooltip: string }> = {
  'no-red-hat-java': {
    text: '$(circle-slash) SAP Java',
    tooltip: "Java navigation into SAP's classes works through Language Support for Java by Red Hat, which isn't installed. Click for more.",
  },
  'not-set-up': {
    text: '$(warning) SAP Java',
    tooltip: "Java navigation into SAP's classes isn't set up: Red Hat Java opens the project's Java files as non-project files. Click to set it up.",
  },
  'set-up-by-hand': {
    text: '$(check) SAP Java',
    tooltip: 'The workspace has Java settings this extension didn\'t write. Click to set up Java navigation for SAP Commerce.',
  },
  'set-up': {
    text: '$(check) SAP Java',
    tooltip: "Java navigation into SAP's classes is set up. Click to run the setup again.",
  },
  'out-of-date': {
    text: '$(sync) SAP Java',
    tooltip: 'The Java classpath for SAP Commerce is out of date: extensions, the platform or their classes changed. Click to update it.',
  },
};

/**
 * The state of Java navigation in the status bar, worked out again whenever something it depends
 * on may have changed: the extension list (localextensions.xml, an extension added or removed),
 * the platform's version (build.number), the Java settings. When the classpath is out of date,
 * offers the update once per change.
 */
export class JavaNavigationStatus implements vscode.Disposable {
  state: JavaNavigationState | undefined;
  private readonly item = vscode.window.createStatusBarItem('hybris.java', vscode.StatusBarAlignment.Left, 9);
  private readonly disposables: vscode.Disposable[] = [this.item];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private offeredFor: string | undefined;

  constructor(
    private readonly layouts: readonly HybrisLayout[],
    private readonly context: vscode.ExtensionContext,
    private readonly server: JavaServer,
  ) {
    this.item.name = 'SAP Commerce Java navigation';
    this.item.command = 'hybris.java.setUp';
    const versions = vscode.workspace.createFileSystemWatcher('**/bin/platform/build.number');
    this.disposables.push(
      versions,
      versions.onDidChange(() => this.check(true)),
      versions.onDidCreate(() => this.check(true)),
      vscode.workspace.onDidChangeConfiguration((e) => (e.affectsConfiguration('java.project') ? this.check(false) : undefined)),
      vscode.extensions.onDidChange(() => this.check(false)),
    );
  }

  /** Works the state out again after `delayMs` (changes come in a row); with `offerUpdate`, offers the update if it's out of date. */
  check(offerUpdate: boolean, delayMs = 2000): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.update(offerUpdate), delayMs);
  }

  /** The state now, worked out at once. */
  async update(offerUpdate = false): Promise<JavaNavigationState | undefined> {
    const layout = this.layouts.find((l) => l.platformDir);
    if (!layout) {
      this.item.hide();
      return undefined;
    }
    const fingerprint = this.context.workspaceState.get<string>(FINGERPRINT_KEY);
    let currentFingerprint: string | undefined;
    let jarsCurrent = true;
    if (fingerprint) {
      const place = placeFor(layout, this.context);
      if (!place) return this.state;
      const copies = this.context.workspaceState.get<[string, string][]>(BUNDLE_COPIES_KEY) ?? [];
      // Not answered (the server didn't start, or hasn't the installation): the state stays as it was.
      const now = await this.server.sendRequest(JAVA_CLASSPATH_CURRENT_REQUEST, { hybrisDir: layout.hybrisDir, jarDir: place.jarDir, copies }).catch(() => null);
      if (!now) return this.state;
      currentFingerprint = now.fingerprint;
      jarsCurrent = now.jarsCurrent;
    }
    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
    const sourcePaths = folder && vscode.workspace.getConfiguration('java', folder.uri).inspect('project.sourcePaths');
    const state = javaNavigationState({
      redHatJava: Boolean(vscode.extensions.getExtension(RED_HAT_JAVA)),
      fingerprint,
      currentFingerprint,
      jarsCurrent,
      sourcePathsSet: Boolean(sourcePaths?.workspaceValue ?? sourcePaths?.workspaceFolderValue),
    });
    this.state = state;
    this.item.text = STATUS[state].text;
    this.item.tooltip = STATUS[state].tooltip;
    this.item.show();
    if (state === 'out-of-date' && offerUpdate && currentFingerprint !== this.offeredFor) {
      this.offeredFor = currentFingerprint;
      const answer = await vscode.window.showInformationMessage('The Java classpath for SAP Commerce is out of date: extensions, the platform or their classes changed.', 'Update');
      if (answer) await vscode.commands.executeCommand('hybris.java.setUp');
    }
    return state;
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const d of this.disposables) d.dispose();
  }
}

/**
 * Java navigation at activation: the status bar item, a check of the classpath off the startup
 * path, and before any setup the one-time offer.
 */
export function watchJavaNavigation(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext, server: JavaServer): JavaNavigationStatus {
  const status = new JavaNavigationStatus(layouts, context, server);
  context.subscriptions.push(status);
  const layout = layouts.find((l) => l.platformDir) ?? layouts[0];
  if (layout && !context.workspaceState.get<string>(FINGERPRINT_KEY)) offerSetup(layouts, layout, context, server);
  status.check(true, 5000);
  return status;
}

/**
 * Before any setup, Java files open as "non-project files" in Red Hat Java and nothing says why:
 * offers the setup once per workspace, when the first Java file opens.
 */
function offerSetup(layouts: readonly HybrisLayout[], layout: HybrisLayout, context: vscode.ExtensionContext, server: JavaServer): void {
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
  const sourcePaths = folder && vscode.workspace.getConfiguration('java', folder.uri).inspect('project.sourcePaths');
  const offer = shouldOfferJavaSetup({
    redHatJava: Boolean(vscode.extensions.getExtension(RED_HAT_JAVA)),
    platformOnDisk: Boolean(layout.platformDir),
    offeredBefore: Boolean(context.workspaceState.get(OFFERED_KEY)),
    setUpBefore: false,
    sourcePathsSet: Boolean(sourcePaths?.workspaceValue ?? sourcePaths?.workspaceFolderValue),
  });
  if (!folder || !offer) return;
  const ask = async () => {
    if (context.workspaceState.get(OFFERED_KEY)) return;
    await context.workspaceState.update(OFFERED_KEY, true);
    const answer = await vscode.window.showInformationMessage(
      "Java files here aren't part of a Java project yet, so Go to Definition can't reach SAP's classes. Set up Java navigation for SAP Commerce?",
      'Set Up',
      'Not Now',
    );
    if (answer === 'Set Up') await setUpJavaNavigation(layouts, context, server);
  };
  const isJava = (d: vscode.TextDocument) => d.languageId === 'java';
  if (vscode.workspace.textDocuments.some(isJava)) {
    void ask();
    return;
  }
  const listener = vscode.workspace.onDidOpenTextDocument((d) => {
    if (!isJava(d)) return;
    listener.dispose();
    void ask();
  });
  context.subscriptions.push(listener);
}
