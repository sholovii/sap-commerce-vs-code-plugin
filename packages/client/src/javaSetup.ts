// SAP Commerce: Set Up Java Navigation. Gives Red Hat Java the project's classpath as an
// "unmanaged folder", so SAP's classes in jars resolve: our extensions' sources, SAP's jars, and
// SAP's module class folders packed into jars in this extension's storage (not the project).
// Points Red Hat Java at a JDK of the platform's Java version when it finds one. With Test
// Runner for Java installed, also a test configuration for SAP's unit tests. Writes
// workspace settings only after the user agrees, and offers an update when the classpath
// changes.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  classpathFingerprint,
  discoverProject,
  jarIsCurrent,
  jdkVersion,
  platformJavaVersion,
  javaClasspath,
  javaRuntimes,
  javaSettings,
  javaTestSettings,
  writeJar,
  type HybrisLayout,
  type JavaClasspath,
  type PackedClassFolder,
} from '@vscode-hybris/core';

const RED_HAT_JAVA = 'redhat.java';
const TEST_RUNNER = 'vscjava.vscode-java-test';
const FINGERPRINT_KEY = 'hybris.java.classpathFingerprint';

interface Plan {
  layout: HybrisLayout;
  folder: vscode.WorkspaceFolder;
  classpath: JavaClasspath;
  jarDir: string;
}

function planFor(layout: HybrisLayout, context: vscode.ExtensionContext): Plan | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
  if (!folder || !context.storageUri) return undefined;
  const classpath = javaClasspath(discoverProject(layout));
  // One folder of packed jars per installation, in this workspace's storage.
  const jarDir = path.join(context.storageUri.fsPath, 'classpath', path.basename(path.dirname(layout.hybrisDir)) || 'hybris');
  return { layout, folder, classpath, jarDir };
}

/** Packs the class folders whose jar is missing or older than its classes. */
function pack(plan: Plan): { packed: PackedClassFolder[]; written: number } {
  mkdirSync(plan.jarDir, { recursive: true });
  let written = 0;
  const packed = plan.classpath.classFolders.map((c) => {
    const jar = path.join(plan.jarDir, `${c.extension}.jar`);
    if (!jarIsCurrent(c.dir, jar)) {
      writeJar(c.dir, jar);
      written++;
    }
    return { jar, ...(c.sources ? { sources: c.sources } : {}) };
  });
  return { packed, written };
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
}

export async function setUpJavaNavigation(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext, options: JavaSetupOptions = {}): Promise<boolean> {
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
  const plan = planFor(layout, context);
  if (!plan) {
    void vscode.window.showWarningMessage('Open the folder that holds the SAP Commerce installation to set up Java navigation.');
    return false;
  }
  const { classpath } = plan;
  const noPlatform = layout.platformDir ? '' : ' The platform isn\'t on disk, so SAP\'s classes won\'t resolve until it is.';
  const config = vscode.workspace.getConfiguration('java', plan.folder.uri);
  const testRunner = !!vscode.extensions.getExtension(TEST_RUNNER);
  // A workspace value replaces the user's own, so theirs are carried over.
  const userValue = (key: string) => config.inspect(key)?.workspaceValue ?? config.inspect(key)?.globalValue;
  const required = layout.platformDir ? platformJavaVersion(layout.platformDir) : undefined;
  const jdk = findJdk(required, plan.folder, userValue('configuration.runtimes'));
  const jdkLine = jdk
    ? `• Java ${jdk.version} from ${jdk.home} to compile and run tests with\n`
    : required
      ? `• no JDK ${required} found, which this platform is built for: set hybris.tests.javaHome to one and run this again\n`
      : '';
  const answer = options.confirm === false ? 'Write Settings' : await vscode.window.showInformationMessage(
    'Set up Java navigation for SAP Commerce?',
    {
      modal: true,
      detail:
        `This writes Java settings to the workspace settings:\n\n` +
        `• ${classpath.sourceFolders.length} source folders of your extensions, and ${classpath.sapSourceFolders.length} of SAP's web code that storefronts compile\n` +
        `• ${classpath.jars.length + classpath.classFolders.length} SAP libraries, ${classpath.classFolders.length} of them packed from module class folders into jars in this extension's storage\n` +
        `• import of SAP's Eclipse projects, Gradle and Maven turned off for the hybris folder\n` +
        `• SAP's media store (hybris/data/media) and log files left out of what Red Hat Java keeps track of\n` +
        `• at least 4 GB of memory for the Java language server\n` +
        jdkLine +
        (testRunner ? `• a Test Runner for Java configuration for unit tests, run in the platform folder\n` : '') +
        `\n` +
        `Red Hat Java then needs a restart to read them.${noPlatform}`,
    },
    'Write Settings',
  );
  if (answer !== 'Write Settings') return false;

  const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Packing SAP module classes into jars…' }, async () => pack(plan));
  const { settings, skippedSourceFolders } = javaSettings({
    workspaceFolder: plan.folder.uri.fsPath,
    classpath,
    packed: result.packed,
    exclusions: config.get<string[]>('import.exclusions'),
    vmArgs: config.get<string>('jdt.ls.vmargs') ?? undefined,
    resourceFilters: config.get<string[]>('project.resourceFilters'),
  });
  if (jdk) settings['java.configuration.runtimes'] = javaRuntimes(jdk.home, jdk.version, userValue('configuration.runtimes'));
  if (testRunner) {
    const defaultConfig = userValue('test.defaultConfig');
    Object.assign(
      settings,
      javaTestSettings({
        platformDir: layout.platformDir,
        classpath,
        existing: userValue('test.config'),
        defaultConfig: typeof defaultConfig === 'string' ? defaultConfig : undefined,
      }),
    );
  }
  for (const [key, value] of Object.entries(settings)) {
    await vscode.workspace.getConfiguration(undefined, plan.folder.uri).update(key, value, vscode.ConfigurationTarget.Workspace);
  }
  await context.workspaceState.update(FINGERPRINT_KEY, classpathFingerprint(classpath));

  const skipped =
    (skippedSourceFolders.length ? ` ${skippedSourceFolders.length} source folders outside the workspace folder were left out.` : '') +
    (!jdk && required ? ` No JDK ${required} found: Red Hat Java compiles with the Java it runs on, and unit tests that mock classes may fail.` : '');
  if (options.restart === false) return true;
  const restart = await vscode.window.showInformationMessage(
    `Java settings written (${result.written} jars packed).${skipped} Restart Red Hat Java now so it imports the classpath?`,
    'Restart Java',
  );
  if (restart) await vscode.commands.executeCommand('java.clean.workspace');
  return true;
}

/**
 * After the settings were written once: tells the user when the classpath changed (other
 * extensions loaded) or packed jars are missing or older than their classes.
 */
export function checkJavaNavigation(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext): void {
  const fingerprint = context.workspaceState.get<string>(FINGERPRINT_KEY);
  const layout = layouts.find((l) => l.platformDir) ?? layouts[0];
  if (!fingerprint || !layout) return;
  // Off the activation path: discovery and the jar check take a moment on a large project.
  setTimeout(() => {
    const plan = planFor(layout, context);
    if (!plan) return;
    const stale = classpathFingerprint(plan.classpath) !== fingerprint || plan.classpath.classFolders.some((c) => !jarIsCurrent(c.dir, path.join(plan.jarDir, `${c.extension}.jar`)));
    if (!stale) return;
    void vscode.window
      .showInformationMessage('The Java classpath for SAP Commerce is out of date: extensions or their classes changed.', 'Update')
      .then((answer) => (answer ? setUpJavaNavigation(layouts, context) : undefined));
  }, 5000);
}
