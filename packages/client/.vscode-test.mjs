// Profiles for `vscode-test`. Run them through the root scripts:
//   npm run test:extension   the synthetic fixture projects
//   npm run test:smoke       a real project from HYBRIS_SMOKE_PROJECT
import { defineConfig } from '@vscode/test-cli';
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
  // With Red Hat XML installed from the Marketplace into .vscode-test (not your own VS Code).
  {
    ...common,
    label: 'fixture-red-hat-xml',
    workspaceFolder: here('../../fixtures/shop'),
    installExtensions: ['redhat.vscode-xml'],
    launchArgs: ['--disable-workspace-trust'],
  },
];

// A .code-workspace for an ant project, with hybris.tests settings (JAVA_HOME and so on), and
// HYBRIS_SMOKE_TEST_CLASS naming a unit test class to run through real ant.
const antWorkspace = process.env.HYBRIS_SMOKE_ANT_WORKSPACE;
if (antWorkspace) {
  profiles.push({ ...common, label: 'smoke-ant', workspaceFolder: antWorkspace, mocha: { ...common.mocha, timeout: 15 * 60_000 } });
} else if (process.argv.includes('smoke-ant')) {
  throw new Error('Set HYBRIS_SMOKE_ANT_WORKSPACE to a .code-workspace file of an ant project.');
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

const smokeProject = process.env.HYBRIS_SMOKE_PROJECT;
if (smokeProject) {
  profiles.push({ ...common, label: 'smoke', workspaceFolder: smokeProject });
} else if (process.argv.includes('smoke')) {
  throw new Error('Set HYBRIS_SMOKE_PROJECT to the folder of a real SAP Commerce project.');
}

export default defineConfig(profiles);
