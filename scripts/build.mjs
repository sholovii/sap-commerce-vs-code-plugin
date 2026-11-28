// Bundles the extension, the language server, the command line (hybris-check.js) and the MCP
// server (hybris-mcp.js) into packages/client/dist, and the extension tests into
// packages/client/out/test.
//   node scripts/build.mjs               development build
//   node scripts/build.mjs --watch       rebuild on change
//   node scripts/build.mjs --production  for the VSIX: whitespace and syntax minified, no tests,
//                                        no source maps
import * as esbuild from 'esbuild';
import { chmodSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const watch = process.argv.includes('--watch');
const production = process.argv.includes('--production');
const { version } = JSON.parse(readFileSync(new URL('../packages/client/package.json', import.meta.url), 'utf8'));

/** @type {esbuild.BuildOptions} */
const common = {
  absWorkingDir: root,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['vscode'],
  sourcemap: !production,
  // Identifiers stay as written: errors reach us as stack traces pasted from the Output panel.
  minifyWhitespace: production,
  minifySyntax: production,
  logLevel: 'info',
  define: { __EXTENSION_VERSION__: JSON.stringify(version) },
};

/** @type {esbuild.BuildOptions[]} */
const builds = [
  {
    ...common,
    entryPoints: {
      extension: 'packages/client/src/extension.ts',
      server: 'packages/server/src/server.ts',
      // The checks on a command line; its #! line is kept from the source.
      'hybris-check': 'packages/server/src/cli/main.ts',
      // The MCP server over stdio; its #! line too. It runs itself again as its worker thread.
      'hybris-mcp': 'packages/server/src/mcp/main.ts',
    },
    outdir: 'packages/client/dist',
  },
];
if (!production) {
  builds.push({
    ...common,
    entryPoints: ['packages/client/test/**/*.test.ts'],
    outdir: 'packages/client/out/test',
  });
}

if (watch) {
  for (const options of builds) {
    const context = await esbuild.context(options);
    await context.watch();
  }
} else {
  await Promise.all(builds.map((options) => esbuild.build(options)));
  // Runnable as ./hybris-check.js where the mode is kept (a .vsix doesn't keep it: `node hybris-check.js`).
  chmodSync(new URL('../packages/client/dist/hybris-check.js', import.meta.url), 0o755);
  chmodSync(new URL('../packages/client/dist/hybris-mcp.js', import.meta.url), 0o755);
}
