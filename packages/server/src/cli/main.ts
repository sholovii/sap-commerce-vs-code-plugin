#!/usr/bin/env node
// The entry of dist/hybris-check.js: the command line on the process's arguments and streams.
// Everything else is in hybrisCheck.ts, which tests drive in-process.
import { runCheck } from './hybrisCheck';

declare const __EXTENSION_VERSION__: string;

void runCheck(process.argv.slice(2), __EXTENSION_VERSION__, {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  env: process.env,
}).then((code) => {
  // Set, not exit(): what's still written to a pipe gets out first.
  process.exitCode = code;
});
