# 0004: How the language server is put together

Date: 2026-11-27. Phase 18 (chunks 18.1–18.9). Code: `packages/server/src/createServer.ts`,
`features/fileKind.ts`, `features/fileKinds.ts`, `problemHub.ts`, `workspace.ts`,
`fileCache.ts`, `protocol.ts`, `javaSetup.ts`.

No feature came with this phase. It is the shape the server was given after a review found
one 949-line module with its state at module level, the kind of a file worked out again in
every handler, and nothing between a throw and the end of the process.

## A factory, tested over the protocol

`createServer(connection, { version })` holds every piece of state and registers the handlers;
`server.ts` only makes the node connection. `serverHarness.ts` runs a server in the test's own
process over in-memory streams, so handlers are tested with real requests in a few seconds,
not only through VS Code. The rule: nothing at module level in the server holds state, and
`dispose()` stops what the server started. The harness's `settled()` waits for the server's
`idle()`, which only knows about timers made with `later()` and work started with
`inBackground()`: a bare `setTimeout` or an unawaited promise makes tests pass early or flake.

## One table of file kinds

Each kind of file (ImpEx, queries, items.xml, Backoffice, beans.xml, properties, Spring XML,
Java, business processes, the extension configuration) is one `FileKind` entry in its own
`features/*.ts`: how a document is recognised, and an optional member per request, its problems
and its quick fixes. `fileKinds.ts` lists them in the order that decides between kinds; a
handler finds the entry once and calls the member. A new kind is one entry; a new request is
one member and one handler. `importCycles.test.ts` fails on any runtime import cycle in
`server/src` or `core/src`: what two kinds share goes in a module both import
(`typeMarkdown.ts`, `modelClasses.ts`, `springBeans.ts`).

## The guard

`vscode-languageserver` installs no handler for uncaught exceptions, and the client stops
restarting a server that crashed a few times. So everything nothing waits on (timers,
background work, notifications, sending problems and messages) runs through `guard(what, work)`,
which logs `<what> failed:` with the stack to the server's output and carries on. A project that
fails to load is logged, told to the user once, and left with empty indexes; the server is
marked ready in a `finally`. Requests aren't guarded: vscode-jsonrpc answers a throw with an
error.

## One hub for problems

The protocol replaces all problems of a file on each send, so two senders for one file erase
each other. `ProblemHub` is the only sender. It has three sources: `project` (configuration,
items.xml, beans.xml, Backoffice and Spring checks, replaced whole), `open` (an open document)
and `saved` (closed files, from the project-wide checks), which `open` hides. It merges them per
file and sends a file only when its merged list changed. The rule: a check never calls
`sendDiagnostics`, it sets its source in the hub.

## Changes in batches; the Spring layout kept

Files changed on disk are taken as one batch per project (`ProjectState.takeChanges`): each
changed file read again, each index rebuilt at most once, and a reload instead when an
extension's configuration or the set of items.xml and beans.xml files changed. The caches are
written by a timer 2 s after the last change, and at shutdown. The Spring index is still
rebuilt whole and at once, so a request after an edit sees it; what is kept is the layout of
the contexts (`currentSpringLayout`), reused while nothing it depends on changed: the model,
the jars' XML, the properties and web.xml, the files the contexts list, and the imports of each
changed Spring file (`sameImports`). That took the rebuild from 77 to 34 ms and a batch of 30
Spring files from about 3.8 s to under 50 ms. Anything new that can change the layout must be
added to what `currentSpringLayout` compares.

## Caches split by owner

Each cache is two files: SAP's files (`bin/platform`, `bin/modules`) and the project's own,
split by path as `areaOf` draws the line, so a path never changes owner and a change in the
project rewrites only the small own half. Locations are written compactly by
`parsedFileCodec`, without the file's path repeated in every one. On the reference project the
caches went from 35.7 to 10.7 MB. A change to what is cached means a new `CACHE_FORMAT`; files
of old names are removed at startup, nothing else in the folder.

## Typed requests; Java work in the server

`protocol.ts` exports a `RequestType` or `NotificationType` per custom method, and both sides
use it, so a handler and a call that disagree fail `npm run typecheck`. The client no longer
discovers the project or builds the Java classpath: the server, which has the model, answers
`hybris/javaClasspath` and `hybris/javaClasspathCurrent` and does `hybris/javaPack`, one class
folder or bundle per turn of the event loop (`JavaSteps`), one pack at a time, tracked like
background work. The extension host, which every extension shares, only asks questions and
writes settings. The rule: project work goes in the server, never in `client/src`.

## Quick fixes by code

A fix is found by the kind of check and the problem's code, never by its message: each
`FileKind` has `quickFixes`, a fix per code, typed by core's code unions. What a fix needs (the
owner type, the enum, the Spring context, the replacements) travels in the problem's `data`
(`ProblemData`), set where the check creates the problem. Messages can be reworded freely; a
new fix that needs something adds it to `data` at the check.
