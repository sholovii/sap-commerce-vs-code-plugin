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

const smokeProject = process.env.HYBRIS_SMOKE_PROJECT;
if (smokeProject) {
  profiles.push({ ...common, label: 'smoke', workspaceFolder: smokeProject });
} else if (process.argv.includes('smoke')) {
  throw new Error('Set HYBRIS_SMOKE_PROJECT to the folder of a real SAP Commerce project.');
}

export default defineConfig(profiles);
