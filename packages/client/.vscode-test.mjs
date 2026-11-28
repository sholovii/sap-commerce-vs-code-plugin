// Profiles for `vscode-test`. Run them through the root scripts:
//   npm run test:extension   the synthetic fixture projects
//   npm run test:smoke       a real project from HYBRIS_SMOKE_PROJECT
import { defineConfig } from '@vscode/test-cli';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));

const common = {
  // Relative to this file; vscode-test doesn't expand absolute globs.
  files: 'out/test/**/*.test.js',
  extensionDevelopmentPath: here('.'),
  version: 'stable',
  launchArgs: ['--disable-extensions', '--disable-workspace-trust'],
  mocha: { ui: 'tdd', timeout: 120_000 },
};

const profiles = [
  { ...common, label: 'fixture', workspaceFolder: here('../../fixtures/shop') },
  { ...common, label: 'fixture-custom-only', workspaceFolder: here('../../fixtures/custom-only') },
  // With Red Hat XML installed from the Marketplace into .vscode-test (not your own VS Code), in a
  // user data folder of its own whose settings keep Red Hat XML from downloading schemas the
  // fixture's files name by URL: the schemas must come from the fixture.
  {
    ...common,
    label: 'fixture-red-hat-xml',
    workspaceFolder: here('../../fixtures/shop'),
    installExtensions: ['redhat.vscode-xml'],
    launchArgs: ['--disable-workspace-trust', `--user-data-dir=${redHatXmlUserData()}`],
  },
];

function redHatXmlUserData() {
  const userData = here('../../.vscode-test/red-hat-xml-user');
  mkdirSync(path.join(userData, 'User'), { recursive: true });
  writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({ 'xml.downloadExternalResources.enabled': false, 'telemetry.telemetryLevel': 'off', 'redhat.telemetry.enabled': false }, null, 2));
  return userData;
}

// A .code-workspace for an ant project, with hybris.tests settings (JAVA_HOME and so on), and
// HYBRIS_SMOKE_TEST_CLASS naming a unit test class to run through real ant.
const antWorkspace = process.env.HYBRIS_SMOKE_ANT_WORKSPACE;
if (antWorkspace) {
  profiles.push({ ...common, label: 'smoke-ant', workspaceFolder: antWorkspace, mocha: { ...common.mocha, timeout: 15 * 60_000 } });
} else if (process.argv.includes('smoke-ant')) {
  throw new Error('Set HYBRIS_SMOKE_ANT_WORKSPACE to a .code-workspace file of an ant project.');
}

// A .code-workspace of a project ant may run in, with hybris.tests.javaHome, and
// HYBRIS_SMOKE_DEBUG_TEST naming a test class and a line to stop at: runs it with the debug
// profile and Debugger for Java. Uses the extensions already in .vscode-test/extensions (Red Hat
// Java and Debugger for Java); installs nothing. See test/debugTests.test.ts.
const debugWorkspace = process.env.HYBRIS_SMOKE_DEBUG_WORKSPACE;
if (debugWorkspace) {
  profiles.push({
    ...common,
    label: 'smoke-debug',
    files: 'out/test/debugTests.test.js',
    workspaceFolder: debugWorkspace,
    launchArgs: ['--disable-workspace-trust'],
    mocha: { ...common.mocha, timeout: 20 * 60_000 },
  });
} else if (process.argv.includes('smoke-debug')) {
  throw new Error('Set HYBRIS_SMOKE_DEBUG_WORKSPACE to a .code-workspace file of a project ant may run in.');
}

// A .code-workspace of a real project. With HYBRIS_SMOKE_JAVA_SETUP=1, runs Set Up Java Navigation,
// which writes the settings into that file; a second run with HYBRIS_SMOKE_JAVA_PROBES (and
// optionally HYBRIS_SMOKE_JAVA_XML, HYBRIS_SMOKE_JAVA_UNIT_TEST) checks what Red Hat Java then
// resolves. See test/javaNavigation.test.ts. Installs Red Hat Java and Test Runner for Java into
// .vscode-test.
const javaWorkspace = process.env.HYBRIS_SMOKE_JAVA_WORKSPACE;
if (javaWorkspace) {
  profiles.push({
    ...common,
    label: 'smoke-java',
    workspaceFolder: javaWorkspace,
    installExtensions: ['redhat.java', 'vscjava.vscode-java-test'],
    launchArgs: ['--disable-workspace-trust'],
    mocha: { ...common.mocha, timeout: 20 * 60_000 },
  });
} else if (process.argv.includes('smoke-java')) {
  throw new Error('Set HYBRIS_SMOKE_JAVA_WORKSPACE to a .code-workspace file of a real project.');
}

// Screenshots for the README, of the synthetic fixture only (never a real project): with
// HYBRIS_SCREENSHOTS naming the folder they go to. A user data folder of its own, with settings
// that keep the pictures plain. See test/screenshots.test.ts.
const screenshots = process.env.HYBRIS_SCREENSHOTS;
if (screenshots) {
  const userData = here('../../.vscode-test/screenshots-user');
  mkdirSync(path.join(userData, 'User'), { recursive: true });
  writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify(
      {
        'workbench.colorTheme': 'Default Dark Modern',
        'workbench.startupEditor': 'none',
        'workbench.tips.enabled': false,
        'workbench.layoutControl.enabled': false,
        'window.commandCenter': false,
        'editor.minimap.enabled': false,
        'editor.fontSize': 14,
        'editor.stickyScroll.enabled': false,
        'git.enabled': false,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'extensions.ignoreRecommendations': true,
        'chat.commandCenter.enabled': false,
        'chat.disableAIFeatures': true,
        'workbench.secondarySideBar.defaultVisibility': 'hidden',
      },
      null,
      2,
    ),
  );
  profiles.push({
    ...common,
    label: 'screenshots',
    files: 'out/test/screenshots.test.js',
    workspaceFolder: here('../../fixtures/shop'),
    launchArgs: ['--disable-extensions', '--disable-workspace-trust', `--user-data-dir=${userData}`],
    mocha: { ...common.mocha, timeout: 10 * 60_000 },
  });
} else if (process.argv.includes('screenshots')) {
  throw new Error('Set HYBRIS_SCREENSHOTS to the folder the screenshots go to.');
}

const smokeProject = process.env.HYBRIS_SMOKE_PROJECT;
if (smokeProject) {
  profiles.push({ ...common, label: 'smoke', workspaceFolder: smokeProject });
} else if (process.argv.includes('smoke')) {
  throw new Error('Set HYBRIS_SMOKE_PROJECT to the folder of a real SAP Commerce project.');
}

export default defineConfig(profiles);
