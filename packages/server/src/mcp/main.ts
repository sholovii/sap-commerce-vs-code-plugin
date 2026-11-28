#!/usr/bin/env node
// The entry of dist/hybris-mcp.js. The main thread speaks the protocol on stdin and stdout and
// answers what needs no project (initialize, the tool list) at once; a worker thread of the same
// file reads the project and runs the tools, so a long reading never holds up an answer.
// Nothing but protocol messages goes to stdout: logs go to stderr, the worker's stdout too.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { isInside } from '@vscode-hybris/core';
import { findProjectLayouts } from '../cli/projectRun';
import { MCP_USAGE, parseMcpArguments, type McpOptions } from './options';
import { McpProtocol, type ToolResult } from './protocol';
import { ProjectHost } from './projectHost';
import { runTool } from './runTool';
import { TOOLS } from './tools';

declare const __EXTENSION_VERSION__: string;

const NAME = 'hybris-mcp';
/** A longer line is refused: the largest text a tool takes is a million characters. */
const MAX_LINE_BYTES = 16 * 1024 * 1024;

const INSTRUCTIONS =
  'Facts about the SAP Commerce (Hybris) project in this folder, read from its files as the VS Code extension reads them: the loaded extensions, item types, DTOs, ' +
  'Spring contexts and beans, references, configuration properties and the problems its checks find; ImpEx and FlexibleSearch text can be checked against the type system. ' +
  'Read-only. Paths in answers are relative to the project folder, with the line (path:line).';

interface WorkerData {
  folder: string;
  options: McpOptions;
  version: string;
}

type ToWorker = { id: number; name: string; args: Record<string, unknown>; sentAt: number };
type FromWorker = { id: number; kind: 'progress'; message: string } | { id: number; kind: 'result'; result: ToolResult };

const log = (line: string) => process.stderr.write(`${NAME}: ${line}\n`);

// Whatever writes to the console writes to stderr: stdout is the protocol's.
for (const method of ['log', 'info', 'debug'] as const) console[method] = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(' ')}\n`);

if (isMainThread) main(process.argv.slice(2));
else worker(workerData as WorkerData);

function main(args: string[]): void {
  const parsed = parseMcpArguments(args);
  if (parsed.kind === 'help') {
    process.stderr.write(MCP_USAGE);
    return;
  }
  if (parsed.kind === 'version') {
    process.stderr.write(`${NAME} ${__EXTENSION_VERSION__}\n`);
    return;
  }
  if (parsed.kind === 'error') {
    log(`${parsed.message}\n${NAME} --help lists the options.`);
    process.exitCode = 2;
    return;
  }
  const options = parsed.options;
  const folder = path.resolve(options.folder);
  if (!existsSync(folder) || !statSync(folder).isDirectory()) {
    log(`${folder} is not a folder`);
    process.exitCode = 2;
    return;
  }
  if (options.cacheDir) {
    const cacheDir = path.resolve(options.cacheDir);
    const inside = findProjectLayouts(folder).find((l) => l.hybrisDir === cacheDir || isInside(l.hybrisDir, cacheDir));
    if (inside) {
      log(`--cache-dir ${cacheDir} is inside the installation ${inside.hybrisDir}; this server writes nothing into a project`);
      process.exitCode = 2;
      return;
    }
    options.cacheDir = cacheDir;
  }
  if (options.workspace) options.workspace = path.resolve(options.workspace);

  const calls = new Map<number, { resolve: (result: ToolResult) => void; progress: (message: string) => void }>();
  let nextId = 0;
  let reader: Worker | undefined;
  let closing = false;

  const startWorker = () => {
    const started = new Worker(__filename, { workerData: { folder, options, version: __EXTENSION_VERSION__ } satisfies WorkerData, stdout: true });
    // The worker's stdout is no protocol message: to stderr with it.
    started.stdout.pipe(process.stderr);
    started.on('message', (message: FromWorker) => {
      const call = calls.get(message.id);
      if (!call) return;
      if (message.kind === 'progress') call.progress(message.message);
      else {
        calls.delete(message.id);
        call.resolve(message.result);
      }
    });
    started.on('error', (error) => log(`the project reader failed: ${error.stack ?? error.message}`));
    started.on('exit', (code) => {
      if (closing || reader !== started) return;
      // Not the end of the server: the calls waiting get an error, and the project is read again.
      log(`the project reader stopped (exit code ${code}); starting it again`);
      for (const [id, call] of calls) {
        calls.delete(id);
        call.resolve({ isError: true, text: 'The project reader stopped while answering; it is being started again. Ask again.' });
      }
      reader = startWorker();
    });
    return started;
  };
  reader = startWorker();

  const protocol = new McpProtocol({
    send: (message) => process.stdout.write(`${JSON.stringify(message)}\n`),
    tools: TOOLS,
    serverInfo: { name: NAME, title: 'SAP Commerce project', version: __EXTENSION_VERSION__ },
    instructions: INSTRUCTIONS,
    log,
    call: (name, callArgs, context) =>
      new Promise<ToolResult>((resolve) => {
        const id = ++nextId;
        calls.set(id, { resolve, progress: (message) => context.progress(message) });
        reader!.postMessage({ id, name, args: callArgs, sentAt: Date.now() } satisfies ToWorker);
      }),
  });

  // One message per line; a line is read whole before it's parsed (UTF-8 split across chunks too).
  const decoder = new StringDecoder('utf8');
  let buffered = '';
  let skipping = false;
  process.stdin.on('data', (chunk: Buffer) => {
    let text = decoder.write(chunk);
    for (let newline = text.indexOf('\n'); newline >= 0; newline = text.indexOf('\n')) {
      const line = buffered + text.slice(0, newline);
      buffered = '';
      text = text.slice(newline + 1);
      if (skipping) skipping = false;
      else void protocol.receive(line.endsWith('\r') ? line.slice(0, -1) : line);
    }
    if (skipping) return;
    buffered += text;
    if (Buffer.byteLength(buffered) > MAX_LINE_BYTES) {
      protocol.tooLong(Buffer.byteLength(buffered));
      buffered = '';
      skipping = true;
    }
  });
  // The client closes stdin to end the server: no more answers, exit promptly.
  process.stdin.on('end', () => {
    closing = true;
    void reader?.terminate();
    // What's written to stdout gets out first; then the process ends by itself.
    setTimeout(() => process.exit(0), 2000).unref();
  });
  log(`${__EXTENSION_VERSION__} serving ${folder}`);
}

function worker({ folder, options, version }: WorkerData): void {
  const host = new ProjectHost({
    folder,
    version,
    ...(options.cacheDir ? { cacheDir: options.cacheDir } : {}),
    ...(options.workspace ? { workspaceFile: options.workspace } : {}),
    watch: options.watch,
    env: process.env,
    log,
  });
  host.start();
  if (!host.layouts.length) log(`no SAP Commerce installation in ${folder}; the tools say so`);
  parentPort!.on('message', ({ id, name, args, sentAt }: ToWorker) => {
    void runTool(host, name, args, (message) => parentPort!.postMessage({ id, kind: 'progress', message } satisfies FromWorker), sentAt)
      .catch((error: unknown): ToolResult => {
        log(`${name} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        return { isError: true, text: `The tool failed: ${error instanceof Error ? error.message : String(error)}` };
      })
      .then((result) => parentPort!.postMessage({ id, kind: 'result', result } satisfies FromWorker));
  });
}
