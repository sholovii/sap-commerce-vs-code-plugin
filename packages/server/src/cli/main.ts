#!/usr/bin/env node
// The entry of dist/hybris-check.js: the command line on the process's arguments and streams.
// Everything else is in hybrisCheck.ts, which tests drive in-process. The same file runs as a
// worker thread that checks the queries in Java files while the main thread reads the jars.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { runCheck } from './hybrisCheck';
import { javaQueryProblems, type JavaCheckInput, type JavaFileProblems } from './javaChecks';

declare const __EXTENSION_VERSION__: string;

if (isMainThread) {
  void runCheck(process.argv.slice(2), __EXTENSION_VERSION__, {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    cwd: process.cwd(),
    env: process.env,
    javaChecks: inWorker,
  }).then((code) => {
    // Set, not exit(): what's still written to a pipe gets out first.
    process.exitCode = code;
  });
} else {
  parentPort!.postMessage(javaQueryProblems(workerData as JavaCheckInput));
}

function inWorker(input: JavaCheckInput): Promise<JavaFileProblems[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: input });
    worker.once('message', resolve);
    worker.once('error', reject);
    // After the message this changes nothing.
    worker.once('exit', (code) => reject(new Error(`it stopped with exit code ${code} before it answered`)));
  });
}
