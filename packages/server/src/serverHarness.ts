// Runs the language server in the test's process, against a client connection over in-memory
// streams, so tests drive it over the protocol as VS Code does.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { findLayoutsInFolder, LineIndex } from '@vscode-hybris/core';
import {
  createConnection,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  ExitNotification,
  InitializedNotification,
  InitializeRequest,
  LogMessageNotification,
  ProposedFeatures,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ShowMessageRequest,
  ShutdownRequest,
  UnregistrationRequest,
  type ClientCapabilities,
  type Diagnostic,
  type FileChangeType,
  type InitializeResult,
  type Logger,
  type Registration,
  type Position,
  type WatchDog,
} from 'vscode-languageserver';
import { createProtocolConnection, type ProtocolConnection } from 'vscode-languageserver/node';
import { URI } from 'vscode-uri';
import { createServer } from './createServer';
import type { InitializationOptions } from './protocol';

/** The shop fixture's installation. */
export const HYBRIS_DIR = path.resolve(import.meta.dirname, '../../../fixtures/shop/hybris');

/** What a test waits for at most before it fails with a message naming what didn't arrive. */
const WAIT_MS = 4000;

export interface StartOptions {
  /** Over the defaults: the shop fixture's layout and workspace folder, no storageDir (caches in memory). */
  initializationOptions?: Partial<InitializationOptions>;
  /** serverInfo's version; vitest has no __EXTENSION_VERSION__. */
  version?: string;
  /** The client's capabilities; none by default. */
  capabilities?: ClientCapabilities;
}

export interface TestDocument {
  uri: string;
  file: string;
  text: string;
  textDocument: { uri: string };
  /** The position inside the `nth` occurrence of `needle` (one character in, or `inside` characters). */
  at(needle: string, nth?: number, inside?: number): Position;
  /** Replaces the whole text, as an edit in the editor. */
  change(text: string): Promise<void>;
  close(): Promise<void>;
}

export interface TestServer {
  /** The client's end, for any request or notification the helpers don't cover. */
  client: ProtocolConnection;
  initializeResult: InitializeResult;
  /** Messages of the server's log (window/logMessage). */
  logs: string[];
  /** What the server registered dynamically (client/registerCapability), in order. */
  registrations: Registration[];
  /** Messages the server showed the user (window/showMessageRequest). */
  shown: string[];
  /** The first line of the server's log, so far or to come, that contains `text`. */
  log(text: string): Promise<string>;
  /** Opens a file of the fixture (absolute, or relative to its hybris folder) with its text on disk, or `text`. */
  open(file: string, options?: { languageId?: string; text?: string }): Promise<TestDocument>;
  /** Every publishDiagnostics the server sent, in order. */
  sent: { uri: string; diagnostics: Diagnostic[] }[];
  /**
   * The problems last published for `uri` once `until` holds for them (by default: once any are
   * published). A file never sent any counts as having none once the server is settled: the
   * server sends no empty list for a file it never sent problems for.
   */
  diagnostics(uri: string, until?: (diagnostics: Diagnostic[]) => boolean): Promise<Diagnostic[]>;
  /** Once the server has handled what was sent to it, has nothing left to do, and what it sent has arrived. */
  settled(): Promise<void>;
  /** The next notification of `method` from the server. */
  notification<P = unknown>(method: string): Promise<P>;
  /** Tells the server files changed on disk, as the client's file watchers do. */
  filesChanged(changes: { file: string; type: FileChangeType }[]): Promise<void>;
  /** shutdown, exit, then stops the server's timers and background work and closes both ends. */
  stop(): Promise<void>;
}

export async function startServer(options: StartOptions = {}): Promise<TestServer> {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  let exited: () => void = () => {};
  const exit = new Promise<void>((resolve) => (exited = resolve));
  // The node entry's watchdog ends the process on exit and when the parent process is gone; here
  // exit only ends the test's server.
  const watchDog: WatchDog = { shutdownReceived: false, initialize: () => {}, exit: () => exited() };
  const connection = createConnection((logger) => createProtocolConnection(toServer, toClient, quietOnceClosed(logger)), watchDog, ProposedFeatures.all);
  const server = createServer(connection, { version: options.version ?? '0.0.0-test' });

  const client = createProtocolConnection(toClient, toServer);
  const logs: string[] = [];
  const logWaiters = new Set<{ text: string; resolve: (line: string) => void }>();
  const shown: string[] = [];
  const published = new Map<string, Diagnostic[]>();
  const sent: { uri: string; diagnostics: Diagnostic[] }[] = [];
  const waiters = new Set<{ uri: string; until: (d: Diagnostic[]) => boolean; resolve: (d: Diagnostic[]) => void }>();
  const registrations: Registration[] = [];
  client.onRequest(RegistrationRequest.type, (params) => void registrations.push(...params.registrations));
  client.onRequest(UnregistrationRequest.type, () => {});
  client.onNotification(LogMessageNotification.type, ({ message }) => {
    logs.push(message);
    for (const waiter of logWaiters) if (message.includes(waiter.text)) waiter.resolve(message);
  });
  // As VS Code does once the message is dismissed, with no action picked.
  client.onRequest(ShowMessageRequest.type, ({ message }) => {
    shown.push(message);
    return null;
  });
  client.onNotification(PublishDiagnosticsNotification.type, ({ uri, diagnostics }) => {
    published.set(uri, diagnostics);
    sent.push({ uri, diagnostics });
    for (const waiter of waiters) if (waiter.uri === uri && waiter.until(diagnostics)) waiter.resolve(diagnostics);
  });
  client.listen();

  const initializeResult = await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    capabilities: options.capabilities ?? {},
    initializationOptions: {
      layouts: findLayoutsInFolder(path.dirname(HYBRIS_DIR)),
      workspaceFolders: [path.dirname(HYBRIS_DIR)],
      ...options.initializationOptions,
    } satisfies InitializationOptions,
  });
  await client.sendNotification(InitializedNotification.type, {});

  /** Resolves with what `listen` gives, or fails after WAIT_MS saying what didn't come. */
  function waitFor<T>(what: string, listen: (resolve: (value: T) => void) => () => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        stopListening();
        reject(new Error(`Timed out after ${WAIT_MS} ms waiting for ${what}`));
      }, WAIT_MS);
      const stopListening = listen((value) => {
        clearTimeout(timer);
        stopListening();
        resolve(value);
      });
    });
  }

  // The server writes one message at a time, in order: once an answer arrives, what it sent
  // before has arrived too (an error answers, as no handler has the method).
  // A connection closed meanwhile (the test stopped the server) throws at once: nothing to wait for.
  async function flush(): Promise<void> {
    try {
      await client.sendRequest('harness/flush');
    } catch {
      // No handler, or closed.
    }
  }

  // A settled() can still be running when the test stops the server: diagnostics() starts one
  // and doesn't wait for it. Once stop() has begun it sends nothing more, and stop() waits for
  // the round trips under way, so no request reaches the server while the streams close.
  let stopping = false;
  const roundTrips = new Set<Promise<void>>();
  function roundTrip(): Promise<void> {
    if (stopping) return Promise.resolve();
    const trip: Promise<void> = flush().finally(() => roundTrips.delete(trip));
    roundTrips.add(trip);
    return trip;
  }

  async function settled(): Promise<void> {
    await roundTrip();
    await server.idle();
    await roundTrip();
  }

  let version = 0;
  return {
    client,
    initializeResult,
    logs,
    registrations,
    shown,
    sent,
    log(text) {
      const line = logs.find((l) => l.includes(text));
      if (line !== undefined) return Promise.resolve(line);
      return waitFor(`a log line with ${text}`, (resolve) => {
        const waiter = { text, resolve };
        logWaiters.add(waiter);
        return () => logWaiters.delete(waiter);
      });
    },
    async open(file, { languageId, text } = {}) {
      const absolute = path.resolve(HYBRIS_DIR, file);
      const uri = URI.file(absolute).toString();
      const document: TestDocument = {
        uri,
        file: absolute,
        text: text ?? readFileSync(absolute, 'utf8'),
        textDocument: { uri },
        at(needle, nth = 0, inside = 1) {
          let offset = -1;
          for (let i = 0; i <= nth; i++) offset = document.text.indexOf(needle, offset + 1);
          if (offset < 0) throw new Error(`${needle} not found in ${file}`);
          return new LineIndex(document.text).positionAt(offset + inside);
        },
        async change(newText) {
          document.text = newText;
          await client.sendNotification(DidChangeTextDocumentNotification.type, { textDocument: { uri, version: ++version }, contentChanges: [{ text: newText }] });
        },
        async close() {
          await client.sendNotification(DidCloseTextDocumentNotification.type, { textDocument: { uri } });
        },
      };
      await client.sendNotification(DidOpenTextDocumentNotification.type, {
        textDocument: { uri, languageId: languageId ?? languageOf(absolute), version: ++version, text: document.text },
      });
      return document;
    },
    diagnostics(uri, until = () => true) {
      const latest = published.get(uri);
      if (latest && until(latest)) return Promise.resolve(latest);
      return waitFor(`problems of ${uri}`, (resolve) => {
        const waiter = { uri, until, resolve };
        waiters.add(waiter);
        if (until([])) void settled().then(() => !published.has(uri) && resolve([]));
        return () => waiters.delete(waiter);
      });
    },
    settled,
    notification<P>(method: string) {
      return waitFor<P>(`the notification ${method}`, (resolve) => {
        const listener = client.onNotification(method, (params: P) => resolve(params));
        return () => listener.dispose();
      });
    },
    async filesChanged(changes) {
      await client.sendNotification(DidChangeWatchedFilesNotification.type, { changes: changes.map(({ file, type }) => ({ uri: URI.file(path.resolve(HYBRIS_DIR, file)).toString(), type })) });
    },
    async stop() {
      stopping = true;
      await client.sendRequest(ShutdownRequest.type);
      await client.sendNotification(ExitNotification.type);
      await exit;
      await server.dispose();
      await Promise.all(roundTrips);
      // The server writes one message at a time, in order: once the answer to a request sent now
      // arrives (an error, as no handler has the method), the notifications it queued before
      // (problems, log lines) are written too. Closing with them pending fails their writes.
      await flush();
      client.dispose();
      connection.dispose();
      toServer.destroy();
      toClient.destroy();
    },
  };
}

/**
 * The server connection's logger, which writes to the client. A request the test didn't wait for
 * can still be in the server's hands when stop() closes the streams: its answer isn't written,
 * the connection library reports that to this logger, and the connection, disposed by then,
 * throws instead of logging. Nothing catches that throw (an unhandled rejection in the test run),
 * and there is no one left to tell, so the line is dropped. In VS Code the process ends at exit.
 */
function quietOnceClosed(logger: Logger): Logger {
  const quiet =
    (write: (message: string) => void) =>
    (message: string): void => {
      try {
        write(message);
      } catch {
        // The connection is closed or disposed.
      }
    };
  return {
    error: quiet((message) => logger.error(message)),
    warn: quiet((message) => logger.warn(message)),
    info: quiet((message) => logger.info(message)),
    log: quiet((message) => logger.log(message)),
  };
}

/** The language VS Code gives a file of the fixture. */
function languageOf(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith('.impex')) return 'impex';
  if (lower.endsWith('.fxs') || lower.endsWith('.flexsearch')) return 'flexiblesearch';
  if (lower.endsWith('.pgq')) return 'polyglotquery';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.groovy')) return 'groovy';
  if (lower.endsWith('.properties')) return 'properties';
  if (lower.endsWith('-items.xml')) return 'hybris-items-xml';
  if (lower.endsWith('-beans.xml')) return 'hybris-beans-xml';
  return 'xml';
}
