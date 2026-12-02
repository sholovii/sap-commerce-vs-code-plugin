# Implementation plan

Status: phases 0–18 done (16.3 skipped); 7.2 is out of scope (no Windows machine to run it
on). Phase 19: 19.1 done, 19.2 done (interceptors, converters and populators, merge directives;
only the web-context rule of populator modifications compared with a started server), 19.3
done (rules read in SAP's classes, not tried on a started server; `ordered` left out), 19.4 done (document ids, classes and job beans, the cron
hover, script lines, the column of a value and column commands; not tried by hand in the
Extension Development Host), 19.5 done (type localization files; rules read in SAP's classes,
not tried on a started server or by hand in the Extension Development Host), 19.7 done (OCC
field-level mappings; rules read in SAP's classes, not tried on a started server or by hand in
the Extension Development Host), 19.8 done (JUnit 5, debug profiles, tests of changed classes,
class and test; ant and the debugger run in a copy of the Gradle project, not in the ant project;
not tried by hand in the Extension Development Host). 19.9 done: the type hierarchy (not tried
by hand in the Extension Development Host, nor with Red Hat Java installed), queries in Groovy
scripts, the rename of FlexibleSearch aliases, the hints on values where a parameter belongs and
Spring definitions the load order decides (of the last piece's references, only those were
built, after counting; none of the four tried by hand in the Extension Development Host).
19.10 done: the process flow preview, laid out by our own code (pictures of the real processes
looked at as PNGs; the webview itself not looked at in the Extension Development Host).
19.11 done: Backoffice widgets files (navigation into SAP's files and jars, the schema, two
checks; socket names not checked, as SAP's own files would show false reports; not tried by hand
in the Extension Development Host nor on a started Backoffice).
19.6 done: the command line `hybris-check` (the same problems as the server on the fixture and
both reference projects; the SARIF upload to GitHub not tried) and the MCP server `hybris-mcp`
(both protocol eras, eleven read-only tools, the chunk's two questions answered on the fixture and
both reference projects through its own test client, and on the fixture by Claude Code;
VS Code's registration built behind `hybris.mcp.enabled`, VS Code asks for it, its own start of it
not shown). 19.12 done: `hybris-check` takes about half the time (5.1 s instead of 9.5 s on the
ant project, 2.0 s instead of 3.5 s on the Gradle project), with the same reports. Phase 19 is
done.
Last updated 2026-11-29: the README files, the user guide, the walkthrough and the changelog
brought up to date with phase 19; then the user guide read against the code sentence by sentence
(seven sections, each by its own reader, every finding checked before it was taken), and four
pictures taken of the new features. That found about fifty statements to correct in the guide and
three defects in the code, fixed with tests: the review page's links (19.3) were `file:` URIs,
which VS Code's Markdown preview shows as text and never opens (now paths from the first
workspace folder, which it opens at the line: `client/src/reviewLinks.ts`); `hybris-mcp`'s
`property` (19.6) gave a secret out through another key's expanded value (a `${…}` of such a key
now stays as written); and `impex.missing-unique` was registered as an error though it reports a
warning (INSERT_UPDATE: information). Seen and left: asked within two seconds of the server's
start, the review page says the workspace isn't trusted until git has been read the first time.
What we build and why is in [scope.md](scope.md). This file is how we build it.

## How to use this plan

- The work is split into chunks of 1–5 days. Each chunk ends in a working, tested
  state, so we can stop after any chunk.
- Take one chunk at a time. Its **Needs** line lists the chunks that must be done first.
- When a chunk is done, set its status to `done` in the table below and note anything
  that changed the plan.
- Each checkpoint is a local VSIX we install and use on a real project for a few days
  before moving on.
- Estimates are focused dev-days with no buffer, same as in scope.md.

## Ground rules

- TypeScript throughout. A language server holds the indexes so large projects don't
  slow down the editor.
- No SAP files in the repo. Tests run against a synthetic fixture project we write
  ourselves. Real projects are only used for local smoke checks, through a path in an
  environment variable.
- Red Hat XML, Red Hat Java and Test Runner for Java are optional: features use them
  when they're installed and ready, and fall back otherwise. (Red Hat XML was planned as
  required; a hard dependency would stop the extension from activating without it.)
- No publishing: releases are local VSIX files. (The repository was local only through phase
  18; it has a remote on GitHub since phase 19, and still no CI.)
- A workspace may have no platform: CCv2 repositories often contain only
  `hybris/config` and `hybris/bin/custom`, and many projects gitignore `bin/platform`
  and `bin/modules`. Everything must work with custom extensions alone, and checks must
  not report platform types as unknown when the platform isn't there.
- The real project for smoke checks is passed in `HYBRIS_SMOKE_PROJECT` (see README).
  The current reference is a standard-layout SAP Commerce 2211-jdk21 project.
- Most projects build with ant; Gradle (SAP's `sap.commerce.build` plugin) is optional.
  Nothing may depend on Gradle. The ant reference is a CCv2-layout 2211-jdk21 project.

## Code layout (set up in 0.1)

```
packages/
  core/      pure TypeScript, no VS Code imports: project discovery, parsers, indexes;
             src/ in folders by area (project, typeSystem, spring, java, backoffice,
             processes, testRunning, impex, flexibleSearch), shared pieces at the top,
             all behind the one barrel src/index.ts
  server/    language server: definition, hover, completion, diagnostics, symbols;
             src/cli is the command line (hybris-check), src/mcp the MCP server
             (hybris-mcp), both on the server's own loading and checks (19.6)
  client/    the VS Code extension: activation, tree view, commands, Test Explorer,
             links to Red Hat Java and Red Hat XML
fixtures/    synthetic SAP Commerce projects used by tests
docs/        spike results, decisions, and scripts that print a started server's side
             of a comparison (19.2)
```

## Definition of done for every chunk

- New logic in `core` has unit tests, and the fixture project covers the case.
- The feature works in the Extension Development Host (F5) on the fixture.
- Smoke-checked on a real project.
- `npm test` passes.
- scope.md and this file are updated if anything changed.

## Status

| ID | Chunk | Days | Needs | Status |
|---|---|---|---|---|
| **0** | **Groundwork** | **8–11** | | |
| 0.1 | Repo skeleton | 2–3 | – | done |
| 0.2 | Fixture project and smoke script | 1 | 0.1 | done |
| 0.3 | Project discovery | 3–4 | 0.2 | done |
| 0.4 | Java classpath spike | 2–3 | 0.2 | done |
| **1** | **Type system navigation** (checkpoint v0.1) | **18–25** | | |
| 1.1 | XML layer and type index | 4–5 | 0.3 | done |
| 1.2 | Incremental updates and disk cache | 2–3 | 1.1 | done |
| 1.3 | Schema hookup with Red Hat XML | 1 | 0.1 | done |
| 1.4 | `items.xml` navigation and hover | 3–4 | 1.1 | done |
| 1.5 | Type search | 1 | 1.1 | done |
| 1.6 | Extensions tree view | 2–3 | 0.3 | done |
| 1.7 | `localextensions.xml` and `extensioninfo.xml` support | 2–3 | 0.3 | done |
| 1.8 | ImpEx and FlexibleSearch highlighting and snippets | 2–3 | 0.1 | done |
| 1.9 | Read-only SAP code | 1–2 | 0.3 | done |
| **2** | **Generated code and Spring** (checkpoint v0.2) | **17–23** | | |
| 2.1 | Java file finder | 1 | 0.3 | done |
| 2.2 | `items.xml` ↔ Model class | 3–4 | 1.1, 2.1 | done |
| 2.3 | Bean index and `beans.xml` navigation | 4–5 | 0.3, 2.1 | done |
| 2.4 | Spring bean index | 3–4 | 0.3 | done |
| 2.5 | Spring navigation | 4–6 | 2.1, 2.4 | done |
| 2.6 | Links in Java hovers | 1 | 2.2, 2.5 | done |
| 2.7 | Diff and PR views | 1–2 | 1.4, 2.5 | done |
| **3** | **Test running** (checkpoint v0.3 = release 1) | **8–13** | | |
| 3.B1 | Fast route: Java project setup | 6–9 | 0.4 | moved to 6.8 |
| 3.B2 | Fast route: test settings | 2–3 | 3.B1 | moved to 6.8 |
| 3.A1 | Fallback route: test discovery | 3–4 | 0.3 | done |
| 3.A2 | Fallback route: run through ant | 4–5 | 3.A1 | done |
| 3.3 | Attach to running server | 0.5–1 | 0.1 | done |
| **4** | **ImpEx** | **24–32** | | |
| 4.1 | Parser: headers | 3–4 | 0.1 | done |
| 4.2 | Parser: values and sections | 3–4 | 4.1 | done |
| 4.3 | Go to definition and find usages | 4–5 | 4.2, 1.1 | done |
| 4.4 | Completion | 4–5 | 4.2, 1.1 | done |
| 4.5 | Validation: references | 3–4 | 4.2, 1.1 | done |
| 4.6 | Validation: values and structure | 3–4 | 4.5 | done |
| 4.7 | Formatter | 3–4 | 4.2 | done |
| 4.8 | Row to FlexibleSearch | 1–2 | 4.2, 1.1 | done |
| **5** | **FlexibleSearch and Polyglot Query** (checkpoint v0.5 = release 2) | **12–16** | | |
| 5.1 | FlexibleSearch parser | 4–5 | 0.1 | done |
| 5.2 | FlexibleSearch formatter | 1–2 | 5.1 | done |
| 5.3 | FlexibleSearch completion and validation | 4–5 | 5.1, 1.1 | done |
| 5.4 | Polyglot Query | 3–4 | 5.3 | done |
| **6** | **Deeper checks** (release 3) | **26–37** | | |
| 6.1 | `items.xml` structural checks | 3–4 | 1.1 | done |
| 6.2 | `items.xml` best-practice checks | 2–3 | 6.1 | done |
| 6.3 | `beans.xml` checks | 2 | 2.3 | done |
| 6.4 | Queries in Java strings: detection and errors | 3–4 | 5.3, 2.2 | done |
| 6.5 | Queries in Java strings: completion and navigation | 3–4 | 6.4 | done |
| 6.6 | Backoffice config: references | 3–4 | 1.1 | done |
| 6.7 | Backoffice config: `merge-by` and `parent` checks | 3–4 | 6.6 | done |
| 6.8 | Fast test route and Java navigation through Red Hat Java (optional) | 7–12 | phase 3 | done (unit tests; integration tests stay with ant) |
| **7** | **Hardening and release** | **5–8** | | |
| 7.1 | Performance pass | 2–3 | – | done |
| 7.2 | Windows paths and edge cases | 1–2 | – | out of scope: prepared, never run on Windows |
| 7.3 | Docs and VSIX packaging | 2–3 | – | done |
| 7.4 | More real projects | 2–3 | – | done |
| **8** | **More of the daily code** | **7–9.5** | | |
| 8.1 | Business process XML | 2–3 | 2.4 | done |
| 8.2 | Beans declared by component scanning | 2–3 | 2.4, 2.1 | done |
| 8.3 | Java configuration, and beans of Spring Security tags | 1–1.5 | 8.2 | done |
| 8.4 | Components and configuration in compiled classes | 1.5–2 | 8.3 | done |
| **9** | **Quality of life** | **2.5–4** | | |
| 9.1 | Offer the Java setup once per workspace | 0.5 | 6.8 | done |
| 9.2 | Keep the setup's settings out of git | 0.5 | 6.8 | done |
| 9.3 | Find references on a bean lists process actions | 0.5–1 | 8.1 | done |
| 9.4 | Process names in Java go to the process file | 0.5–1 | 8.1 | done |
| 9.5 | Read SAP's jars in the background on first start | 0.5 | 8.4 | done |
| **10** | **Fixes from daily use** | **2–2.5** | | |
| 10.1 | Model classes from your own code | 1 | 2.2 | done |
| 10.2 | Java setup on demand, and kept up to date | 1–1.5 | 6.8, 9.1 | done |
| **11** | **Settings for checks and formatting** | **2.5–3.5** | | |
| 11.1 | Every check can be turned off or given another severity | 1.5–2 | – | done |
| 11.2 | ImpEx formatting options | 1–1.5 | 4.7 | done |
| **12** | **VS Code's own features, everywhere they fit** | **4.5–6.5** | | |
| 12.1 | Audit: VS Code features by file kind | 0.5 | – | done |
| 12.2 | Outlines and breadcrumbs for more files | 1 | 12.1 | done |
| 12.3 | Folding, highlights and links | 1 | 12.1 | done |
| 12.4 | Quick fixes and rename | 1.5–2 | 11.1 | done |
| 12.5 | Problems of the whole project | 0.5–1 | 11.1 | done |
| 12.6 | Ant targets as VS Code tasks | 0.5–1 | – | done |
| **13** | **Looks and getting started** | **3–3.5** | | |
| 13.1 | File icons | 1.5–2 | – | done |
| 13.2 | Welcome walkthrough | 1 | 10.2 | done |
| 13.3 | Changelog and what's new | 0.5 | – | done |
| **14** | **Sources of libraries** (separate) | **0.5–2.5** | | |
| 14.1 | Why libraries open decompiled | 0.5 | 6.8 | done |
| 14.2 | Download library sources | 0–2 | 14.1 | done |
| 14.3 | Bundles that hide a library | 0.5 | 14.1 | done |
| **15** | **Checks for Spring XML** | **3–4** (+1.5–2) | | |
| 15.1 | Unknown bean names | 1.5–2 | 11.1 | done |
| 15.2 | Unknown bean classes | 1–1.5 | 15.1 | done |
| 15.3 | The same bean id twice | 0.5 | 15.1 | done |
| 15.4 | Property names without a setter (optional) | 1.5–2 | 15.2 | done |
| **16** | **Spring beans the index doesn't see yet** | **4–5** | | |
| 16.1 | Spring XML inside jars | 1.5–2 | 15.1 | done |
| 16.2 | Backoffice module contexts | 1 | 16.1 | done |
| 16.3 | Java-declared beans the index skips | 1.5–2 | 8.4 | skipped |
| **17** | **Fixes from daily use (2)** | | | |
| 17.1 | Navigation in Git's read-only views of Java files | 0.5 | 6.8 | done |
| **18** | **Architecture (from the review of 2026-11-27)** | **10–13** | | |
| 18.1 | The server as a factory, and tests over the protocol | 1.5–2 | – | done |
| 18.2 | One table of features per file kind | 1.5–2 | 18.1 | done |
| 18.3 | Nothing hangs, nothing takes the server down | 0.5 | 18.1 | done |
| 18.4 | One place publishes problems | 1 | 18.2 | done |
| 18.5 | Changes on disk in one go; the Spring index rebuilt when needed | 1.5–2 | 18.4 | done |
| 18.6 | Caches: SAP's files apart from the project's | 1 | 18.5 | done |
| 18.7 | Requests with types; the Java classpath off the extension host | 1.5–2 | 18.2 | done |
| 18.8 | Quick fixes from codes, not messages | 1 | 18.2 | done |
| 18.9 | Housekeeping: folders in core, test names, packaging | 1 | 18.1–18.8 | done |
| **19** | **What the project's files don't answer yet** (from the analysis of 2026-11-27) | **35–52.5** | | done (with the qualifiers of its chunks) |
| 19.1 | Configuration properties | 3–5 | 2.4, 6.4 | done |
| 19.2 | What Spring assembles: interceptors, populators, merge directives | 4–6 | 15.1 | done (the web-context rule of populator modifications compared with a started server; interceptors, the order of populators and the merge directives not) |
| 19.3 | Review of type system changes against the base branch | 4–6 | 6.1 | done (rules from SAP's classes, not tried on a started server; `ordered` left out) |
| 19.4 | ImpEx: document ids, classes and bean names, script lines, columns | 4–6 | 4.6, 15.2 | done |
| 19.5 | Type localization files | 2–3 | 1.1 | done (rules from SAP's classes, not tried on a started server; `missingName` off by default) |
| 19.6 | Without VS Code: the checks on a command line, the indexes as MCP tools | 5–7 | 18.4 | done (the MCP server tried with its own test client and, on the fixture, with Claude Code; VS Code's own start of it not shown; the SARIF upload not tried) |
| 19.7 | OCC field-level mappings | 2–3 | 2.3, 15.1 | done (rules from SAP's classes, not tried on a started server) |
| 19.8 | Tests: JUnit 5 and debugging through ant, tests of what changed | 2–4 | 3.A2 | done (shown in a copy of the Gradle project; the ant project itself not tried) |
| 19.9 | Small additions | 5–6.5 | – | done (Spring references to extensions that aren't required: only definitions the load order decides were built) |
| 19.10 | Business process flow preview | 1.5–2 | 8.1 | done (an own layered layout, not Mermaid; the view not looked at in the Extension Development Host) |
| 19.11 | Backoffice widgets.xml | 2–3 | 6.6, 16.1 | done (rules from SAP's classes and sources, not tried on a started Backoffice; socket names navigated, not checked) |
| 19.12 | `hybris-check` faster on a large project | 0.5–1 | 19.6 | done (the same reports, byte for byte, on both reference projects; the same problems as the server) |
| **20** | **Injected beans in Java** (asked for on 2026-12-02) | **2–3** | | done (rules read in Spring 6.2.19's classes, not tried on a started server; not tried by hand in the Extension Development Host) |
| 20.1 | A lens on injected fields and setters, by bean name | 1 | 2.5 | done (rules read in Spring 6.2.19's classes, not tried on a started server; not tried by hand in the Extension Development Host) |
| 20.2 | The same lens by type, where no bean has the name | 1–2 | 20.1, 19.2 | done (rules read in Spring 6.2.19's classes, not tried on a started server; not tried by hand in the Extension Development Host) |
| | **Total** | **about 200–269** | | |

Phase 3 counts one route only (3.B or 3.A, picked by the spike in 0.4). The other one
is chunk 6.8.

### What can run in parallel

- 0.4 (spike) runs alongside 0.3.
- 1.3, 1.6, 1.7, 1.8 and the first part of 1.9 don't depend on each other.
- The parsers in 4.1–4.2 and 5.1 need only the skeleton. They can be built alongside
  phases 1–3 by a second person.
- 6.1, 6.6 and 3.3 only need the foundation and can be picked up whenever there's a gap.
- Phase 19: the chunks don't depend on each other, with two exceptions. "Tests of what changed"
  in 19.8 reads the base branch as 19.3 does, and 19.6 shows whatever checks exist when it's
  built, so it gains from coming late. The pieces of 19.9 are independent of everything.

## Chunk details

### Phase 0: Groundwork

**0.1 Repo skeleton** (2–3 days). Needs: nothing.
- npm workspaces with `core`, `server`, `client`. TypeScript, esbuild, ESLint, Vitest,
  and `@vscode/test-electron` for extension tests.
- Language client and server wired together.
- The extension activates when the workspace contains `hybris/bin/platform` or a
  `localextensions.xml`.
- Pick the XML parser library. It must report element and attribute positions.
- Done when F5 opens the fixture workspace, the status bar shows "SAP Commerce", and
  the server answers a test request.
- Outcome: htmlparser2 for XML, TypeScript 6.0, VS Code `^1.101.0`. Reasons and
  benchmark in [docs/decisions/0001](docs/decisions/0001-tooling-and-xml-parser.md).
  A `fixtures/minimal` project with just the two marker files was added for the
  activation test; 0.2 builds the full fixture. No CI, since the repository has no remote.
  The extension tests (`npm run test:extension`, `npm run test:smoke`) cover what F5
  checks by hand. On the reference project, startup to a ready language server takes
  about 1.6 s, mostly the workspace search for marker files; look at this again in 0.3.

**0.2 Fixture project and smoke script** (1 day). Needs: 0.1.
- A synthetic `hybris/` tree written by us: a stub platform with a few core types, and
  three custom extensions with `items.xml`, `beans.xml`, Spring XML, ImpEx, Java
  sources, generated `bootstrap/gensrc` stubs and tests.
- `localextensions.xml` using both explicit entries and path autoload.
- A smoke script that runs discovery against a real project path from an environment
  variable.
- Done when the fixture is committed and the smoke script prints the extension count
  for a real project.
- Outcome: `fixtures/shop` (9 extensions across platform, modules and custom, laid out
  like the reference project) and `fixtures/custom-only` (CCv2-style, no platform),
  replacing `fixtures/minimal`. [fixtures/README.md](fixtures/README.md) lists the cases
  each one covers. `npm run smoke` prints a report for `HYBRIS_SMOKE_PROJECT`, or for
  the shop fixture with exact expected counts when it's unset. On the reference project
  it finds 622 extensions (21 platform, 577 modules, 24 custom) in about 1.2 s. The
  extension tests now run on both fixtures.

**0.3 Project discovery** (3–4 days). Needs: 0.2.
- Parse `localextensions.xml`: `extension name`, `dir`, `path dir autoload`,
  `${HYBRIS_BIN_DIR}`.
- Find each `extensioninfo.xml`, build the `requires-extension` graph and load order,
  always include platform extensions, warn about missing ones.
- Every extension in `bin/platform/ext` is loaded automatically (the platform's own
  `extensions.xml` says so), and an extension that a loaded one requires is loaded even
  if `localextensions.xml` doesn't list it. Both cases are in `fixtures/shop`.
- Replace the file counting in `packages/core/smoke/project.smoke.ts` with the
  discovery result.
- Done when `core` returns the extension list and load order for the fixture and a
  real project, with unit tests for each `localextensions.xml` form.
- Outcome: `discoverProject` in `core`, run by the language server at startup; the
  status bar tooltip shows the extension count. Checked against the reference project's
  server log: the same 155 loaded extensions, and an order that respects every
  requirement (104 of 155 in the identical position). Rules and the comparison are in
  [docs/decisions/0002](docs/decisions/0002-extension-discovery.md). Also added: a
  position-aware XML tree (`core/src/xml.ts`, which 1.1 builds on), and a faster
  installation check that looks in the usual folders before searching the workspace.
  Startup on the reference project went from about 1.6 s to 0.45 s, discovery included.

**0.4 Java classpath spike** (2–3 days, timeboxed). Needs: 0.2.
- Open a real project with Red Hat Java using the Eclipse project files the extensions
  ship. Record import time and memory.
- Try limiting the import with `java.import.exclusions` to custom extensions plus platform.
- Run one `@UnitTest` and one `@IntegrationTest` through Test Runner for Java with
  `java.test.config`.
- Check that the Java extension's compile output doesn't clash with ant's `classes` folders.
- The reference project builds with SAP's Gradle plugin (`sap.commerce.build`) from a
  `build.gradle.kts` at its root, and 17 of its 24 custom extensions have Eclipse files.
  Check what Red Hat Java's automatic Gradle import does with that, and whether it
  should be turned off for these workspaces.
- Done when `docs/spikes/java-classpath.md` records the results and picks the route
  for phase 3.
- Outcome: decided from the projects' files without starting the Java extension (see
  [docs/spikes/java-classpath.md](docs/spikes/java-classpath.md)): importing the Eclipse
  files means ~480 projects, 9 of the ant project's custom extensions compile into ant's
  `classes` folder, and 11 depend on an Eclipse-only user library. Phase 3 builds the ant
  route; the fast route moves to 6.8 with a generated classpath instead.

### Phase 1: Type system navigation

**1.1 XML layer and type index** (4–5 days). Needs: 0.3.
- Parse every `*-items.xml` in load order, keeping source positions.
- Model types, attributes, relations (both ends), enums and their values, collection,
  map and atomic types. Resolve inheritance.
- Done when `core` answers "all attributes of `Product`, inherited and from relations,
  with their locations" on the fixture and a real project. Record indexing time.
- Outcome: `core/src/itemsXml.ts` and `typeIndex.ts`. Also covers Java primitives
  (`boolean`, `int`, …) and the collection types the platform generates for relation
  ends (`<relation><qualifier>Coll`). Reference project: 130 `items.xml`, 2,261 types,
  `Product` with 98 attributes from 14 extensions, 0 unresolved references, ~110 ms.

**1.2 Incremental updates and disk cache** (2–3 days). Needs: 1.1.
- Re-index only changed files on save or file change.
- Cache the index in workspace storage, keyed by file path and modification time.
- Done when an `items.xml` edit shows up within a second, and a second startup on a
  real project is clearly faster. Record both timings.
- Outcome: the server keeps a per-file cache in workspace storage. Reference project:
  types 109 ms → 4 ms with the cache. An unsaved edit is in the index after ~350 ms.
  Changes to `localextensions.xml` or any `extensioninfo.xml` rerun discovery.

**1.3 Schema hookup with Red Hat XML** (1 day). Needs: 0.1.
- Declare the dependency and point it at the XSDs inside the user's platform folder
  (not bundled) for `items.xml`, `beans.xml`, `extensioninfo.xml` and Backoffice config.
- Done when schema errors and completion appear in those files.
- Outcome: optional, through Red Hat XML's `addXMLFileAssociations` API, registered once
  it's active (it isn't activated early). Tested with Red Hat XML installed from the
  Marketplace into the test VS Code, against a synthetic `items.xsd` in the fixture: a
  planted error is reported and element completion works, even though the files declare
  `xsi:noNamespaceSchemaLocation="items.xsd"`. Backoffice config schemas are left
  for 6.6.

**1.4 `items.xml` navigation and hover** (3–4 days). Needs: 1.1.
- Go to definition on `extends`, attribute types, relation ends and enum references.
- Find references of a type across all `items.xml` files.
- Hover shows the type's attributes merged from every extension, and where each comes from.
- Done when covered by tests on the fixture and checked on a real project.
- Outcome: also hover and definition for attribute qualifiers (including relation ends)
  and enum values. On the creating declaration, go to definition lists the extensions
  that add to the type. Checked on the reference project.

**1.5 Type search** (1 day). Needs: 1.1.
- Workspace symbols and a "Find SAP Commerce type" picker. DTO beans and Spring beans
  are added in 2.3 and 2.4.
- Done when Ctrl+T finds `Product` and opens its declarations.
- Outcome: Ctrl+T (ranked: prefix, then contains, then fuzzy) and **SAP Commerce: Find
  Type**, also in the tree's title bar. No default keybinding: the obvious ones were taken.

**1.6 Extensions tree view** (2–3 days). Needs: 0.3.
- A sidebar tree with custom and platform extensions, their dependencies, and quick
  open of `extensioninfo.xml`, `items.xml`, `beans.xml`, Spring XML and `project.properties`.
- Done when the tree matches `localextensions.xml` on a real project.
- Outcome: **SAP Commerce Extensions** in the Explorer, grouped Custom, Modules,
  Platform, with why each is loaded, key files, Requires and Required by. Reference
  project: Custom (24), Modules (110), Platform (21).

**1.7 `localextensions.xml` and `extensioninfo.xml` support** (2–3 days). Needs: 0.3.
- Go to definition and completion on extension names.
- Checks for unknown extensions and duplicate dependencies.
- Done when the checks show on fixture files with planted errors.
- Outcome: plus hover on extension names. Discovery problems are published as
  diagnostics (information only when the platform isn't installed).

**1.8 ImpEx and FlexibleSearch highlighting and snippets** (2–3 days). Needs: 0.1.
- TextMate grammars and snippets for `.impex` and `.fxs` files.
- Done when a sample of real ImpEx files highlights correctly.
- Outcome: grammars tested with VS Code's TextMate engine. On all 3,113 ImpEx files of
  the reference project every one of the 21,615 headers is recognized and no quoted
  value runs away (a value is quoted only when its field starts with a quote).

**1.9 Read-only SAP code** (1–2 days). Needs: 0.3 (the first part needs only 0.1).
- Contribute a `configurationDefaults` entry for VS Code's `files.readonlyInclude`
  (a resource-scoped setting, so extensions may set its default) with
  `**/hybris/bin/platform/**`, `**/hybris/bin/modules/**` and `**/hybris/bin/ext-*/**`.
- A user's or project's own `files.readonlyInclude` is merged with the default by VS Code,
  so nothing needs checking. (A first version offered to add the patterns back, assuming
  VS Code replaces the default; 7.4 showed it merges, and the prompt was removed.)
- `gensrc` folders of custom extensions are read-only too, through the same default
  (`**/hybris/bin/custom/**/gensrc/**`). Out-of-the-box extensions in other locations
  were dropped: nothing tells them apart from project code.
- Done when platform and module files on the fixture and the reference project open
  read-only with a lock in the Explorer, custom extensions stay editable, and
  **File: Set Active Editor Writeable in Session** still unlocks a single file.
- Outcome: as above; edits to platform, module and generated files are refused in the
  extension tests, custom files stay editable. Known limitation: when the `hybris` folder
  itself is opened as the workspace, the `**/hybris/bin/…` patterns don't match, because
  VS Code evaluates them relative to the workspace folder.

**Checkpoint v0.1**: install the VSIX and use it on a real project.

### Phase 2: Generated code and Spring

**2.1 Java file finder** (1 day). Needs: 0.3.
- Fully qualified name or simple class name → file, across `src`, `testsrc`, `web/src`
  and `bootstrap/gensrc`.
- Outcome: `core/src/javaFiles.ts` (also `gensrc`, `web/testsrc`, nested classes) and
  `javaOutline.ts`, a text-based outline: package, imports, types, methods, String
  constants, `@Resource`/`@Qualifier` names. Reference project: 334 source folders; 3,733
  of 7,336 Spring bean classes have source in the project (the rest are in jars).

**2.2 `items.xml` ↔ Model class** (3–4 days). Needs: 1.1, 2.1.
- Type → `<Type>Model.java` in `bootstrap/gensrc`; attribute → getter and setter.
- Back from a Model class and its getters to every `items.xml` that declares them,
  with "Go to items.xml" links in the editor.
- Done when both directions work on the fixture and a real project.
- Outcome: code lenses above item and enum types in `items.xml` (`ProductModel.java`)
  and above generated Model and enum classes (`items.xml: core, catalog +2`). Go to
  definition on a getter, setter or attribute constant in a Model class goes to the
  attribute; on an attribute in `items.xml` it includes the Model getter.

**2.3 Bean index and `beans.xml` navigation** (4–5 days). Needs: 0.3, 2.1.
- Index every `*-beans.xml`: beans, enums, properties, `extends`, merged across extensions.
- Navigation inside `beans.xml`, bean ↔ generated DTO class, beans added to search.
- Outcome: `core/src/beansXml.ts`. Definition, references and hover in `beans.xml`
  (including class names inside generic property types), code lenses to the generated
  DTO and back, DTO beans in Ctrl+T and **Find Type**. Reference project: 118 files,
  1,190 beans.

**2.4 Spring bean index** (3–4 days). Needs: 0.3.
- Find Spring XML the way the platform does: each extension's application and global
  context properties, imports, and web contexts.
- Index beans, aliases, `parent` and `class`. Work out which bean an alias points to by
  extension load order. Keep core and web contexts separate.
- The load order matches SAP's only where extensions depend on each other (see
  [docs/decisions/0002](docs/decisions/0002-extension-discovery.md)). When two extensions
  with no dependency path between them define the same alias, report it as ambiguous
  instead of picking one.
- Before starting, check how far `Devista.hybris-vscode` already goes here.
- Outcome: `core/src/springXml.ts` and `springIndex.ts`: global, core and one web
  context per web module (`web.xml` plus `additionalWebSpringConfigs`), imports
  followed, `${…:default}` placeholders and SpEL skipped. Reference project: 15 global
  and 274 core files, 18 web contexts, 8,240 beans, 4,794 aliases; 2 of 17,356 core
  references don't resolve; ~200 ms, ~60 ms from the cache. 10 aliases are won by an
  extension that doesn't require the one it replaces (see
  [docs/decisions/0003](docs/decisions/0003-spring-contexts.md)). Devista's README
  mentions bean-ID navigation and hover, but not alias resolution, web contexts or
  uncertainty; it wasn't installed to compare. OCC add-on files under
  `resources/occ/v2/*/web/spring` aren't assigned to a web context yet; they're read in
  the core context.

**2.5 Spring navigation** (4–6 days). Needs: 2.1, 2.4.
- `class` → Java file (through Red Hat Java when it's running, so classes in jars open too).
- `ref`, `parent` and alias → declaration, and which bean wins for an alias.
- Java class → where it's declared as a bean. `@Resource(name=…)` → bean.
- Outcome: also references, hover (alias chain, what's replaced, uncertainty) and
  completion of bean names; `value="a.b.C"` class values; `@Qualifier`. Web module code
  resolves in its web context. The fallback to Red Hat Java for classes in jars works with
  the classpath from 6.8 (checked there).

**2.6 Links in Java hovers** (1 day). Needs: 2.2, 2.5.
- When Red Hat Java is installed, add "Open in items.xml" and "Show bean declarations"
  to its Java hovers.
- Outcome: through `registerHoverCommand`, once the Java extension is active: "Open in
  items.xml", "Open in beans.xml", "Show Spring beans (n)" for the class name under the
  cursor. The server side is unit-tested; the hover in Red Hat Java is checked in 6.8.

**2.7 Diff and PR views** (1–2 days). Needs: 1.4, 2.5.
- Make all navigation work in diff editors and GitHub PR views, using the local
  checkout's index.
- Outcome: documents with other schemes are mapped to files by their path, or their path
  relative to a workspace folder. Tested with a virtual document provider standing in
  for both; not tried with the GitHub Pull Requests extension itself.

**Checkpoint v0.2**: use it for real code reviews.

### Phase 3: Test running

The spike in 0.4 picked the ant route (3.A). 3.B moved to 6.8, redesigned.

**3.B1 Fast route: Java project setup** (6–9 days). Needs: 0.4.
- From our project model, set up what Red Hat Java needs to load the right extensions
  with a correct classpath, and keep the import small enough to be fast.
- Done when Java go to definition works across custom extensions and into platform
  jars on a real project. Record import time.

**3.B2 Fast route: test settings** (2–3 days). Needs: 3.B1.
- Provide `java.test.config` entries for unit and integration tests: VM arguments,
  working directory, platform home.
- Detect a missing junit tenant and tell the user to run `ant yunitinit`.

**3.A1 Fallback route: test discovery** (3–4 days). Needs: 0.3.
- Scan `testsrc` for SAP test annotations. Show tests in Test Explorer grouped by
  extension and kind, with run buttons in the editor.
- Outcome: `core/src/testDiscovery.ts`: classes in `testsrc` and `web/testsrc` of custom and
  other non-SAP extensions, with `@UnitTest`, `@IntegrationTest`, `@ManualTest`, `@DemoTest`
  or `@PerformanceTest`, and their `@Test` methods (Unicode names included: one real test
  has a Cyrillic letter in its name). Ant project: 370 classes, 1,821 methods in ~150 ms;
  Gradle project: 134 classes, 860 methods.

**3.A2 Fallback route: run through ant** (4–5 days). Needs: 3.A1.
- Run `ant unittests` / `ant integrationtests` filtered by extension and package.
- Read the JUnit XML reports into Test Explorer results and stream the ant output.
- Outcome: one run profile per test kind; one ant run per installation for everything
  selected (classes listed in `testclasses.packages`, package patterns when the list gets
  long). Results come from `log/junit/TESTS-TestSuites.xml` when ant wrote it during the
  run, with the failing line taken from the stack trace. Settings: `hybris.tests.javaHome`,
  `hybris.tests.environment` (for `HYBRIS_OPT_CONFIG_DIR` and the like), `antArguments`,
  `buildFirst`. Turned off in untrusted workspaces, and those settings are restricted.
  Tested end to end with a fake ant in the fixture, and with real ant on the ant project:
  `CustomBaseStoreServiceImplTest`, 35 of 35 passed in 42 s. Integration tests use the
  same code path but weren't run for real (they need an initialized junit tenant).

**3.3 Attach to running server** (0.5–1 day). Needs: 0.1.
- A ready-made debug configuration for a server started in debug mode.
- Outcome: **SAP Commerce: Attach Debugger to Server** reads the port from
  `tomcat.debugjavaoptions` (8000 in both reference projects) and attaches through
  Debugger for Java, or says it's needed. Not tried against a running server.

**Checkpoint v0.3 = release 1.**

### Phase 4: ImpEx

**4.1 Parser: headers** (3–4 days). Needs: 0.1.
- Header modes, type, attributes, modifiers, nested references such as
  `catalogVersion(catalog(id),version)`. Error-tolerant, with positions.
- Outcome: `core/src/impex/parser.ts`. Besides the above: `Type.qualifier` and
  `Type.$macro`, `&docId` columns, modifiers before or after the parentheses, quoted
  modifier values with doubled quotes (`'yyyy-MM-dd''T''HH:mm'`), commas inside a value
  (`dateformat=MMM d, yyyy`), header types given as a macro, and `[$u]` with
  `$u=unique=true` (a macro standing for modifiers). Macro references are expanded from
  the definition above them; spans inside an expansion point at the reference.

**4.2 Parser: values and sections** (3–4 days). Needs: 4.1.
- Data rows, quoted and multi-line values, macros including `$config-`, comments,
  Groovy/BeanShell lines, user rights sections.
- Done when it parses every ImpEx file in a real project without crashing, and the
  errors it reports are real.
- Outcome: all 3,113 files of the reference project and 4,972 of the ant project parse
  without crashing, in about 1.4 and 2.7 seconds. The 15 errors in each are real: SAP files
  with rows above any header (meant to be pasted, or test input). Spreadsheet padding
  (`;;;;` lines, trailing `;` on headers and macros) is ignored.

**4.3 Go to definition and find usages** (4–5 days). Needs: 4.2, 1.1.
- Types and attributes → `items.xml`, macros → declaration, usages across all ImpEx
  files in the workspace.
- Outcome: `core/src/impex/navigation.ts`, `server/src/impexIndex.ts`. Definition for
  header types, `Type.` qualifiers, attributes (through references, macros and
  inheritance, to the declaring `items.xml`), relation `source`/`target`, macros, and
  `$config-` keys (to the line in `project.properties` or `local.properties`). Find usages
  of a macro in its file, and of types and attributes across the ImpEx files of custom
  extensions; find references in `items.xml` includes them too. An attribute counts as
  used on the type that declares it (`INSERT_UPDATE ShopProduct;code` uses `Product.code`);
  what a macro brings in is reported at the macro reference. The index is built a few
  seconds after startup (2,056 files in about 2 seconds on the ant project), then a
  query takes a few milliseconds. Hover for modes, types, attributes, modifiers, macros
  (their value) and `$config-` keys (the property value). Also for ImpEx files outside
  the installation and unsaved ones, when the workspace has one installation.

**4.4 Completion** (4–5 days). Needs: 4.2, 1.1.
- Modes, types, attributes (inherited and from relations), modifiers and their values,
  macros, enum values.
- Outcome: `core/src/impex/completion.ts`. Also inside references (`catalogVersion(catalog(`
  offers Catalog's attributes), after `Type.`, relation `source` and `target`, `$config-`
  keys, and in data rows enum values and true/false by the column. Own attributes come
  first, then inherited ones. Typing `;`, `(`, `,`, `[`, `=` or `$` opens the list.

**4.5 Validation: references** (3–4 days). Needs: 4.2, 1.1.
- Unknown type, attribute, macro or modifier; unused macro; name case mismatch.
- Outcome: `core/src/impex/analysis.ts`; diagnostics for open ImpEx files, saved or not.
  The modifier lists come from `ImpExConstants.Syntax.Modifier` (impexserver.jar, 2211)
  plus the interceptor switches. Severities were picked by running the checks on every
  file of both real projects:
  - unknown type or attribute: error (information when the platform isn't installed).
    Not reported when a supertype isn't declared, inside maps and atomic values, or for
    enum values when `EnumerationValue` isn't indexed;
  - unknown macro: warning (add-on files get their macros prepended at import);
  - unknown modifier: warning, but any modifier is fine on `@` columns and on columns with
    a translator or cell decorator;
  - case mismatch and unused macros: hints, unused macros shown faded.
  On the ant project's custom files this finds 101 unknown attributes (mostly attributes
  set on a type that only a sibling or a subtype declares), 5 unknown types, and 8
  `[append=true]` written where `[mode=append]` was meant.
  Side fixes: enums and relations extend `EnumerationValue` and `Link` in the type index,
  and attribute qualifiers are trimmed (a qualifier with a trailing space exists in real
  code).

**4.6 Validation: values and structure** (3–4 days). Needs: 4.5.
- Invalid modifier values, `lang` on a non-localized attribute, unknown config property
  (indexes `project.properties` and `local.properties`), wrong column count, missing
  unique key.
- Outcome: as planned. "Wrong column count" is a row with more values than columns
  (trailing `;` don't count): a warning, 183 of them in the ant project's custom files,
  mostly a value shifted by one column. A missing unique key is a warning for UPDATE and
  REMOVE and information for INSERT_UPDATE. Added later: values of enum columns
  (`status`, `status(code)`, `status(code, itemtype(code))`, collections of enum values) must
  be values of the enum; dynamic enums and columns with a translator are left out. On the
  ant project's custom files that's about 200,000 values in 2,700 columns, all valid; one
  wrong value in SAP's sample data.

**4.7 Formatter** (3–4 days). Needs: 4.2.
- Column alignment per block.
- Outcome: `core/src/impex/format.ts`, as Format Document and Format Selection, for ImpEx
  files only (registered dynamically so it doesn't compete with the XML and Java
  formatters). The `;` of a header and its rows line up, with one space after each;
  trailing empty fields go. Blocks with a multi-line header or value are left alone. On
  all 8,085 files of both projects formatting keeps every value and a second run changes
  nothing.

**4.8 Row to FlexibleSearch** (1–2 days). Needs: 4.2, 1.1.
- Build a query from the current data row.
- Outcome: `core/src/impex/flexibleSearch.ts`. **SAP Commerce: Open Row as FlexibleSearch
  Query** in the editor context menu of ImpEx files opens the query next to the file.
  Conditions come from the unique columns (all columns when none is unique); references
  become `{{ }}` subqueries, their value split by the path delimiter; empty parts take the
  column's default; macros and `$config-` keys are replaced; `lang` gives `{name[de]}`;
  numbers and booleans aren't quoted; a subtype in the first field is the type searched.
  It's a command rather than a code action so that data rows don't all show a light bulb.

### Phase 5: FlexibleSearch and Polyglot Query

**5.1 FlexibleSearch parser** (4–5 days). Needs: 0.1.
- Clauses, `{Type AS a JOIN …}`, `{a:attr[lang]}`, `{{subqueries}}`, `?params`.
  Error-tolerant, with positions.
- Outcome: `core/src/flexibleSearch/parser.ts`. SQL stays tokens; the parser finds the
  FROM blocks (types, aliases, `Type!`, joins, comma-separated types), the attribute
  braces (`.` or `:`, `[lang]`, `:o` and other one-letter markers) and subqueries, with
  correlated subqueries seeing the aliases around them. `}}` is never a token, so
  `ON {a.x} = {b.pk}}` closes a column and a block. FROM inside a function
  (`EXTRACT(YEAR FROM …)`) doesn't start a FROM clause, and any word after AS is an alias
  (`{Order AS or}` is in SAP's code). Checked on the queries written out in full in the
  Java and XML of both projects (737 and 991, of which about 90 Polyglot): no crashes, all
  parsed in about 20 ms; the 13–14 errors left are in strings that aren't whole queries
  (test input, log messages, pieces glued together in code).

**5.2 FlexibleSearch formatter** (1–2 days). Needs: 5.1.
- Outcome: `core/src/flexibleSearch/format.ts`: clauses on their own lines, AND and OR of
  WHERE indented, joins lined up under the first type, short subqueries inline and long
  ones on lines of their own, keywords in capitals. Only whitespace and keyword case
  change; text with syntax errors is left alone. On all real queries the tokens stay the
  same and a second run changes nothing.

**5.3 FlexibleSearch completion and validation** (4–5 days). Needs: 5.1, 1.1.
- Completion for types, attributes and aliases.
- Checks for unknown type, attribute or alias, localized marker on a non-localized
  attribute, unsupported language, and colon separator.
- Outcome: `core/src/flexibleSearch/analysis.ts`. Checks: unknown type (with the platform
  only), unknown alias, unknown attribute (when the type and its supertypes are all
  declared), `[lang]` on an attribute that isn't localized, a language not in `lang.packs`
  (`[ANY]` is fine), the same alias twice, and a hint for a type written in another case.
  "Colon separator" became a hint when a query mixes `.` and `:`, since both work. Tuned
  on the real queries:
  - an attribute without an alias is looked up on every type of the query, as SAP's and
    the ant project's code relies on;
  - no case hint for attributes: `{PK}` is everywhere;
  - a statement without FROM is a piece of a query (a search restriction, a WHERE added in
    code), so its aliases aren't checked.
  What's left are real problems, mostly in tests that build invalid queries on purpose,
  and an alias `ug` used with `{UserGroup AS u}` in an SAP test.
  Also go to definition, find references and hover for types, aliases, attributes and
  parameters (find references on an attribute includes ImpEx usages), and completion of
  types, aliases (with the separator the file uses), attributes, languages and keywords.
  Works in `.fxs` and `.flexsearch` files, saved or not, like the query opened from an
  ImpEx row.

**5.4 Polyglot Query** (3–4 days). Needs: 5.3.
- Parser, highlighting, completion and validation, reusing the FlexibleSearch parts.
- Outcome: `.pgq` files, with their own grammar and snippets. The FlexibleSearch parser
  reads `GET {Type} …` too; checks add aliases (not allowed), more than one type,
  subqueries, literal values and anything besides comparisons, IS [NOT] NULL, AND, OR, NOT
  and ORDER BY, and a `.pgq` statement that doesn't start with GET. SAP's 90-odd Polyglot
  queries pass these checks.

**Checkpoint v0.5 = release 2.**

### Phase 6: Deeper checks

**6.1 `items.xml` structural checks** (3–4 days). Needs: 1.1.
- Missing deployment table, duplicate or repeated deployment typecode, unknown type references.
- Outcome: `core/src/itemsChecks.ts`, in the Problems panel for the custom extensions'
  `items.xml` files, from startup and after every change. Checks: unknown types (with the
  platform), types created in an extension that this one doesn't require, `autocreate="false"`
  for a type nobody creates, a type created twice, a concrete type stored in genericitems
  (no deployment on it or a supertype below GenericItem), a many-to-many relation without
  deployment, typecodes that aren't numbers or are SAP's (up to 10000), typecodes and
  tables used twice, attributes declared twice (a warning when a relation end is involved,
  since that builds), an attribute of a supertype changed without `redeclare="true"`, a
  `redeclare` with nothing to redeclare, and enum values declared twice. About 30 ms on the
  ant project. Findings there: a type and a relation declared twice in one file, two
  relations giving one type the same attribute. Side fix: type references are trimmed
  (`type=" localized:java.lang.String"` exists and builds).

**6.2 `items.xml` best-practice checks** (2–3 days). Needs: 6.1.
- Mandatory without initial or default value, naming case, `jalo`/`cmp` persistence,
  ordered or list "many" side of a relation.
- Outcome: type codes with a small first letter, qualifiers with a capital one (`URL` is
  fine), `jalo`/`cmp` persistence, a dynamic attribute without an attribute handler, and
  `ordered="true"` or `collectiontype="list"` on a "many" end (information). "Mandatory
  without a default" was narrowed after the real projects: as planned it flagged every
  mandatory `code`, which is always set when an item is created. It now reports a mandatory
  attribute without a default added to a type of another extension, whose existing items
  then have no value: three on the ant project (on PointOfService and B2BDocument).
- Also, from review: an outline of `items.xml` and `beans.xml` that names things (type
  codes, qualifiers, relation ends, bean classes) instead of showing element names, with
  Red Hat XML's outline turned off for those files through a default for its
  `xml.symbols.excluded` setting.

**6.3 `beans.xml` checks** (2 days). Needs: 2.3.
- The IntelliJ plugin's 10 checks.
- Outcome: `core/src/beansChecks.ts`, in the Problems panel for the custom extensions'
  `beans.xml` files, after the plugin's list: a bean or enum declared twice in a file
  (hint), a property or enum value declared twice in a bean (error), a property another
  extension declared with another type (warning), a Java keyword as a property name, `<`
  written unescaped in a type (error) or a class (warning), and as hints `>` unescaped in a
  type and a `java.lang.` prefix. The plugin's "reference not resolved" became an unknown
  class in a package that holds only our own beans; elsewhere a class may come from a jar
  (SAP's `AbstractEvent` would have been reported). Severity of an unescaped `>` lowered
  from warning to hint: it's valid XML, and SAP's own files write it (358 on the ant
  project). Findings there: beans declared twice in one file, generic bean classes with a
  raw `<`.

**6.4 Queries in Java strings: detection and errors** (3–4 days). Needs: 5.3, 2.2.
- Find FlexibleSearch in Java string literals, including ones joined with
  `ProductModel._TYPECODE`, and report errors inside them.
- Outcome: `core/src/flexibleSearch/javaQueries.ts`. A query is rebuilt from string
  literals and text blocks joined with `+`, and from the appends of a `StringBuilder` or
  `StringBuffer`. Constants are replaced by what they stand for: `XModel._TYPECODE`,
  `XModel.ATTRIBUTE` (inherited ones too), the older `X.ATTRIBUTE` and `GeneratedX.ATTRIBUTE`,
  `…Constants.TC.X`, and String constants of the same file. Every character remembers
  where it was written, so problems land on the Java text that has them. What can't be
  resolved (variables, method calls, other classes' constants) makes the query incomplete:
  then syntax errors, unknown aliases and attributes without an alias aren't reported,
  since the missing part may explain them. So are pieces of queries: a constant that other
  expressions build on, a string grown with `+=`, appends spread over statements (they may
  be conditional). Problems are reported only on literal text, and never on a constant's
  value (that's reported where it's declared). Format templates (`%s`, `{0}`) and regular
  expressions are skipped. On the two projects: 107 and 526 queries in custom code (the
  latter 182 with constants, 737 constants resolved, 192 not), about 1,000 in SAP code;
  0.3 ms per Java file. What's reported are real problems, mostly in tests that build
  invalid queries on purpose. Polyglot Query gained `IN` and `LIMIT`, which SAP's own code
  uses.

**6.5 Queries in Java strings: completion and navigation** (3–4 days). Needs: 6.4.
- Outcome: go to definition, find references and hover inside the strings of a query, as in
  a `.fxs` file, with alias references found across the joined strings. Completion works in
  a query still being written (a string with SELECT or GET and a brace). Red Hat Java's own
  results stay; ours are added only inside query strings.

**6.6 Backoffice config: references** (3–4 days). Needs: 1.1.
- Type and attribute references in Backoffice config files.
- Outcome: `core/src/backofficeConfig.ts` reads `*-backoffice-config.xml`, matching
  elements by namespace, since prefixes differ between files (`list-view:`, `listView:`,
  `lv:`). Type codes: `context@type`, `context@parent` when merged by type, explorer-tree
  `type-node@code`, wizard `initialize@type`. Attributes of the context's type: list-view
  `column@qualifier`, editor-area `attribute@qualifier`, search `field@name` and
  `sort-field@name`, as paths (`product.catalogVersion`), and wizard
  `property@qualifier="newWarranty.code"` relative to its `initialize` variable. Go to
  definition, hover and completion on all of them, per path segment. Unknown types and
  attributes are warnings (Backoffice shows an empty column, it doesn't break), not
  reported for columns drawn by a `spring-bean` renderer, for context types that name a
  component or a wizard (`quicklist`, `…Wizard`), or for attributes that a subtype has.
  On about 5,000 references in SAP's own config, 19 and 58 findings remain, mostly
  attributes and types of extensions that aren't loaded; none in the custom config of
  either project.

**6.7 Backoffice config: `merge-by` and `parent` checks** (3–4 days). Needs: 6.6.
- Outcome: `core/src/backofficeChecks.ts`: `merge-by` is one of type, module, principal,
  source, component, authority (what SAP's config uses); with `merge-by="type"`, `parent`
  must be a supertype of the context's type; with `merge-by="module"` it must be `auto` or a
  loaded extension. SAP's config has a few real cases (`parent="GenericItem"` on
  ComposedType and on an enum, whose supertypes don't include it). Problems of the custom
  extensions' Backoffice config are in the Problems panel, updated as files change.

**6.8 Fast test route and Java navigation through Red Hat Java** (7–12 days, optional). Needs: phase 3.
- Generate the classpath from our project model and give it to Red Hat Java as an
  unmanaged folder: custom sources in `java.project.sourcePaths`, platform and module jars
  in `java.project.referencedLibraries`, output outside the project, Eclipse and Gradle
  import off. Measure import time and memory first; the Eclipse files can't be used as they
  are (see the 0.4 spike).
- Then Test Runner for Java settings for unit and integration tests, and verify the parts
  of 2.5 and 2.6 that need the Java extension.
- Outcome: **SAP Commerce: Set Up Java Navigation** (`client/src/javaSetup.ts`) writes, after
  asking, workspace settings that make Red Hat Java see the project as one unmanaged folder.
  `core/src/javaClasspath.ts` builds the classpath from the loaded extensions: the source
  folders of our own extensions, plus SAP's web code that ships as sources only
  (`commonweb/src`, addons' `acceleratoraddon/web/src`, which ant compiles into each
  storefront); the jars of the platform (bootstrap, `lib`, JDBC drivers, Tomcat) and of each
  loaded extension, one per library; `models.jar` with `bootstrap/gensrc` attached; and SAP's
  module `classes` folders, packed into jars (`core/src/jarWriter.ts`, a stored zip) in the
  extension's storage with their `src` attached. It also sets `**/hybris/**` in
  `java.import.exclusions`, turns Gradle and Maven import off, the server to Standard mode
  and at least 4 GB of heap, and makes a JDK of the platform's Java version the default
  runtime (from `build.number`: 2011 and 2105 → 11, 2205 and 2211 → 17, `2211-jdk21` → 21,
  as SAP's jars are compiled; looks in `hybris.tests.javaHome`, known
  runtimes, `JAVA_HOME`). With Test Runner for Java, it adds an "SAP Commerce unit tests"
  configuration: run in the platform folder with `ext/core/resources` and our `resources`
  folders on the classpath. A fingerprint of the classpath offers an update when extensions
  or SAP's classes change.
- What it took, found on the ant project: SAP's `hybris/config` holds an Eclipse `.project`,
  which Red Hat Java imported instead of the folder (hence the exclusion); 2 GB of heap ran
  out; class folders in `referencedLibraries` are ignored (hence the packing); Red Hat Java
  doesn't keep the order of libraries, so with several versions of a library (three
  `commons-lang3`, four `jackson-core`) an arbitrary one won and broke compiles; its own
  JRE is Java 25, for which Byte Buddy under SAP's Mockito refuses to mock; and SAP finds the
  platform through `core-items.xml` on the classpath as soon as a test creates a Model.
- Verified in a test VS Code with Red Hat Java 1.58 on the ant project (184 extensions): the
  command takes 1–3 s (packing 99 jars the first time); 91 source folders and 736 libraries.
  After a clean import, go to definition from custom code reaches SAP's classes in
  `coreserver.jar`, `platformservices.jar`, `commerceservices.jar` (packed), `models.jar`
  and Spring's jars within about a minute; a `class` in Spring XML goes to the class in
  `coreserver.jar` through Red Hat Java (2.5); its hover over a Model class has our
  "Open in items.xml" (2.6). The Java server's memory was 1.3–1.5 GB in early runs and up to
  about 3 GB once Test Runner for Java was installed and the JDK was 21. Unit tests on the
  classpath Red Hat Java resolves, with our configuration and JDK 21: 1,824 of the 1,875
  `@UnitTest` methods pass; 33 of the failures are in a bundled payment extension whose
  library is on the classpath twice under two names, the rest are tests of web filters and
  security. On the Gradle project (2211-jdk21.18) the same checks pass, definitions resolve
  within 15 s, the build has no errors, about 2.2 GB; of its JUnit 4 unit tests, 5 of about
  600 fail (one needs a Spring context). JUnit 5 classes were left out of these command-line
  runs; Test Runner for Java runs both. `client/test/javaNavigation.test.ts` checks all of
  this in two runs (see `.vscode-test.mjs`).
- Integration tests stay with ant (3.A): they need a started platform with the junit tenant.

### Phase 7: Hardening and release

There's also a short performance check at every checkpoint.

**7.1 Performance pass** (2–3 days). Startup, indexing time and memory on the largest
real project available.
- Outcome: `server/smoke/performance.smoke.ts` measures it. On the ant project (184
  extensions, 3,285 types): startup 0.8 s without the cache and 0.3 s with it, 75 MB of
  heap; on every configuration change the items.xml, beans.xml and Backoffice checks take
  under 30 ms together; editing its largest items.xml (555 KB) costs 11 ms to parse and 6 ms
  to rebuild the types; completion lists and symbols under 5 ms; finding the queries in a
  large DAO a few ms. Fixed: the ImpEx usage index took 2 s in one go, so requests waited.
  It now reads only header and macro lines (data files are mostly rows) and gives way every
  40 ms: 0.9 s in all, and the server waits at most 81 ms. Open ImpEx files are read again
  only when their text changed (a 15.8 MB data file took 160 ms on every find references).

**7.2 Windows paths and edge cases** (1–2 days).
- Outcome: prepared, not run on Windows. Folders are compared without case and with either
  separator on Windows (`core/src/paths.ts`), and drive letters get one spelling (`c:`, as
  VS Code writes them), so an absolute `C:\…` folder in `localextensions.xml` still
  matches the documents VS Code opens. The ant runner already uses `cmd.exe`,
  `setantenv.bat` and `taskkill` (3.A2), and limits command lines to what Windows allows.
  Running the tests on Windows is still to do.

**7.3 Docs and VSIX packaging** (2–3 days). README, settings reference, local VSIX build.
- Outcome: a user guide in `packages/client/README.md`, which is also the extension's page
  in VS Code: requirements, features by area, settings reference (including the defaults it
  sets for `files.readonlyInclude` and `xml.symbols.excluded`), commands, known
  limitations. `npm run package` builds `vscode-hybris.vsix` (352 KB: the two bundles,
  language files, manifest and guide) with `@vscode/vsce`; checked by installing it into
  a separate VS Code profile.

**7.4 More real projects** (2–3 days). The smoke reports, the extension's tests and the Java
setup on every SAP Commerce project at hand from 2022 on, 2011 or newer: twelve, from 2011 to
2211-jdk21, with `hybris/` or CCv2 `core-customize/hybris/`, ant or Gradle, one without the
platform, one whose `bin/custom` links to the extensions elsewhere.
- Outcome: all smoke reports and extension tests pass on all twelve. What they found and
  what changed:
  - Extensions in a linked folder weren't found (a symlink isn't a directory entry); now
    followed, keeping the path through the link, each real folder read once.
  - Files starting with a UTF-8 byte order mark: headers on their first line weren't
    recognized. Files are read without it, as VS Code shows them (`core/src/readText.ts`).
  - A file of ImpEx rows only (data for `impex.includeExternalData`) got an error per row
    (57,000 in one file); now none. A `$START_USERRIGHTS` without `$END_USERRIGHTS` is an
    error: SAP's reader imports the rights only at the end, and reads all later rows as
    rights.
  - An ImpEx header column naming an attribute that only a subtype has is valid, as SAP's
    header resolution enables columns per subtype (`ConstraintGroup;dedicatedTypes`, in
    SAP's own Backoffice data).
  - Dynamic attributes without an `attributeHandler` were errors; SAP has 30 of its own,
    computed by Jalo classes, and view types compute theirs by query. Now a warning, and none
    for `ViewAttributeDescriptor`.
  - Reserved typecodes in SAP's Cloud Hot Folder extensions, which ship as source for
    `bin/custom`, are no longer reported; neither are unknown classes in beans.xml when the
    platform isn't on disk.
  - Spring files that no context reads (`*-test-spring.xml`, Backoffice and cockpit
    contexts) got no navigation; now they resolve in the core context and in the file. An
    addon's `acceleratoraddon/web/src` wasn't a Java source folder, and its `@Resource` names
    resolved in the core context; now in the web context of the storefront that requires it.
  - Java setup knows the Java version of 2011 to 2205 too (11 for 2011 and 2105, 17 for 2205
    and 2211), checked against the class versions of SAP's jars.
  - `hybris/data`, `hybris/log` and `hybris/temp` are left out of search and file watching
    (one project has 2.7 million media files), and Red Hat Java stops tracking SAP's media
    store (`sys_<tenant>`) and `.log` files. Its filters match names only, so `data` and `log`
    themselves can't be listed.
  - The extension's real-project tests had assumptions of the two reference projects; they
    now look only in loaded extensions and skip what a project doesn't have.
  The other findings in custom code were checked and are real: types of extensions that
  aren't loaded (old cockpits, MCC), enum values that don't exist, the `;SiteLogo;;;logo`
  row copied from SAP's samples with one value too many, macros defined in other files.
- Java: Set Up Java Navigation ran on the eleven with the platform (and on the one without:
  source folders only, no JDK). On six of them, from 2011 to 2211-jdk21 and with the linked
  folder, a clean import resolved every SAP class probed (from `coreserver.jar`,
  `models.jar`, packed module jars), Spring `class` values and the items.xml link in the
  hover, with JDK 11, 17 or 21 as the platform needs, in 1.2–2.6 GB. A unit test ran on four
  of them; on the other two the tests picked fail by themselves (Mockito's strict stubs, a
  request mock missing a stub).

### Phase 8: More of the daily code

**8.1 Business process XML** (2–3 days). Needs: 2.4.
- A file is a process definition when its root is `<process>` in SAP's namespace
  `http://www.hybris.de/xsd/processdefinition`; the file names vary (`order-process.xml`,
  `*EmailProcess.xml`), so the content decides.
- Go to definition and hover: `action@bean` → the Spring bean that wins in the core
  context (where the process engine looks it up); `start`, `onError`, `transition@to`,
  `then` (`wait`, `notify`, `join`, `choice`, `timeout`) and `targetNode@name` → the node in
  the same file; `processClass` → the class. Find references on a node id lists its uses in
  the file. Completion of node ids and bean names.
- Checks while the file is open: an unknown node is an error (the process fails with
  `NoSuchNodeException` when it gets there), two nodes with one id are an error, an unknown
  bean is a warning (only with the platform on disk), a node nothing leads to is a hint (it
  runs only when the process is restarted at it).
- Done when navigation, hover and the checks work on the fixture, and the process files of
  the real projects show no false problems.
- Outcome: `core/src/processXml.ts` (parser, checks), `server/src/features/processXml.ts`,
  `core/smoke/processes.smoke.ts`. Which files the core context loads comes from the
  `resource` of its `ProcessDefinitionResource` beans (all of SAP's are `classpath:` values);
  a file none of them names gets an information note, and its beans aren't checked. Unused
  `end` nodes get no hint (SAP's processes keep a `failed` end by habit). On the 12 real
  projects (467 custom process files): no unknown bean in any process the core context loads;
  one real bug, a transition to a node under an old name, which leaves a branch of the
  process unreachable and fails when the process takes it; notes on 3–74 files per
  project that nothing loads (test processes, and template fulfilment processes whose Spring
  file isn't imported). In SAP's files, findings only in the process engine's own test
  definitions, which are broken on purpose.

**8.2 Beans declared by component scanning** (2–3 days). Needs: 2.1, 2.4.
- `<context:component-scan base-package="…">` in a context's Spring files registers the
  classes with a Spring stereotype (`@Component`, `@Service`, `@Repository`, `@Controller`,
  `@RestController`, `@Configuration`, `@ControllerAdvice`, `@RestControllerAdvice`) in the
  packages, under the annotation's name or the decapitalized class name, at the position of
  the scan element. Concrete top-level classes only, as Spring does.
- Classes come from source folders the context can see: `src` of every extension; for a web
  context also its own `web/src`, and the `acceleratoraddon/web/src` and `commonweb/src` of
  extensions it requires. Not test sources. Classes only in jars aren't known.
- Filters as projects use them: `use-default-filters="false"` with include filters of type
  `annotation`, exclude filters of type `annotation`, `regex` and `assignable` (the class
  itself or a direct supertype).
- What the class declares is cached like Spring files. A changed, added or removed Java file
  rebuilds the Spring index once per batch of changes.
- Done when `@Resource` names, Spring `ref`s and process actions resolve to scanned classes
  on the fixture and real projects, and loading stays within the performance budget of 7.1.
- Outcome: `core/src/componentScan.ts`, `core/smoke/componentScan.smoke.ts`. Two more fixes the
  real projects showed: `classpath*:` imports and imports with `*` in the path were skipped
  (commercewebservices loads every OCC extension's web config with
  `classpath*:/occ/v2/*occ/web/spring/*-web-spring.xml`); and Java names resolved in the core
  context for classes that only a web context has as beans (OCC controllers in an extension's
  `src`): a class now resolves in the context it's a bean of, or whose scans cover its
  package. Unresolved `@Resource`/`@Qualifier` names in custom code, before → after, on the
  ten projects with the platform that use them: 10 → 1, 37 → 1, 24 → 0, 20 → 0, 2 → 1,
  29 → 11, 51 → 9, 120 → 24, 149 → 36 (of 77 to 2,050 names). What's left is mostly beans of
  storefront web contexts used from addons' abstract base classes, and beans in jars'
  contexts. Performance on the ant project (4,900 Java files in scanned packages): startup
  0.95 s without the cache (0.8 s before) and 0.3 s with it, as before; a Java change that
  changes a bean rebuilds the Spring index in 150 ms. The Java outline's comment and string
  blanking was rewritten to copy slices (same output on 39,229 files, 3× faster).

**8.3 Java configuration, and beans of Spring Security tags** (1–1.5 days). Needs: 8.2.
- `<security:authentication-manager alias="…">` registers its alias (the most common name
  that didn't resolve: `authenticationManager`).
- Configuration classes: a class named as `contextConfigLocation` in web.xml (with
  `AnnotationConfigWebApplicationContext`), one a component scan finds, one an XML bean has
  as its class, and one another configuration imports. From each: `@Bean` methods register
  their beans (the method name or the annotation's names, the return type as the class),
  `@ImportResource` adds XML files to the context (relative paths from the web root in a web
  context), `@ComponentScan` scans its packages (the class's own when none are given),
  `@Import` reads the imported classes. Filters of `@ComponentScan` aren't read.
- Done when the custom OCC web modules that SAP's template sets up with a `WebConfig` class
  get their servlet context, and the `@Bean` methods of the real projects resolve.
- Outcome: `core/src/javaSpring.ts` reads what a class declares from its source (shared with
  component scanning), `SpringIndex` follows configuration classes while it registers a
  context, adding their beans, scans and XML files in place. An XML bean is read as a
  configuration class when its class name ends in `Config` or `Configuration`, its source
  looked for in the XML's extension: looking in every source folder for each of SAP's XML
  beans cost 90 ms. On the real projects `@Bean` methods add 4 to 201 beans; together with the
  security alias, the unresolved names of 8.2 went 1 → 0, 1 → 0, 11 → 3, 9 → 0, 24 → 7 and
  36 → 15. An abstract base class that's no bean resolves in the context of the scanned
  classes extending it (one level). What's left is real: a web module's base controller
  using validators that only a sibling extension's config declares, addon code using beans of
  a storefront that doesn't install it.

**8.4 Components and configuration in compiled classes** (1.5–2 days). Needs: 8.3.
- Classes without sources in the project: `bin/*.jar` and `classes` of extensions that have
  no `src`, and for a web context also `web/webroot/WEB-INF/classes` of its module when it
  has no `web/src`. Sources win over compiled classes of the same name. (`WEB-INF/lib` holds
  only third-party libraries in SAP's modules: not read.)
- A zip reader (central directory, stored and deflated entries) and a class file reader
  (constant pool, access flags, supertypes, runtime annotations of the class and its
  methods): the same facts as from sources, so scans, `@Bean` methods and imports work the
  same. Read only for the packages scans and imports ask for, cached by jar.
- Go to definition on a bean of a compiled class asks Red Hat Java for the class, when it
  runs; the hover names the class and its jar.
- Done when SAP's own components in jars resolve on the real projects, and startup stays
  close to 7.1's numbers.
- Outcome: `core/src/classFile.ts` (zip and class file readers), compiled roots in
  `componentScan.ts`, a disk cache of what each jar and class folder declares. The reference
  project's 112 SAP server jars hold 16,870 classes, 11 of them with Spring annotations: read
  in 0.6 s once, then from the cache. Of its 122 class folders, 104 sit next to their sources;
  the other 18 declare nothing. On the 12 projects compiled classes add 39–58 components and up
  to 11 `@Bean` beans each. Go to definition on such a bean asks the server for its class
  (`hybris/compiledBeanClass`) and Red Hat Java for the class: on a copy of the fixture with
  Java navigation set up it opens `jdt://…/commercefacadesserver.jar/…SampleWarrantyHelper`.
  Startup on the ant project: 0.35–0.4 s with the cache (0.3 s before 8.3), 1.6 s without (the
  jars are read once); a Spring index rebuild after a Java change 165 ms. Found on the way:
  listing scanned packages compared each new folder with every folder listed before
  (quadratic), now it checks the folder's parents.

### Phase 9: Quality of life

What clicking around a real project showed, and what 8.1–8.4 left over.

**9.1 Offer the Java setup once per workspace** (0.5 days). Needs: 6.8.
- With Red Hat Java installed and no Java setup in the workspace, Java files open as
  "non-project files" and nothing says why. When the first Java file opens, offer **Set Up
  Java Navigation** once per workspace (**Set Up**, **Not Now**).
- Done when the offer comes once, only with Red Hat Java and the platform on disk, and not
  when the workspace has `java.project.sourcePaths` already.
- Outcome: `client/src/javaSetupOffer.ts` decides (unit tests), `checkJavaNavigation` waits for
  the first Java document. It can't run in the extension tests, which start without Red Hat
  Java.

**9.2 Keep the setup's settings out of git** (0.5 days). Needs: 6.8.
- The setup writes paths of this machine into `.vscode/settings.json`. When the folder is a
  git repository: if git ignores that file, nothing to say; if it doesn't, the setup offers to
  add it to `.git/info/exclude` (local to this clone, the project's `.gitignore` stays as it
  is); if git tracks it, the dialog says so, as the setup then changes a shared file.
- Done when each case is covered by a test.
- Outcome: `client/src/settingsInGit.ts`, tested on temporary repositories: outside git,
  untracked, ignored by `.gitignore`, tracked, and a workspace folder below the repository's
  top (the exclude line is written from the top). With a `.code-workspace` open, the settings
  go there and git isn't asked.

**9.3 Find references on a bean lists process actions** (0.5–1 days). Needs: 8.1.
- Find references on a bean name (in Spring XML, or an action's `bean` in a process file)
  also lists the actions of the process files the core context loads that run it.
- Done when it works on the fixture and on a real project.
- Outcome: `server/src/processIndex.ts` reads the loaded process files when first asked, again
  when they change or are edited; a process file that's open lists its own actions too, once.

**9.4 Process names in Java go to the process file** (0.5–1 days). Needs: 8.1.
- A string in Java that is the name of a process the core context loads
  (`createProcess(code, "order-process")`, or a constant) goes to that process file, with a
  hover naming its start node and file.
- Done when it works on the fixture and on a real project.
- Outcome: any string literal under the cursor whose text is a loaded process's name, not only
  in known calls: a constant holding the name works the same.

**9.5 Read SAP's jars in the background on first start** (0.5 days). Needs: 8.4.
- Without the cache, reading every class of SAP's jars made the first start 0.6 s slower. The
  server now starts without the compiled classes it has no cache for, reads them afterwards a
  jar at a time, and then rebuilds the Spring index.
- Done when the first start is back near 1 s on the ant project and the compiled beans
  appear shortly after.
- Outcome: the scanner takes only cached jars at load (`FileCache.peek`) and lists the others;
  `ProjectState.readCompiledInBackground` reads them a jar per turn of the event loop, then
  rebuilds the index and checks the open files again. Measured on a busy machine (load
  average 16–60, so slower than 7.1's numbers): first start 1.1–1.9 s, then the 90 jars and
  class folders in 1.1–1.2 s afterwards, where before that time was part of the first start;
  the next start 0.4 s, with every jar from the cache.

### Phase 10: Fixes from daily use

**10.1 Model classes from your own code** (1 day). Needs: 2.2.
- Inside a generated Model class, navigation to items.xml works: the lens, the class name, the
  getters and constants. In your own code it doesn't: `AbstractOrderModel` in a custom class
  goes nowhere from this extension, and the "Open in items.xml" link is only added to Red Hat
  Java's hover, which a non-project file doesn't get.
- In any Java file, a Model class or generated enum used by name: Go to Definition reaches its
  generated source without Red Hat Java; the hover shows the item type (as in items.xml) with
  links to items.xml and the Model class when Red Hat Java gives no hover of its own. With Red
  Hat Java set up, no doubled results: the client drops ours when Java answers.
- **SAP Commerce: Go to items.xml** in the editor's context menu, for the Model class or enum
  under the cursor, in either case.
- Done when, without Java set up, Cmd+click on a Model class in custom code opens the class and
  the hover links items.xml; with Java set up, results aren't doubled.
- Outcome: `generatedAt` in `server/src/features/java.ts` (Model classes, enums, and DTOs too),
  the client's `redHatJavaAnswers` rule (Red Hat Java running and set up, a name outside a
  string, in a file of the project that isn't generated). Found on the way: with Java set up,
  Red Hat Java opens a Model class from `models.jar` as a `jdt://` document, where none of this
  extension's features ran, so the way back to items.xml was lost there too. A `jdt://contents`
  document whose class has a source in the project now counts as that file.

**10.2 Java setup on demand, and kept up to date** (1–1.5 days). Needs: 6.8, 9.1.
- The command stays the way to run it any time, and is easier to find: a status bar item shows
  the state (not set up, set up, out of date) and runs the setup or the update; a button in
  the SAP Commerce Extensions view's title.
- The check for an out-of-date classpath ran once, 5 s after start. It runs again when the
  extension list changes (localextensions.xml or an extensioninfo.xml added, removed or
  changed: a new extension), when `bin/platform/build.number` changes (an upgrade), and after
  **Refresh** in the extensions view; it offers **Update** once per change, debounced.
- The one-time offer of 9.1 stays one-time; after **Not Now**, the status bar item is the way in.
- Done when adding an extension to localextensions.xml in a set-up workspace offers the update
  within seconds, a changed build.number does too, and the status bar item tells each state.
- Outcome: `JavaNavigationStatus` in `client/src/javaSetup.ts`, the states decided in
  `javaSetupOffer.ts` (unit tests). Without Red Hat Java the item says so and the click
  explains; the Java run checks that right after the setup the state is "set up" (the
  fingerprint it works out matches the one written). An extension that brings no source
  folders, jars or classes doesn't change the classpath, so it doesn't make it out of date.

### Phase 11: Settings for checks and formatting

**11.1 Every check can be turned off or given another severity** (1.5–2 days).
- About 64 checks over seven kinds of files (configuration, items.xml, beans.xml, Backoffice
  config, ImpEx, FlexibleSearch, business processes), with codes that repeat across kinds
  (`unknown-type`). A registry in core lists each: kind, code, default severity, a description.
- One setting per check, generated into package.json from the registry (a test keeps them in
  step), so the Settings editor shows each with a dropdown: off, hint, information, warning,
  error, or the default. Keys like `hybris.checks.impex.unknownType`.
- The server reads them at start and when they change, and publishes the problems again
  without a reload. A quick fix on a problem: **Turn off this check**, **Change its severity**,
  writing the setting.
- Syntax errors of the parsers stay errors.
- Done when every check has a setting with a description, a change shows in the Problems view
  at once, and the quick fixes write the right key.
- Outcome: `core/src/checks.ts` (73 checks; a test reads each checker's code type and compares),
  the settings generated into package.json by `client/src/checkSettings.test.ts`
  (`UPDATE_CHECK_SETTINGS=1`), applied in `server/src/checkSettings.ts` where problems are
  published. Each problem carries its setting's key in `data`, for the quick fixes. A setting's
  `default` keeps the check's own severity, since some checks choose it by what they find.
  **SAP Commerce: Configure Checks** opens the Settings editor at them.

**11.2 ImpEx formatting options** (1–1.5 days). Needs: 4.7.
- The options of the IntelliJ plugin (SAP Commerce Developers Toolset), as settings under
  `hybris.impex.format`: table style (header columns aligned with the values, or values only);
  space before and after `;` in value lines and in header lines; after `,` in header
  parameters, modifiers and values; around `=` and `|`; inside `(` `)` and `[` `]`; and the
  number of blank lines kept. Formatting off and on between two comment markers.
- Defaults keep today's output, so nobody's files reformat on update; the README shows the
  settings that match the IntelliJ plugin's defaults.
- Done when each option has a test, and formatting twice changes nothing with any combination.
- Outcome: options in `core/src/impex/format.ts` (`DEFAULT_IMPEX_FORMAT`,
  `INTELLIJ_IMPEX_FORMAT`), checked over 20 combinations for stability and unchanged values.
  The spacing inside header cells defaults to `keep`, so the defaults format as before; the one
  change is a single space between mode and type, as the IntelliJ plugin has it. The plugin's
  spacing after `,` inside values isn't offered: this formatter never changes values.

### Phase 12: VS Code's own features, everywhere they fit

**12.1 Audit: VS Code features by file kind** (0.5 days).
- A table of VS Code's features (outline and breadcrumbs, sticky scroll, Go to Symbol in
  file, folding, Problems, quick fixes, document links, highlights, rename, workspace symbols,
  tasks, Test Explorer, debugging, the Settings editor, status bar, context menus) against each
  kind of file. Today: outlines for items.xml and beans.xml only; no folding, links, highlights,
  quick fixes or rename; problems of ImpEx, query and process files only while open.
- Done when the table is in this plan, and 12.2–12.6 are adjusted to what it shows.
- Outcome, before 12.2–12.6 ("XML" means Red Hat XML or VS Code's generic support; "settings"
  means only the quick fixes of 11.1):

  | File | Go to, refs, hover | Completion | Outline | Folding | Highlights | Links | Rename | Quick fixes | Problems | Formatting |
  |---|---|---|---|---|---|---|---|---|---|---|
  | items.xml | yes | XSD (XML) | yes | XML | tags (XML) | – | – | settings | always | XML |
  | beans.xml | yes | XSD (XML) | yes | XML | tags (XML) | – | – | settings | always | XML |
  | Spring XML | yes | bean names | XML elements | XML | tags (XML) | – | – | – | none | XML |
  | Business process | yes | nodes, beans | XML elements | XML | tags (XML) | – | – | settings | while open | XML |
  | Backoffice config | go to, hover | types, attributes | XML elements | XML | tags (XML) | – | – | settings | always | XML |
  | localextensions, extensioninfo | go to, hover | extension names | XML elements | XML | tags (XML) | – | – | settings | always | XML |
  | ImpEx | yes | yes | – | – | – | – | – | settings | while open | yes |
  | FlexibleSearch, Polyglot | yes | yes | – | indentation | – | – | – | settings | while open | yes |
  | Java | bean, process, Model names; queries | queries | Red Hat Java | Red Hat Java | Red Hat Java | – | – | settings | queries, while open | Red Hat Java |

  Across files: workspace symbols (types, DTO beans, Spring beans), Test Explorer, debugging
  (attach), the status bar, the Settings editor, context menus (ImpEx row query, Go to
  items.xml). No tasks. Found besides: Spring XML has no checks at all (an unknown `ref` isn't
  reported); that's for a later chunk, not this phase.
- 12.2–12.6 stand as planned. Rename stays within a file (ImpEx macros, process node ids):
  Spring bean names across files would need all contexts' references to be exact, which
  component scans and `@Resource` names in Java make risky.

**12.2 Outlines and breadcrumbs for more files** (1 day). Needs: 12.1.
- Business processes (nodes by kind, actions with their bean), ImpEx (blocks by mode and type,
  macros, user rights), Spring XML (beans by name and class, aliases, imports), Backoffice
  config (contexts), localextensions.xml (extensions). Breadcrumbs and sticky scroll follow.
  Where Red Hat XML's generic outline exists, ours takes over, as for items.xml.
- Done when each kind has an outline, and Go to Symbol in file finds its names.
- Outcome: `server/src/features/outline.ts`; the provider is registered for all XML and ImpEx
  and answers for our files only. Red Hat XML's outline is turned off by name for the files we
  cover (`xml.symbols.excluded`, a list a user's own value replaces); a Spring or process file
  with another name shows both outlines.

**12.3 Folding, highlights and links** (1 day). Needs: 12.1.
- Folding of ImpEx blocks, comment runs and user rights sections.
- Highlights of the other places a name is written in the same file: ImpEx macros, process node
  ids, Spring bean names.
- Document links: Spring `import resource`, a `ProcessDefinitionResource`'s `resource`,
  `classpath:` values, and Spring file names in project.properties.
- Done when each has a test on the fixture.
- Outcome: `server/src/features/documentFeatures.ts`. Links resolve through the same
  `SpringResources` the contexts are built with; `classpath*:` patterns aren't linked (they name
  several files). The client now sends `.properties` documents too, for their links.

**12.4 Quick fixes and rename** (1.5–2 days). Needs: 11.1.
- Quick fixes for the common problems: an unknown type, attribute, node or bean → the closest
  known names; a `$START_USERRIGHTS` without its end → add `$END_USERRIGHTS`; with 11.1, turn
  off or change a check.
- Rename in a file: ImpEx macros, process node ids. Spring bean names across files only with a
  preview, if the audit shows it's worth it.
- Done when each fix and rename has a test.
- Outcome: `server/src/features/quickFixes.ts` (closest names by edit distance, with a swap of
  two letters counting as one edit: `$lnag` → `$lang`) and `rename.ts`. Candidates come from the
  project and the document; a problem's message names the type it looked in.

**12.5 Problems of the whole project** (0.5–1 days). Needs: 11.1.
- ImpEx, query and process files show problems only while open. A setting
  `hybris.checks.scope`: open files (today), or all files of your own extensions, checked in
  the background so the Problems view lists them, and kept up to date as files change.
- Done when the Problems view lists the problems of every custom ImpEx and process file on the
  fixture and a real project, and checking stays off the startup path.
- Outcome: `server/src/projectChecks.ts` finds the files; the server checks them 40 ms at a
  time after the ImpEx warm-up, again when files or settings change, and from disk when an open
  one closes. Query files are now watched too.

**12.6 Ant targets as VS Code tasks** (0.5–1 days).
- A task provider for the common ant targets (`all`, `build`, `clean`, `updatesystem`, a custom
  target), run with `setantenv` and the `hybris.tests` environment as the test runner does,
  with a problem matcher for javac errors. `initialize` only with a confirmation.
- Done when the targets show under **Tasks: Run Task**, and a compile error lands in the
  Problems view.
- Outcome: `client/src/antTasks.ts`, `$hybris-javac` problem matcher; `initialize` runs through
  a terminal of its own that asks first. Tested with the fixture's fake ant, which prints a
  javac error on request.

### Phase 13: Looks and getting started

**13.1 File icons** (1.5–2 days).
- VS Code gives an extension icons only through its languages (since VS Code 1.64): a
  language's icon shows when the file icon theme has none for that language, extension or
  name. ImpEx, FlexibleSearch and Polyglot Query have their own languages already. The XML
  files need their own: `*-items.xml`, `*-beans.xml` and business processes (by name only:
  icons follow the language of a closed file's name, so process files are matched in their
  usual folders, `**/process/*.xml` and `**/processes/*.xml`, and by content when opened).
- Red Hat XML keeps validating them when they're registered with it (`xmlLanguageParticipants`,
  since vscode-xml 0.23). To check first, in a short spike: its automatic closing tags work for
  `xml` only, other XML extensions key on `xml`, and this extension's own selectors and
  `xml.symbols.excluded`. Users can put a file back to plain XML with `files.associations`.
- Icons drawn for light and dark: items.xml, beans.xml, business processes, ImpEx,
  FlexibleSearch, Polyglot Query, and maybe Spring XML.
- Done when the default icon theme shows them in the Explorer and tabs, Red Hat XML still
  validates and completes, and nothing of this extension's XML support is lost.
- Outcome: the spike read vscode-xml 0.29.3's code: `xmlLanguageParticipants` of every
  installed extension join its document selector (validation, completion, formatting work, as
  the Red Hat XML tests confirm with the new languages), but it closes tags for `xml` and `xsl`
  only. So `client/src/xmlLanguages.ts` closes tags for ours (honouring
  `xml.completion.autoCloseTags`), switches a process file to its language by content when
  opened (unless `files.associations` maps it to XML), and starts Red Hat XML for our languages
  too. Process files by name: `*-process.xml`, `*Process.xml` (folder patterns would have caught
  the `-spring.xml` files next to them). The cost: `[xml]` settings and XML-only extensions
  don't reach these files; the README says how to keep one as plain XML. Icons are our own
  simple drawings, light and dark.

**13.2 Welcome walkthrough** (1 day). Needs: 10.2.
- A VS Code walkthrough (Help: Welcome, and **SAP Commerce: Get Started**): what the extension
  found in the workspace; installing Red Hat XML, Red Hat Java and Test Runner for Java; setting
  up Java navigation; trying navigation in items.xml, Spring XML and ImpEx; the settings for
  checks and formatting; where things are (Extensions view, Problems, Test Explorer). Opens by
  itself once, the first time a SAP Commerce workspace is opened.
- Done when every step's button works and steps tick off as they're done.
- Outcome: six steps, each with a markdown page (`client/walkthrough/`), completed by the
  command or view they point at. It opens once per machine (global state), never in the
  extension's own tests.

**13.3 Changelog and what's new** (0.5 days).
- `CHANGELOG.md` in the extension (the Extensions view shows it in its Changelog tab), from the
  phases so far; versions from 0.1.0, one minor version per phase.
- After an update, one notification: the new version and its headlines, with **What's New**
  opening the changelog. A test checks that the version in package.json has an entry.
- Done when updating from one VSIX to the next shows the notification once.
- Outcome: `client/CHANGELOG.md` from 0.1.0 (phase 1) to 0.13.0 (this phase); package.json is
  0.13.0. The note's headline is the first sentence of the version's first bullet; a test checks
  the version has an entry. The update itself wasn't tried across two VSIX builds.

### Phase 14: Sources of libraries (separate)

**14.1 Why libraries open decompiled** (0.5 days). Needs: 6.8.
- Red Hat Java is meant to download sources of jars in an unmanaged folder by itself, when a
  class without sources is opened or hovered: it identifies the jar from its
  `META-INF/maven/pom.properties` or by its SHA-1 on search.maven.org, and attaches the
  sources. Check on the reference project, after the setup: Spring, commons and Jackson
  classes; whether the `sources` map the setup writes (for models.jar) gets in its way; what
  happens behind a proxy. SAP's own jars have no public sources and stay decompiled.
- Done when it's known for which jars sources come, and why the others don't.
- Outcome, on the reference project after the setup (586 jars on the classpath):
  - With sources: 76 the setup maps (models.jar to gensrc, SAP's packed class folders to their
    `src`), and the 234 jars that carry one `META-INF/maven/.../pom.properties`: Red Hat Java
    downloads their `-sources.jar` from Maven Central into `~/.m2` when a class is opened
    (commons-collections4 came that way). The `sources` map doesn't get in its way.
  - Decompiled: the 196 jars without `pom.properties` (Spring, Spring Security, Tomcat, Groovy,
    JUnit 5, Mockito, ZK, ASM, …). Red Hat Java's fallback asks search.maven.org for the jar's
    SHA-1, and that service doesn't answer (timed out after 30 s; its log shows the timeout),
    while repo1.maven.org serves Spring's `-sources.jar` in 0.3 s. The same query on
    central.sonatype.com answers in 0.4 s, but blocks a client for an hour after about 100
    queries (404 with `Retry-After: 3587`), so it can't identify hundreds of jars.
  - Decompiled for good: 70 SAP jars without `src` (no public sources), and versions that aren't
    on Maven Central (Spring Integration 6.4.12, ZK's SAP patch builds: commercial builds).
  - Another library's jar: Red Hat Java doesn't keep the order of the listed jars, so a bundle
    that repeats another library's classes can win. `ObjectMapper` opens from a custom
    extension's vendor `-all.jar` (650 Jackson classes in it), decompiled, not from
    jackson-databind. That's the only such bundle on this project (jaxb-impl and jaxb-runtime
    overlap too, both Glassfish's).
  - Behind a proxy: Red Hat Java's own downloads go through Maven (`~/.m2/settings.xml` mirrors
    and proxies); not tried.

**14.2 Download library sources** (0–2 days). Needs: 14.1.
- Only if 14.1 finds gaps: the setup reads each third-party jar's Maven coordinates, and after
  the user agrees downloads its `-sources.jar` from a repository (Maven Central by default, a
  company mirror by setting) into this extension's storage, then lists them in the `sources`
  map. Optionally, a folder of SAP sources the user has, for SAP's jars.
- Design after 14.1: only the jars Red Hat Java can't identify (no single `pom.properties`), and
  never SAP's own (classes under `de/hybris`, `com/sap`, `com/hybris`). A jar is identified
  without a search service: name and version from its file name (or its manifest), group from
  its class packages, the artifact id itself, or an identified jar beside it; each guess is
  checked against the repository's `<artifact>-<version>.jar.sha1`, so only the exact build
  counts. Guesses send names, so they're made only for jars SAP ships; the project's own jars
  are looked up by SHA-1 only, a few per run, on central.sonatype.com when the repository is
  Maven Central. Results (also misses) are kept per SHA-1, so each jar is asked about once.
  Sources jars are checked against their `.sha1` and kept in the extension's global storage,
  shared by workspaces.
- Done when Spring and commons classes open with sources on the reference project.
- Outcome: `core/librarySources.ts` (facts, guesses, lookup, cache, downloads) and
  **SAP Commerce: Download Library Sources** (`client/librarySources.ts`), offered once after
  the setup, which keeps the downloaded sources in the map. `hybris.java.sourcesRepository` names
  a mirror (then the search isn't asked). Groups also come from the manifest
  (`Bundle-SymbolicName`, `Implementation-Vendor-Id`), which finds Reactor, RxJava, Caffeine and
  Woodstox. On the reference project, 204 jars needed a lookup: the first run downloaded 115
  sources jars (87 MB) in 59 s; with the manifest hints 124 have sources, 12 have none on Maven
  Central, 68 wait for the search (it had blocked this machine since the 14.1 prototype, so
  that part ran in the unit tests only). Red Hat Java attaches the sources without a restart:
  after a clean import, Spring's `Assert` opened decompiled; after the download, `StringUtils`,
  `RequestMapping` and Tomcat's `HttpServletRequest` opened with sources. A class VS Code
  already showed keeps its decompiled text until the window reloads, which the message says.
  Not done: SAP's sources; bundles that hide a library are 14.3.

**14.3 Bundles that hide a library** (0.5 days). Needs: 14.1. Asked for after 14.2.
- A jar that repeats another library's classes (Jackson in a vendor's `-all.jar`) can win over
  the library's own jar, since Red Hat Java doesn't keep the classpath's order. The setup lists
  a copy of such a bundle without the classes other jars have, in this extension's storage.
- A bundle: a jar with at least 90% of another jar's classes and 10 of its own. Its copy leaves
  out every class a jar that isn't a bundle has (a vendor may carry part of a library), keeps
  classes only bundles have (two bundles never lose a library between them), and drops
  signatures. Two copies of one API (Tomcat's annotations-api, jakarta.annotation-api) are left
  alone.
- Done when `ObjectMapper` opens from jackson-databind on the reference project, and its unit
  test still runs.
- Outcome: `core/classpathBundles.ts` finds them (586 jars in 0.25 s), `copyJarWithout`
  (jarWriter.ts) copies a jar's entries with their compressed data; the setup lists the copies
  (`classpath/<install>/bundles/`), names them in its dialog, and the status bar calls the
  setup out of date when a bundle is newer than its copy. Downloaded sources and a
  `-sources.jar` beside the bundle go to the copy. On the reference project: the vendor's
  `-all.jar` (985 Jackson classes left out), SAP's ybootstrap.jar (Jaxen, and what it shares
  with ytomcat.jar) and jaxb-core (txw2). `ObjectMapper` now opens from jackson-databind with
  its sources (Red Hat Java downloads them), Spring's classes keep theirs, and the unit test runs
  on that classpath.

### Phase 15: Checks for Spring XML

The audit in 12.1 found that Spring XML gets no problems at all: a `ref` to a bean that doesn't
exist shows only when the server starts. The Spring index (contexts, beans from XML, scans,
Java configuration and SAP's jars) already answers every name a check needs. Checks cover the
Spring files of your own extensions only (SAP's aren't yours to fix), in the contexts they're
read in, and are off while the platform isn't on disk (nothing of SAP's resolves then). They
get a check kind of their own (`springXml`), so each can be turned off or given another
severity, and are checked always whole, like items.xml, again whenever the index is rebuilt.

A measurement before planning (a smoke script over the 12 real projects, own extensions'
Spring files only, 19–280 files and 600–9,400 references a project): unknown references are
0–14 a project, almost all `springSecurityFilterChain`; two projects stand out (135 unknown in
their own Backoffice extension's widget beans, 356 where the platform isn't on disk). Unknown
classes are 0–4 on most projects, 27 and 76 on two that ship extensions compiled. Three
duplicate ids on three projects. Reading every jar's class list takes 0.45–0.9 s.

**15.1 Unknown bean names** (1.5–2 days). Needs: 11.1.
- An error where a `ref`, `parent`, `depends-on`, `factory-bean`, alias, `<ref bean>`,
  `<idref bean>`, lookup method or `p:`/`c:` `…-ref` names no bean or alias of the file's
  contexts (and their parents), with the closest names as quick fixes (12.4). A name missing
  in some of the file's contexts only: a warning that names them (10 on two projects, to look
  at first: they may be a gap of the index).
- Names Spring registers itself, which the index lacks: `springSecurityFilterChain`, which
  Spring Security's `<http>` creates (registered as a bean, so navigation finds it too), and the
  context's own singletons (`messageSource`, `applicationEventMulticaster`,
  `lifecycleProcessor`, `environment`, `systemProperties`, `systemEnvironment`).
- Contexts the index sees only in part: first find out where the Backoffice widget beans come
  from (SAP's jars or the Backoffice web app's own files); read them, or else don't report in a
  context whose imports couldn't all be followed. Names with `${` or `#{` aren't checked.
- The check kind, its settings (generated, 11.1) and the publishing go in here too.
- Done when the 12 projects show only the unknown names that are real (each one looked at), and
  checking the largest takes well under a second.
- Outcome: `core/springChecks.ts` (`unknown-bean`, `bean-not-in-every-context`, and
  `missing-import` for an import of a file that is neither in an extension nor in a jar), and
  `core/jarContents.ts`, every jar's classes and XML files from its central directory, read in
  the background after the compiled beans (0.25–0.45 s on the 12 projects); the checks wait for
  it and take 18–51 ms. A context counts as known in part only when a location in it is in a jar
  or has a placeholder: SAP's own extensions list files that don't exist (platformservices'
  `audit-spring.xml`), which the platform skips, and at first those silenced every core context.
  Gaps of the index found on the way: `<beans:import>`, `<beans:alias>` and `<beans:ref>` with a
  prefix weren't read (a web services module's security file imports this way); Spring
  Security's `<http>` registers `springSecurityFilterChain`, also with its namespace declared on
  the element; own extensions that ship compiled (`bin/*server.jar`, no `src`) now give their
  jars to the Java setup too. Left on the 12 projects: 3 unknown names, each referenced and
  defined nowhere (one in a prototype bean, failing when that email is built), and 5 warnings in
  a copy of SAP's platformwebservices whose two web contexts differ. The Backoffice copy's 135
  are gone: its context imports the cockpit beans from jars. Quick fixes offer the names of the
  problem's context (diagnostic data, which the check settings now keep).

**15.2 Unknown bean classes** (1–1.5 days). Needs: 15.1.
- An error where a bean's `class` is in no source folder, jar or class folder of the project
  (with `WEB-INF/lib`), nor a Model or DTO that items.xml or beans.xml generate (before a build
  they aren't compiled yet). Nested classes with `$` or `.`; placeholders aren't checked. A
  quick fix offers classes with the same simple name (a class that moved package).
- The class index: every jar's class names, built in the background after the project loads
  and cached by jar (like the compiled facts in 9.5), so it stays off the startup path.
- Gaps the measurement showed, to close first: jars and class folders of your own extensions
  that ship compiled (the 27 and the 76), DTOs from beans.xml, nested classes named with a dot.
- Done when what's left on the 12 projects is real (classes renamed or gone).
- Outcome: `unknown-class`, with the classes of the same simple name as quick fixes (carried in
  the diagnostic). Classes come from the jars, the class folders of extensions that come compiled
  (`classes` without `src`), the source folders (one set of names, read in the background after
  the jars and kept up to date as Java files come and go), and the DTOs, Models and enums the
  build generates; JDK packages aren't checked. Looking each class up in every source folder
  took up to 4 s; with the set, checking takes 18–123 ms (14–52 ms again), and reading jars,
  class folders and sources 0.45–0.77 s in the background. The 27 and 76 were compiled-only
  extensions (now read). The fixture named three classes it didn't have: stubs added. Left on
  the 12 projects: 6, all real (a SAP class in the wrong package, `servicelayer.model.impl`
  for `servicelayer.internal.model.impl`; a DTO named in another extension's package; classes
  renamed or removed, one of an extension the project doesn't load). On the way, tag closing in
  the XML languages (13.1) turned out timing-sensitive in the tests (2 of 3 runs): it now checks
  the cursor instead of the document's version, and sets the cursor itself (4 of 4 runs pass).

**15.3 The same bean id twice** (0.5 days). Needs: 15.1.
- An error for a bean id used twice in one `<beans>` element, where Spring refuses to start;
  not in separate `<beans profile="…">` elements, and never across files (overriding a bean is
  how SAP's extensions are customized). The parser has to keep which `<beans>` a bean is in. The
  three found are to be looked at first: they may be profiles.
- Done when each of the three is reported or explained.
- Outcome: `duplicate-bean`, by the `<beans>` element each top-level bean is in (the parser
  keeps it; nested `<beans profile>` elements are blocks of their own). An error for two
  `<bean>`s with a name in common (id or `name`), where Spring stops; a warning for `util:`
  elements, where the later one silently replaces the earlier. Of the three found, two are
  `util:map`s defined twice (warnings), and one is Spring Integration's way: an
  `inbound-channel-adapter` with the id of the `<int:channel>` it uses registers itself as
  `<id>.adapter`, so other namespace elements aren't counted.

**15.4 Property names without a setter** (optional, 1.5–2 days). Needs: 15.2.
- A warning where `<property name="…">` or a `p:` attribute names no setter of the bean's class
  or its supertypes (from sources, and from class files for SAP's and libraries' classes, which
  needs their methods read). Not measured yet: decided after 15.1–15.3, by how much the others
  find and how often a property is misspelled.
- Outcome: done, as asked with the rest of the phase. `unknown-property`, a warning, for a
  `<property>` or `p:` attribute (located on its name) that no setter of the bean's class, or
  of its parent's class, or of a supertype takes; not for abstract beans, beans a factory makes,
  or nested paths. Answered only when every class on the way up can be read: sources
  (`parseJavaMembers`; Lombok's `@Data`/`@Setter`/`@Value` make it "don't know") and class files
  (`classMembers`, public non-static methods named `set…` with one parameter), found through the
  jar index (which now keeps where each class is). Both spellings count, `setOAuth2X` and
  `setoAuth2X`, as Spring takes both: the first run flagged 6 such. Looking sources up file by
  file took up to 12 s; through the source class set, and with the own beans' classes read in
  the background after the jars, checking takes 26–179 ms. A slip on the way: `at += u4()` in
  the class reader adds the length to the position before the length was read. Left on the 12
  projects: 7, each looked at in the sources (SAP's `TokenBasedRememberMeServices` takes its
  key and user details service in its constructor now, but a storefront's XML still sets them;
  a field injected by `@Resource` without a setter, also set in XML; setters SAP's base classes
  don't have, or no longer have).
- Phase outcome: on the 12 projects, 23 problems, each looked at: 3 unknown names, 5 names
  only one of two web contexts has, 6 unknown classes, 2 `util:map`s defined twice, 7 properties
  without a setter. Reading jars, class folders, source classes and the classes of beans takes
  0.6–4.4 s in the background after loading; checking 26–179 ms, and 16–74 ms again after a
  change. The fixture's Spring files have no problems; the extension tests make them in the
  editor (unsaved) and check each kind, with its quick fixes.

### Phase 16: Spring beans the index doesn't see yet

What the index can't see, it can't navigate to or check. Two gaps are left after phase 15: the
Spring XML in jars, which the Backoffice and its modules are built on, and some of the ways Java
declares beans (the README's known limitations). Measured on the 12 real projects before and
after: beans in the index, references that resolve, and `@Resource` names that don't.

**16.1 Spring XML inside jars** (1.5–2 days). Needs: 15.1.
- A `classpath:` location (a context's root or an `<import>`) that no extension's `resources`
  folder has, but a jar does (the jar index of 15.1 knows), is read from the jar: the
  Backoffice web context imports `META-INF/backoffice-core-spring.xml` and others from SAP's
  cockpit jars, and those import more. `classpath*:` patterns match jars' files too.
- The jars are read in the background, so the Spring index is built again once they are, as it
  is after the compiled classes (9.5). Parsed jar files are kept by the jar's size and time.
- Navigation into them: a bean in a jar opens as a read-only document (`hybris-jar:` URIs, the
  jar's path and the entry), which the client serves from the jar; hover names the jar.
- The checks of 15.1 then see these contexts whole: they no longer skip them.
- Done when the Backoffice web context has the cockpit beans, a reference to one goes to it,
  and the real projects show no new unknown names (each looked at).
- Outcome: `springResources` takes the jar index: a `classpath:` file no resources folder has
  is read from its jar (`<jar>!/<entry>`), `classpath*:` patterns match the jars' files after
  the resources folders, and a relative import in a jar's file is another file of that jar.
  The project state parses them from the jar (kept by the jar's size and time) and builds the
  index again once the jars are read; the checks skip files in jars. `toUri` gives them
  `hybris-jar:` URIs, which the client serves read-only (`client/jarDocuments.ts`) and the
  server maps back, so hover and definitions work inside them too. On the 12 projects: 9–16
  files from jars with 450–510 beans each, and no context is known in part any more. New
  reports, each looked at: 5 more `genericGraph` warnings in another project's copy of SAP's
  platformwebservices (its context had read XML from a jar), and one name of a Backoffice
  module (16.2). The fixture's commercefacades jar has two Spring files (one imports the other
  by a relative path), imported by commercefacades-spring.xml; an alias of shopfacades names
  their bean.

**16.2 Backoffice module contexts** (1 day). Needs: 16.1.
- Extensions with `<meta key="backoffice-module" value="true"/>` have their
  `resources/<ext>-backoffice-spring.xml` loaded by the Backoffice, in code (the cockpit module
  connector), not by an import. They become one context, Backoffice modules, under the
  Backoffice web context, in load order: modules refer to each other's beans (yours to
  `pcmbackoffice`'s), so one context for all of them. Today these files belong to no context:
  their names resolve in the core context only, and they aren't checked.
- Done when an own module's references resolve in that context, they're checked, and what's
  left unknown on the real projects is looked at (widget jars may bring beans of their own).
- Outcome: `springContextsOf` adds the modules' files to every web context that imports
  `cockpit-module-aggregator-spring.xml` (SAP's Backoffice, and a project's copy of it), after
  its own files, in load order: a project's Backoffice copy names a module's bean in its own web
  context, so the modules are in the web application's context, not in one of their own.
  Checking the module files showed a gap: a Backoffice extension's code is in `backoffice/src`
  (compiled into `backoffice/classes`), and SAP's in `resources/backoffice/<ext>_bof.jar`, which
  neither the source index, the jar index nor the Java setup read (from 7 to 127 unknown classes
  a project, all gone once read; the Java setup lists them too now). Java code in
  `backoffice/src` resolves its `@Resource` names in the Backoffice context: unresolved names
  from 8 to 0 and from 3 to 1 on the two projects with Backoffice code. Left: one module names a
  bean of an extension the project doesn't load.

**16.3 Java-declared beans the index skips** (1.5–2 days). Needs: 8.4.
- Your own stereotype annotations: an annotation type annotated with `@Component` (or another
  stereotype) makes the classes it annotates components, in sources and class files.
- The filters of `@ComponentScan` in Java configuration (include and exclude, as in XML).
- Nested classes with a stereotype, named as Spring names them (`outer.Inner`).
- `**` in a `classpath*:` import, in resources folders and jars.
- A bean name given by a constant (`@Component(Names.X)`, `@Service(X)`), from the class's own
  constants or an imported class's.
- Done when each is in the index, and the `@Resource` names that don't resolve on the real
  projects (1–15 on four of them after 8.4) are looked at again.
- Outcome: skipped, after counting first. In the own code of 10 projects (about 1,600 classes
  with a stereotype) there is no own stereotype annotation, no `@ComponentScan` filter and no
  `**` import; SAP's modules have one bean name given by a constant. The `@Resource` names left
  unresolved have other causes: Backoffice code, which now resolves in the Backoffice context
  (16.2), and web contexts that really lack the bean (a web services copy without its
  validators). The five stay in the README's known limitations.

### Phase 17: Fixes from daily use (2)

**17.1 Navigation in Git's read-only views of Java files** (0.5 days). Needs: 6.8.
- Found in daily use: a staged Java file opened from Source Control shows Git's view of the
  index (`git:` URI, read-only, "(Index)" in its tab), where Red Hat Java doesn't navigate:
  Cmd+click on `@Controller` did nothing, while the working copy navigates fine.
- Outcome: `client/workingCopy.ts`: in a read-only view of a Java file (any scheme but `file:`
  whose path is a workspace file), Go to Definition and hover ask the working copy's providers
  (Red Hat Java's and this extension's) at the matching place: the same line where it's
  unchanged, else the nearest identical line (indentation aside); nothing is forwarded where no
  line matches. Tested with a view of another scheme on the fixture, and with Git's index view
  of a controller on a real project with Red Hat Java.

### Phase 18: Architecture (from the review of 2026-11-27)

No new features: the structure of the server, how it reacts to changes, and what runs in the
extension host. The chunks touch the same files (`server/src/server.ts`, `workspace.ts`), so
they're done one at a time, in this order. 18.1 comes first because it gives tests that drive
the server over the protocol, which the later chunks use.

Measured before the phase on the reference project (152 loaded extensions, 2,258 types, 401
Spring files): startup 0.62–0.64 s without the cache and 0.36–0.41 s with it, 72 MB of heap;
rebuilding the Spring index 81–83 ms; items.xml, beans.xml and Backoffice checks under 8 ms
together. (The review's first run, on a busier machine, gave about twice that: 1.35 s, 0.75 s
and 182 ms. The figures in the chunks' "Why" below come from that run; each Outcome has what
was measured again.) In two real workspaces the caches are 31 and 49 MB of JSON (the Spring
cache alone 19 and 32 MB), 120–240 ms to read and 40–100 ms to serialise.

**18.1 The server as a factory, and tests over the protocol** (1.5–2 days). Needs: –.
- Why: `server/src/server.ts` is 949 lines with 15 module-level variables and calls
  `connection.listen()` when loaded, so nothing can import it. How the handlers are wired is
  only tested through VS Code (the slow extension tests).
- What: `createServer(connection, options)` holds all the state (workspace, settings, document
  caches, timers, published problems) and registers the handlers; `server.ts` stays as the
  entry that creates the connection and calls it. The version comes in as an option (the
  entry passes the `__EXTENSION_VERSION__` define, which vitest doesn't have). No change in
  behaviour.
- A test harness in `server/src` runs the server against a client connection in the same
  process, on `fixtures/shop`: initialize, open a document, definition, hover and completion,
  problems arriving, a watched file changing, a custom request, shutdown. The node entry of
  `vscode-languageserver` ends the process when its stream ends or `exit` arrives: the harness
  must shut a server down without ending the vitest worker.
- Done when: every unit and extension test passes unchanged, and the harness has at least one
  request for each kind of file (items.xml, beans.xml, Spring XML, ImpEx, FlexibleSearch,
  Java, a business process, Backoffice config, localextensions.xml).
- Outcome: `server/src/createServer.ts` holds what `server.ts` held: `createServer(connection,
  { version })` keeps the state, registers the handlers and starts listening, and returns
  `dispose()`, which stops the server's timers (edits, publishing, validation, project checks,
  the ImpEx warm-up), lets nothing new be scheduled, and waits for the background work
  (reading jars, the warm-up, project checks, validation). `server.ts` only creates the node
  connection and calls it, with the `__EXTENSION_VERSION__` define. The handlers are
  unchanged. `server/src/serverHarness.ts` starts a server over in-memory streams with the
  common `createConnection` of `vscode-languageserver` and a watchdog of its own, so `exit`
  and the parent-process check never end the vitest worker. Stopping sends shutdown and exit,
  disposes the server, then waits for the answer to one more request, since the server writes
  one message at a time: closing with problems or log lines still queued fails their writes
  (seen as unhandled rejections under load). No `storageDir`, so caches stay in memory.
  `server.test.ts` (16 tests, about 2.5 s, most of it the 300 ms pauses after edits):
  initialize, definition or hover for each kind of file, completion in Spring XML, problems of
  an ImpEx edit and of the Spring checks after an edit, a changed localextensions.xml
  reloading the project, custom requests, two servers side by side stopped with none of their
  timers left, and stopping right after a reload.

**18.2 One table of features per file kind** (1.5–2 days). Needs: 18.1.
- Why: definition, references, hover, completion, code lenses, highlights, symbols, rename,
  formatting and validation each work out the kind of file and branch on it again. A new kind
  of file means editing about eight handlers.
- What: one interface with an optional member per request; each kind of file has one entry
  (in its `features/*.ts`), and a handler finds the entry once and calls the member. The
  per-document parse caches (ImpEx, queries, process, Backoffice, queries in Java) become one
  cache by URI and text.
- `features/itemsXml.ts` and `features/java.ts` import each other: what both need moves to a
  module both import.
- No change in behaviour; the tests of 18.1 guard it. Done when adding a kind of file is one
  entry in the table, and `server/src` has no cycle between modules.
- Outcome: `server/src/features/fileKind.ts` is the interface: how a document is recognised
  (`script` for ImpEx and query files, by language or extension; `inProject` for the others;
  `withoutProject` for the outline), and an optional member per request (definition, references,
  hover, completion, code lenses, highlights, prepare rename, rename, formatting, symbols,
  folding, links, the compiled bean, the ImpEx row query, the Java hover links) and `problems`
  (the check kind, which open documents are validated, their problems, and a closed file's for
  the project-wide checks). Highlights and rename take `{ fromDocument }` or `{ inProject }`, so
  ImpEx still answers them from the document alone. Each kind's entry sits in its own
  `features/*.ts`; `features/fileKinds.ts` lists them in the order that decides between kinds,
  and `createServer.ts` (990 → 666 lines) finds the entry once per request. The five parse caches
  are one `DocumentCache` (`server/src/documentCache.ts`) by URI and text, keyed by the parse
  function. The cycle went with three shared modules: `typeMarkdown.ts` (hover texts of types and
  attributes), `modelClasses.ts` (the generated Model and enum classes) and `springBeans.ts`
  (class locations, which bean a name resolves to, the uses of a name), which also keep the
  entries that reach into other kinds (items.xml into ImpEx, Spring XML into processes) free of
  cycles. Tests first: `serverFeatures.test.ts` (19 tests over the protocol, written against the
  old code: references with both cross-kind cases, code lenses, highlights, symbols, folding,
  links, rename with prepare, formatting, code actions, completion per kind, closing a file
  with the project-wide checks on); `importCycles.test.ts` reads the imports with the TypeScript
  API and fails on any runtime cycle. Left where they were: the three paths that publish
  problems (18.4), the index updates after edits and on disk, and the Backoffice line in
  `onDidChangeContent`, which publishes with the project's problems. One ordering edge moved: the
  outline now tries kinds in the table's order, so a file named localextensions.xml or
  extensioninfo.xml with a Spring or process root would get that outline instead.

**18.3 Nothing hangs, nothing takes the server down** (0.5 days). Needs: 18.1.
- Why: `onInitialized` loads the projects before it marks the server ready, with nothing
  around it. If a load throws, `ready` never resolves: every request waits forever and the
  status bar keeps spinning. Timer callbacks and background tasks (updates after edits,
  publishing, validation, project-wide checks, the ImpEx warm-up, reading jars) have no catch
  either, and `vscode-languageserver` installs no handler for uncaught exceptions: a throw
  there ends the process, and the client gives up restarting it after a few crashes. No input
  that triggers either is known; the parsers are tolerant.
- What: a project that fails to load is logged, told to the user once, and left with empty
  indexes, and the server is ready whatever happened. Timers and background tasks run through
  one guard that logs to the server's output and carries on.
- Tests over the protocol: a load that throws still answers requests; a background task that
  throws leaves the server answering.
- Outcome: `guard(what, work)` in `createServer.ts` runs work and logs a throw or rejection to
  the server's output (`<what> failed:` and the stack); a timer (`later`) and a background task
  (`inBackground`) take a name and go through it, so do the timers after edits, publishing,
  validation (one per document), the project checks and the warm-up (one guard per project), the
  jar readers, the four notification handlers that do work, the registrations, and every
  problems and notification sent. `ProjectState.load()` builds the indexes of a model with no
  extensions when discovery or an index throws, leaving the caches as they were, and throws on;
  `loadProject` logs it, shows an error message (`window/showMessageRequest`, pointing to the
  Output panel) the first time it fails until it loads again, and skips the background reads.
  `onInitialized` marks the server ready in a `finally`. A changed localextensions.xml or
  extensioninfo.xml loads the project again as before, which brings it back. No seam in the
  server: `serverFailures.test.ts` (3 tests) mocks `discoverProject` with `vi.mock` and spies on
  `readJarsInBackground` and the ImpEx check; a failed load answers serverInfo and a null hover,
  is shown once over two failures and comes back on the third load; a rejected jar read and a
  throwing check of one of two open ImpEx files are logged while the other file and the next
  check of the same one are answered. The harness records shown messages and waits for log
  lines. Notification handlers and document events never ended the process (vscode-jsonrpc
  catches them, logging the message without the stack); they're guarded for the stack.

**18.4 One place publishes problems** (1 day). Needs: 18.2.
- Why: three paths send problems on their own: the project's configuration, items.xml,
  beans.xml, Backoffice and Spring checks; the open ImpEx, query, Java and process files; and
  the project-wide checks of closed files. The protocol replaces all problems of a file on
  each send, so they're only safe because no file is covered twice today. And the first path
  sends every file again on every change.
- What: one hub takes problems by file and source, merges them per file, and sends a file
  only when its problems changed. Clearing a source clears only what it set.
- Done when the three paths go through it, and a test shows two sources on one file both
  staying, and nothing sent when nothing changed.
- Outcome: `server/src/problemHub.ts` is the hub: `ProblemHub` takes the sources in the order
  their problems are listed within a file, which source hides which while it has an entry for a
  file (an empty one included), and a `send(uri, diagnostics)`; `set(source, uri, list)`,
  `clear(source, uri)` and `replaceAll(source, map)` (which clears the files the source no longer
  names) change one source, and a file is sent only when its merged list differs from the last
  sent (compared as JSON). A file never sent anything gets no empty send; one that loses its
  problems gets one. Three sources in `createServer.ts`: `project` (the configuration, items.xml,
  beans.xml, Backoffice and Spring checks of every project, computed whole and then replaced, so a
  throw leaves the problems as they were), `open` (an open document's problems) and `saved` (a
  closed file's from the project-wide checks), which `open` hides: on close the saved problems
  are worked out again and the open ones cleared, one send. The set of files the project-wide
  checks published is the hub's `saved` entries, and those checks are guarded per file. Sends
  still go through the 18.3 guard. On the shop fixture one edit of shopcore-items.xml sent 2
  notifications (the file, and shopfacades-beans.xml again, unchanged) and sends 1 now; settings
  sent again send nothing. Tests: `problemHub.test.ts` (8), `server.test.ts` (an edit sends only
  the file it changes; settings and a saved file worked out again send nothing),
  `serverFeatures.test.ts` (the open file over its saved problems and back, with the saved check
  spied on so the file on disk has a problem). The harness keeps every send (`sent`) and has
  `settled()`, over `idle()` on the server (no timer but the warm-up pending, nothing running).
  Five tests waited for the empty list a clean file used to be sent when first checked (an open
  ImpEx, Java and process file in `server.test.ts`, the other ImpEx file in
  `serverFailures.test.ts`, the closed query file in `serverFeatures.test.ts`): `diagnostics()`
  now counts a file never sent anything as having none once the server is settled.

**18.5 Changes on disk in one go; the Spring index rebuilt when needed** (1.5–2 days).
Needs: 18.4.
- Why: `onDidChangeWatchedFiles` calls `updateFile` for each changed file, and each call
  rebuilds the whole index and saves the whole cache. A branch switch that touches 30 Spring
  files is 30 rebuilds (182 ms each) and 30 saves of a 19–32 MB file: about 8 s of a server
  that doesn't answer (worked out from the parts, not measured). Typing in a Spring XML pays
  the rebuild on every pause of 300 ms, then every check of the project.
- First, `server/smoke/performance.smoke.ts` measures what it doesn't yet: a batch of changed
  Spring and items.xml files through the watched-files path, an edit of a Spring file with
  what follows it, reading the jars, and the Spring checks. The numbers before and after go
  into this chunk's outcome.
- What: a batch of changes re-reads the changed files, rebuilds each index once and saves the
  caches once. For the Spring index, find where the 182 ms goes (contexts, component scans,
  registrations), then rebuild only what a change can affect, or rebuild when something next
  asks for it, whichever the profile supports. A request after an edit always sees the edit.
- Done when a batch of 30 changed Spring files costs about one rebuild and one save, and the
  cost of an edit in a Spring file is measured and lower.
- Outcome: measured first. `server/smoke/performance.smoke.ts` now also reports, on the
  reference project once the jars are read (410 Spring files): the jar readers, the Spring
  rebuild and its parts (`ProjectState.profileSpringRebuild`), the Spring checks and every check
  of the project (`projectProblemsByFile` in `server/src/projectProblems.ts`, moved out of
  `publishDiagnostics` so both call it), a batch of the 30 largest own Spring files and of the 14
  own items.xml files through `ProjectState.takeChanges` (the watched-files path, moved out of
  `filesChanged`; "changed" by forgetting their cache entries, so they're read and parsed again
  and nothing is written into the project; caches in a temp folder), and an edit of the largest
  own Spring file in an editor text. Median of five where repeated, three runs each; on this
  machine the rebuild is 77 ms, not the 182 ms measured before the phase. Where the 77 ms went:
  laying out the contexts (properties, web.xml, locations resolved against 152 resources folders,
  imports followed) 44 ms, component scans and configuration classes 17 ms, registrations 15 ms.
  Before → after: Spring rebuild (a Java change, a file changed with the same imports) 77 → 34 ms
  (contexts 44 → 1 ms; scans and registrations unchanged); laid out again (a properties change,
  an import) 77 → 78 ms; a batch of 30 Spring files 3,730–3,880 ms → 45–47 ms, then one save of
  46–48 ms two seconds later; a batch of 14 items.xml files 200–216 ms → 7–8 ms, then a save of
  10–12 ms; an edit of the largest own Spring file (79 beans) after the pause 78–80 → 34–36 ms,
  with every check after it 105–111 → 62–63 ms. Unchanged and not worked on: the Spring checks
  23 ms, every check 29 ms, the jar readers (jars without sources 410–460 ms with a longest
  stretch of 130 ms; what the jars hold 750–790 ms, longest stretch 213 ms). The smoke checks the
  index with the contexts kept is the same as laid out again (contexts, files, and the winner of
  every name).
- How: `filesChanged` groups the changes by project, and `takeChanges` re-reads each changed file
  (`reread`), then rebuilds the types, beans and Spring index once each, at most; a
  localextensions.xml, an extensioninfo.xml, or an items.xml or beans.xml added or removed makes
  it return `reload` with nothing else done, and `filesChanged` loads the project once. The order
  after it is as before: indexes, loads, problems, `projectsChanged`, open scripts, project-wide
  checks. A properties or web.xml change now publishes problems too (it rebuilds the Spring
  index, whose checks it can change). Saving left `updateFile` and the batch: `scheduleCacheSave`
  writes the caches through `later` 2 s after the last change that left one unsaved (none in
  memory-only tests), and `dispose()` and the shutdown request write a pending save at once; the
  load and `rebuildSpringIndex` (after the jars without sources, after a Java edit) still save at
  once.
- The Spring index: rebuilt as before, at the same points and synchronously, so a request after
  the pause or after the watcher event sees the change, and every reader that compares
  `project.spring` by identity gets a new index each time; nothing is lazy, so completion pays
  nothing new. What's kept is the layout of the contexts (`currentSpringLayout`): reused while the
  model, the jars' XML and the properties and web.xml are the same, every file a context lists
  still exists, no XML file came or went in a batch, and each changed Spring file imports the same
  locations in the same order (`sameImports`); a deleted Spring file lays them out again. A
  changed file is parsed once, for the comparison, and the rebuild takes that parse.
  `CACHE_FORMAT` unchanged: nothing cached changed shape.
- Tests: `serverChanges.test.ts` (5, over the protocol on a copy of the fixture in a temp
  folder): a batch of 8 Spring files rebuilds once with the layout kept and answers the new beans;
  an items.xml and a Spring file in one batch rebuild each index once and both answer; a batch
  with localextensions.xml and extensioninfo.xml loads once with no rebuild before the load; an
  open Spring file edited to import another file lays the contexts out once, then definition,
  references and the Spring checks see the imported bean, and a later edit with the same imports
  keeps them; with a storage folder, the save comes after the request is answered and once, at
  shutdown. `workspace.test.ts` (3): when the layout is kept and when it's laid out again (an
  edit, a batch, an import, local.properties, a file added, a context file gone with and without
  its event), a batch with an extension configuration file taken as a reload only, and
  `sameImports`. Counted with spies on `ProjectState`'s own steps.
- For 18.6: the Spring cache save after a batch of 30 is 46–48 ms (the whole file, for one
  changed own file); it now runs from a timer, so splitting the files makes that timer cheaper
  rather than a request faster. `ProjectState.hasUnsavedCaches()` and `FileCache.unsaved` say
  whether there is anything to write.

**18.6 Caches: SAP's files apart from the project's** (1 day). Needs: 18.5.
- Why: 31–49 MB per workspace, read whole at startup (120–240 ms of the 0.75 s) and written
  whole when one file changes. Almost all of it is SAP's files, which change only with the
  platform. A Spring entry is 44 KB on average.
- What: SAP's files (platform, modules) and the project's own in separate cache files, so a
  change in the project rewrites a small file. Look at what a Spring entry holds and leave
  out what the index doesn't need or can work out again cheaply. Old cache files are removed.
- Done when measured: size on disk, startup with the cache, and the save after one own file
  changed, before and after.
- Outcome: measured first, on a cache of the reference project written to a temp folder (401
  Spring files cached, 127 items.xml, 115 beans.xml, 1,475 Java files of scanned packages, 65 jars
  and class folders). 35.7 MB on disk: Spring 24.4 MB (read and parsed in 74 ms), items 5.6 MB
  (20 ms), beans 5.2 MB (16 ms), components 0.5 MB, compiled 28 KB (written after the jars are
  read). SAP's files (platform, modules) are 357 of the 401 Spring entries and 23.0 of 24.4 MB, 113
  of 127 items.xml (5.3 MB), 96 of 115 beans.xml (4.7 MB), 1,439 of 1,475 Java files and every
  compiled root. Where a Spring entry's bytes went: beans 12.9 MB (properties 4.4 MB of it),
  references 6.5 MB, aliases 4.1 MB, imports and scans under 0.1 MB; across all of it the file's
  own path, repeated in every location and declaration, was 13.2 MB (54%), and the ranges' field
  names and numbers 5.0 MB (20%). items.xml and beans.xml the same: the path 40% and 47%, ranges
  21% and 22%. So nothing is left out: what weighs is what repeats.
- What: each of the five caches is two files, `<kind>-sap-<i>.json` and `<kind>-own-<i>.json`
  (`SplitCache` over two `FileCache`s in `server/src/fileCache.ts`, behind a `Cache` interface
  `ProjectState` takes). The line is drawn by path, as `areaOf` draws it: a file in `bin/platform`
  (or the layout's platform folder) or `bin/modules` is SAP's, everything else own, including
  what's in no extension (the own files are the small ones written on every change). So a path
  never changes owner; an extension moved between areas has new paths, read once into the other
  half, and `retainOnly` after the load drops the old ones (each half keeps only the listed files
  that are its own, so an entry in the wrong half can't stay). `unsaved` is either half's; a save
  writes only the halves that changed. items, beans and Spring entries are written by
  `parsedFileCodec`: a location in the file is `[line, character, line, character]`, the file's
  path and extension elsewhere `0`, and reading puts them back in place (equal values, same key
  order, one copy of the path instead of one per location). Components and compiled stay plain
  JSON (small). Old-named files (`<kind>-cache-<i>.json` and their temporary files) are removed at
  startup, nothing else in the folder. `CACHE_FORMAT` 9 → 10.
- Before → after (performance smoke, three runs each): on disk 35.7 → 10.7 MB (Spring 24.4 →
  6.0 SAP + 0.4 own, items 5.6 → 2.1 + 0.1, beans 5.2 → 1.5 + 0.1, components 0.5 → 0.5 + 18
  KB); startup with the cache 318–354 → 268–271 ms, without it 596–609 → 601–607 ms (it writes
  the caches whole, as before); heap held by a project loaded from the cache 63 → 44 MB (loaded
  without it, 56 MB both); the save after one own Spring file changed 46–49 ms writing 24.4 MB →
  2.7–2.8 ms writing spring-own (0.4 MB); after the batch of 30 own Spring files 48–55 → 2.7 ms;
  after 14 items.xml 10–12 → 1.2–1.3 ms. The smoke reports' counts are the same as before.
- Not done: putting off reading SAP's half (a load parses every items.xml and beans.xml and every
  Spring file of the contexts, and the scans read the Java files, so nothing at startup can go
  without it); reading it off the main thread while discovery runs (the read is a few ms of the
  28 ms, the rest is JSON.parse, which can't overlap); leaving out fields (what's left is names,
  classes, references and the flags; the largest that could be worked out again, `id` as the first
  of `names`, is 0.3 MB, not worth a change of shape); another container: at 6 MB for SAP's half,
  written once per platform or extension version, one JSON document read with JSON.parse is still
  the fastest thing node has without a dependency, and own halves under 0.5 MB make appending
  pointless.
- Tests: `fileCache.test.ts` (6): an own file's change rewrites only the own half (mtime of the
  other unchanged) and the next start hits both; `retainOnly` drops from both halves and an entry
  in the wrong half; a corrupt half starts empty while the other is read; nothing written without a
  folder; the codec reads back equal values in the same order for the fixture's items.xml,
  beans.xml and Spring files, and keeps a location in another file and another extension as they
  are. `workspaceCaches.test.ts` (6, on a copy of the fixture): SAP's files written once and read
  at the next start with no write, one own Spring file changed rewrites only `spring-own-0.json`;
  shopfacades moved to `bin/modules` is read once into SAP's halves and gone from the own ones,
  then all hits; an extension no longer loaded and a SAP file removed are dropped from both; old
  names removed and `classpath/`, `other.json` and look-alike names kept; corrupt files start empty
  and answer the same; the indexes from the cache answer the same as parsed afresh (every type and
  bean declaration, every Spring file, what every name of every context resolves to).
  `serverChanges.test.ts` (+1 over the protocol): start, stop, start again with a storage folder,
  no misses the second time and the same types, symbols and definition. The 18.5 test that read
  `spring-cache-0.json` reads `spring-own-0.json` now.

**18.7 Requests with types; the Java classpath off the extension host** (1.5–2 days).
Needs: 18.2.
- Why: custom requests are typed by convention (`sendRequest<T>(METHOD)` on one side, an
  untyped handler on the other). And the client does project work in the extension host,
  which every extension shares: `planFor` in `client/src/javaSetup.ts` discovers the project
  again and builds the classpath (80–170 ms and 15–36 ms on the reference project), the
  status check looks at every class file of SAP's module class folders (86 folders, 11,477
  files, about 430 ms), and packing them into jars (47 MB) runs synchronously inside
  `withProgress`, so the progress can't move and other extensions wait.
  `client/src/librarySources.ts` discovers the project again too.
- What: `protocol.ts` exports a typed request (parameters and result) for each custom method,
  used by both sides. The server, which has the project model already, answers what the Java
  setup needs (classpath, fingerprint, whether the packed jars are current) and does the
  packing, reporting progress; the client keeps the questions, the settings and the status.
- Done when the client no longer imports `discoverProject` or `javaClasspath`, and the Java
  setup and its tests work as before (fixture and real project).
- Outcome: `protocol.ts` exports a typed request (`RequestType`/`RequestType0`) or notification
  (`NotificationType0`) per custom method, built on the old method strings (kept, and the tests
  that use them unchanged); both sides use them, so a handler or a call that doesn't match is a
  compile error (tried: an ImpEx row query answering a number and a type list of wrong entries
  fail `npm run typecheck`). At runtime it imports only `vscode-jsonrpc`'s `lib/common/api.js`,
  which both bundles had already through their libraries; `vscode-jsonrpc` 10.0.1 (installed) is
  declared in `server/package.json`. Production bundles, as the script builds them now (minified):
  extension.js 578,890 → 564,733 bytes (discovery, the jar writer and the bundle check left it),
  server.js 515,590 → 525,065 (they came in, with the new handlers).
- Three requests, each naming the installation by its hybris folder and answering null when the
  server hasn't it: `hybris/javaClasspath` (the classpath of the loaded model, its fingerprint,
  the jars that bundle others), `hybris/javaClasspathCurrent` (fingerprint now, and whether every
  packed jar and bundle copy in the client's `jarDir` is current) and `hybris/javaPack` (packs into
  the client's `jarDir`, answers the classpath packed, its fingerprint, packed jars, count written
  and copies, with LSP work done progress "n of m class folders"). `server/src/javaSetup.ts` does it
  with the core functions, which stay where they were: a turn of the event loop before every 20
  jars of the bundle check, every bundle copy, every class folder packed or checked (`JavaSteps`,
  injectable). One piece of Java work at a time (two packs into one folder would write the same
  files), tracked like background work so `idle()` and `dispose()` wait for it; it stops at the
  next turn once the server is disposed. The client keeps the question (same counts, from the
  classpath request), the settings (from the classpath the pack answers), the status bar, the
  offers and the downloads; `planFor`, `pack` and `copiesCurrent` are gone from it, and it no
  longer imports `discoverProject` or `javaClasspath`. A class folder that fails fails the request
  with the error's own message (the command fails as before, and the error is in the server's
  output); its old jar stays, as writeJar replaces it only once complete; a bundle that can't be
  copied stays as it is, as before. A reload during a pack: the pack goes on with the classpath it
  started with and answers it; the status check after the reload finds the fingerprint changed and
  offers the update.
- Measured on the reference project (86 class folders, 520 jars, 3 bundles), warm file cache, the
  old path in a script and the new over the protocol in `server/smoke/javaSetup.smoke.ts`, three
  runs each. Before, all of it on the extension host: discovery 48–78 ms and the classpath 16–22 ms
  on every status check and setup, the bundle check 120 ms, packing 785–1,560 ms (one folder up to
  75–165 ms) and copying the bundles 87–100 ms in one go inside `withProgress`, the status check of
  the jars 122 ms. Now on the server: the classpath request 187–207 ms (longest stretch without an
  answer 51–71 ms: the bundle check's own computation, 43 ms, in one go), a full pack 1,254–1,264 ms
  (longest stretch 85–86 ms, the largest class folder or bundle copy), the status check with every
  jar current 162–163 ms (longest stretch 15 ms), a pack with nothing to write 475–482 ms (the
  copies are written again each time, as before). In the harness the client shares the event loop,
  so a request's round trip takes a few turns: serverInfo requests sent one after another during
  the full pack waited at most 180–185 ms. The classpath, fingerprint and settings (javaSettings with
  a made-up jar folder) through the requests, the pack included, are identical to what the client
  computed before (compared as JSON).
- Tests: `serverJava.test.ts` (5, over the protocol on a copy of the fixture, jars in a temp folder):
  the classpath request equals discovery's, null for an unknown folder; pack, nothing packed the
  second time, a touched class folder packed again, the status check and copies; a hover sent after
  the first of 12 class folders is answered before the pack; a folder that fails rejects the request
  with its message, keeps the old jar and the server answers; two packs at once run one after the
  other. `javaSetup.test.ts` (5, injected steps): one class folder per turn with other work running
  between, 20 jars per turn, the same bundles as reading at once, a failed copy left out.
- Run after the phase on the Gradle project (2211-jdk21.18), in a test VS Code with Red Hat Java
  1.58: `smoke-java` set up in 3 s (74 source paths, 606 libraries, 203 with sources, 87 jars
  packed, JDK 21 the default runtime, state `set-up`); on a clean import SAP's classes resolve from
  `coreserver.jar`, `models.jar` and a packed module jar within 10 s, as do a Spring `class`, a bean
  of a compiled class (a `@Bean` method opens its configuration class), the items.xml link in
  the hover and the lens in the Model class, and Git's view of the index; a unit test class
  passes on Red Hat Java's classpath (18 tests), the Java server at 1.9–3.2 GB. `smoke-ant` runs
  the same class through ant from the test controller: 18 of 18 in 28 s.
  Red Hat Java writes into the project only before the setup: on its first start it imports the
  Gradle build, which rewrote 17 tracked `.project` files and added four Buildship settings
  files. With the settings written, a clean import changed no file there.

**18.8 Quick fixes from codes, not messages** (1 day). Needs: 18.2.
- Why: `server/src/features/quickFixes.ts` recognises problems by the text of their messages
  (`/^Unknown type "/`), though every problem has a code. `goToDeclaration` in the client
  picks a command by its title.
- What: fixes are found by the kind of check and its code; what a fix needs (the type it
  looked in, the enum, the Spring context) travels in the problem's `data`, set where the
  check creates it. The client picks commands by a field. Messages can then be reworded
  without breaking a fix.
- Outcome: a kind of file's entry in the table of 18.2 has `quickFixes`: the kind of check its
  problems are of and a fix per code (typed by core's code unions, so a code that doesn't exist is
  a compile error); `onCodeAction` locates the document once and asks its entry, and a document of
  no kind still gets the two check-setting actions from `data.check`. The fixes stay beside each
  kind's checks (impex.ts, flexibleSearch.ts, processXml.ts, itemsChecks.ts, backoffice.ts,
  springChecks.ts); quickFixes.ts keeps the shared ones (types, attributes, Spring names) and
  the edit distance. Query files, .pgq files and Java strings share one list, so a query in Java
  gets what a query file gets. What a fix needs is `ProblemData` in core (`owner`, `enumType`,
  `context`, `replacements`, `missing`, and `check`, which the server adds with the settings),
  a plain `data` field on core's problem types beside `message`, copied as it is into the
  diagnostic; `problemData` reads it back from the editor, leaving out fields of the wrong type.
  The checks with a fix, and what they carry: ImpEx `unknown-type` (nothing: the project's types),
  `unknown-attribute` (`owner`), `unknown-enum-value` (`enumType`), `unknown-macro` (nothing: the
  document's macros), `syntax` (`missing: '$END_USERRIGHTS'`, only on the open
  `$START_USERRIGHTS`; "Add $END_USERRIGHTS"); FlexibleSearch in files and Java strings
  `unknown-type` (nothing), `unknown-attribute` (`owner`, only when the query names one type: an
  attribute without an alias on several types had no fix and has none); items.xml `unknown-type`;
  Backoffice `unknown-type`, `unknown-attribute` (`owner`); business process `unknown-node`
  (nothing: the document's nodes), `unknown-bean` (`context: 'core'`); Spring XML `unknown-bean`
  and `bean-not-in-every-context` (`context`), `unknown-class` (`replacements`, when the check
  found classes of the same simple name). All but the last two offer the closest names to the text
  of the problem's range, as before. No message changed. The Java hover links say what they open
  (`opens: 'itemsXml' | 'beansXml' | 'springBeans'` on `JavaHoverLink` in protocol.ts);
  `declarationLink` picks the one "Go to declaration" follows, and Red Hat Java's hover gets the
  plain commands it got before.
- Checked against the old message-based code before it was removed: 828 problems from the real
  checks (the fixture's ImpEx, query, Java and process files with every word misspelt in turn, and
  its items.xml, Backoffice and Spring files the same way through the project-wide checks) got the
  same fixes from both, 477 of them some. The smoke reports on the reference project are identical
  apart from timings.
- Tests: `quickFixes.test.ts` (+60): for each of the 19 checks with a fix above (ImpEx, a query
  file, a .pgq file, a Java string, items.xml, Backoffice, a process, Spring XML on a fixture
  whose files are edited in memory, shopfacades' Spring file imported by the web context too), the
  real check's problem carries the data and gets the fix; the same fix with the message replaced
  by other text; the same with the check given another severity (its data kept, `check` added);
  no fix for a query attribute on two types, a syntax error that misses nothing, or an ImpEx
  problem asked of a query file; every code listed in an entry is a check of its kind and in the
  spec. The existing cases call the entry's fixes; the two Spring cases that built a diagnostic
  from a message alone carry its code now (`unknown-bean`, `unknown-class`). `phase2.test.ts`
  (+1): what each hover link opens and the link picked by it, not by its title.
  `springChecks.test.ts` (core) reads `context` and `replacements` from `data`. `checks.test.ts`
  (+1): `problemData`. The protocol and extension tests are unchanged.

**18.9 Housekeeping: folders in core, test names, packaging** (1 day). Needs: 18.1–18.8.
- `core/src` is 40 files in one folder behind one `export *`. Folders by area, as `impex/` and
  `flexibleSearch/` already are: the project (layout, discovery, load order, properties), the
  type system, Spring, Java (class files, jars, classpath, library sources), Backoffice,
  business processes; moved with `git mv`. `index.ts` exports the same names.
- The extension tests named after phases (`phase2.test.ts`, `phase8`, `phase10`, `phase15`,
  `phase16`) are named after what they test.
- `npm run package` builds with `--production`. The production build keeps identifiers
  (whitespace and syntax only), so a stack trace from the Output panel stays readable.
- A decision record for the phase in `docs/decisions`.
- Outcome: `core/src` is in folders by area, moved with `git mv` (56 files, tests with their
  modules), only import paths and the fixture paths relative to a test's folder changed:
  `project/` (layout, discovery, localExtensions, extensionInfo, loadOrder, properties, and
  problems, the configuration's problem type, which only those use), `typeSystem/` (itemsXml,
  typeIndex, itemsChecks, beansXml, beansChecks), `spring/` (springXml, springIndex,
  springChecks, componentScan, javaSpring, with `spring.test.ts` and `backofficeModules.test.ts`,
  which tests the Spring index's Backoffice contexts), `java/` (javaFiles, javaOutline,
  classFile, jarContents, jarWriter, javaClasspath, classpathBundles, librarySources,
  `java.test.ts`), `backoffice/`, `processes/` (processXml), `testRunning/` (testDiscovery,
  junitReport, debugPort, `tests.test.ts`), beside `impex/` and `flexibleSearch/`. At the top:
  index, xml, text, readText, checks and paths (path comparisons that layout, extensionInfo,
  localExtensions, javaFiles, processXml, componentScan and springIndex all use). The barrel
  exports the same 190 values (listed before and after, identical); `tsc` over server, client
  and core's smoke files checks the types. `checks.test.ts` names the checkers' sources by path,
  updated. Core has no import cycle; `importCycles.test.ts` now checks `core/src` too (+1). The
  paths in the Outcomes above predate the move.
- The tests named after phases: client `phase2` → `springAndJava`, `phase8` →
  `processesAndComponentScan`, `phase15` → `springChecks`, `phase10` → `settings` (check
  settings, ImpEx formatting, the project-wide scope), split along its suites into `java` (the
  Java navigation status, Model classes from your own code) and `antTasks`, `phase16` →
  `springJars`, split into `gitViews` (read-only views of a Java file); server
  `features/phase2` → `features/navigation`. Tests and suite titles unchanged (the client's
  suite is still called "Phase 2 on fixtures/shop"); the extension profiles run 60, 2 and 64
  as before. The old compiled files in `client/out/test` were removed by hand: the build doesn't
  clean that folder, and vscode-test runs whatever `*.test.js` is in it.
- `npm run package` builds with `--production`, which now minifies whitespace and syntax and
  keeps identifiers, with no source maps and no test bundles. Sizes of extension.js and
  server.js: development 1,178,387 and 1,050,162 bytes, fully minified 564,861 and 525,983, the
  new production 831,358 and 772,321. The VSIX (48 files: manifest, readme, changelog, the two
  bundles, icons, grammars, snippets, walkthrough, screenshots; no sources, maps or tests) went
  from 3,539,948 bytes (development bundles) to 3,472,765: the screenshots are most of it and
  JavaScript compresses well. The production server.js run over stdio on the shop fixture
  answers initialize, serverInfo and a hover and exits with 0 after shutdown and exit; a throw
  put into a copy of it is logged as `at validateImpex (…/server.js:16:15899)`, `at
  impexDiagnostics (…)`, `at async guard (…)`.
- `docs/decisions/0004-server-structure.md`: the structure of phase 18 and the rule that keeps
  each part.
- Folders left in the temp directory: `npm test` left one `hybris-classpath-`, `jdk-`,
  `library-sources-`, `jar-contents-` and `backoffice-modules-` folder and 13 `jar-` folders per
  run (javaClasspath, librarySources, jarContents and backofficeModules tests in core; the jar
  folders were what librarySources' jars were packed from), and workspace.test.ts's cache test
  removed its folder only when it passed. Each now removes what it made, pass or fail
  (`afterAll`, `onTestFinished`); nothing of ours is left after `npm test` and the extension
  tests. The 5,544 folders earlier runs left were not removed.
- A business process file named with `.XML` was real: its closed-file problems were published,
  but opened it had no kind (no hover, navigation or fixes). The open-file test and `whileOpen`
  now take `.xml` in any case, like the closed-file test; `serverFeatures.test.ts` (+1, on a copy
  of the fixture) failed before the fix.

### Phase 19: What the project's files don't answer yet

From the analysis of 2026-11-27: what the extension does, set against the IntelliJ plugin's
README and changelog (up to 2026.3.3), and how often each candidate's pattern occurs in the own
extensions of the two reference projects. The counts are regular expressions over the files, so
approximate; they're given as "Gradle project / ant project". Everything still works from the
files on disk: where a chunk names a started server, it's only to confirm a rule or a result
once, not to run the feature.

Suggested order: 19.1, 19.2 and 19.3 first (two questions navigation can't answer yet, and the
one feature made for reviews), then by what daily use asks for. The chunks above 5 days' upper
estimate list their parts, each of which ends in a working state.

Looked at and left out: JSP and tag files (about 1,560 files on the ant project with 4,500
`<spring:theme code>` keys and 3,000 tag directory imports, 10 files on the Gradle project),
out of scope for now; and everything that needs hAC or the Cloud Portal, as before.

**19.1 Configuration properties** (3–5 days). Needs: 2.4, 6.4.
- Why: `project.properties` and `local.properties` get links only. Where a property comes from
  and which file wins is asked daily; 116 / 420 uses in Java and Spring XML, 219 / 940 keys
  defined in own extensions.
- A property index: every key with each place that defines it and its value, in the order the
  platform reads them (the platform's `project.properties`, each loaded extension's in load
  order, `local.properties`, then the files of `HYBRIS_OPT_CONFIG_DIR` from
  `hybris.tests.environment`); the last one wins. Find out first what else the platform reads
  (`advanced.properties`, tenant files). The three places that merge properties today (the
  Spring index, the `$config-` keys of ImpEx, the debug port) read this index instead.
- Uses: `Config.getParameter("…")` and its typed variants, `getConfiguration().getString("…")`
  and its variants, `@Value("${…}")` in Java; `${…}` in Spring XML; `$config-…` in ImpEx (there
  already). A key given by a constant of the same class is followed, other expressions aren't.
- Go to Definition from a use to the definition that wins; the hover shows the value and the
  chain of files that define the key, in order. In the properties files: the same hover on a
  key, Find References (Java, Spring XML, ImpEx), and in `local.properties` completion of the
  keys other files define, with their value.
- Checks, a kind of their own (`properties`): a key defined twice in one file (the later one
  wins); a key that is read with no default and defined nowhere, as information only, since
  environment variables and the cloud's own configuration can't be seen from the files. Count
  the second one on the real projects first and drop it if it's mostly noise. Off while the
  platform isn't on disk.
- Not in: properties from `manifest.json`, `y_` environment variables and runtime property
  files.
- Done when Go to Definition works from all three kinds of use on both reference projects, the
  winning value of 20 keys picked on the ant project (which has an optional config folder) is
  right, each checked by hand, and every reported key was looked at.
- Outcome: `core/project/propertyIndex.ts` (every key with each definition, in the platform's
  order), `propertyUses.ts` (the reads in Java, Spring XML and ImpEx, from the tokens of
  `javaQueries`), `propertyChecks.ts` (`duplicate-key`, `unknown-key`), and in the server the
  reads of every source folder, Spring file and own ImpEx file, kept per file and read in the
  background after loading, and `features/properties.ts`. The Spring contexts, the ImpEx
  `$config-` keys and the debug port read the index (the client discovers the project for the
  port). What the platform reads, found first in `ConfigUtil` (its bytecode): the build's
  `data/build.number` (`build.version.api` and the like) before `advanced.properties` and the
  platform's `project.properties`; each extension's `production.properties` after its
  `project.properties` when `development.mode` isn't `true`; `HYBRIS_RUNTIME_PROPERTIES` before
  the optional folder; the optional folder from `HYBRIS_OPT_CONFIG_DIR`, else from
  `hybris.optional.config.dir` in what was read so far (the Gradle project's build writes it
  into `local.properties`), and of it only the `NN-local.properties` files, by their number (the
  debug port read every `.properties` file by name); then `y_` variables and runtime files.
  Tenant files apply to other tenants only and aren't read; the names the platform sets itself
  (`tenantId`, the `HYBRIS_*_DIR` folders) count as defined. The index has 155 files and 3,139
  keys on the Gradle project, 187 and 4,943 on the ant project, built in 9–11 ms and 15–17 ms.
  Reads in the own extensions: Java 52 / 398 (15 / 112 through a constant, 28 / 154 with a
  default), Spring XML 80 / 156, ImpEx 16 / 276. Go to Definition over the protocol from every
  read whose key is defined landed on the definition that wins: 117 on the Gradle project (34
  Java, 67 Spring XML, 16 ImpEx), 776 on the ant project (347, 153, 276); 0.3–2.5 ms each
  (median). Reading every file in the background takes 0.87–0.93 s and 1.55–1.56 s (three
  runs), checking 2–3 ms. The 20 keys picked on the ant project (winners in the optional folder,
  local.properties, extensions, the platform and `advanced.properties`) were each checked with
  grep against every properties file: all right, and the optional folders of the project's other
  environments rightly not read. One shows a slip of the project: its
  `email.regex=\A…\z` reaches the platform as `A…z`, as Java's properties format drops a
  backslash before a letter. Counted first, `unknown-key` gave 3 / 16 reads; the noise was
  `${tenantId}`, `build.version.api` (from `data/build.number`, now read), `HYBRIS_BIN_DIR`, a
  test that mocks `Config` (tests are left out now) and `@Value("${" + KEY + ":}")` read as a
  key `"` (literals and constants are joined now). Left: 0 / 12 reads of 9 keys, each looked at,
  all real: keys no file of this environment sets, read with a null check (settings of a payment
  provider's extension, one of them in four controllers, credentials of a review service, a
  licence file set only in the production environment's folder), so it stays on, as
  information. `duplicate-key`: 2 / 0, the Gradle project's generated `local.properties` sets
  one key three times (SAP's `advanced.properties` sets some twice too, not reported). Off
  without the platform: `unknown-key` only; a key set twice is a slip with or without it. Beyond
  the chunk: completion also in the optional folder's files; the extension tests found that
  Language Support for Java gives `.properties` files the language `java-properties`, which
  the client didn't serve (the links on Spring files there never worked with it installed).

**19.2 What Spring assembles: interceptors, populators, merge directives** (4–6 days). Needs: 15.1.
- Why: the index knows every bean, but not what SAP Commerce builds out of them. "Which
  populators run in this converter" and "what intercepts this type" need a search through every
  extension today. 71 / 369 converter and populator beans, 23 / 58 merge directives, 11 / 105
  interceptor mappings.
- Part 1, interceptors (1.5–2 days): beans of `InterceptorMapping` with their `typeCode` and
  `interceptor`. The `typeCode` value goes to the type in items.xml, completes, and is checked
  (an unknown type). A type's hover in items.xml and its Model class list the interceptors of
  the type and of its supertypes, by kind (prepare, validate, load, remove, init defaults, from
  the interfaces of the interceptor's class where it can be read). Find References on a type
  lists its mappings.
- Part 2, converters and populators (2–3 days): a converter's hover lists its populators in the
  order they run: its own `populators` list (through `parent` and `merge="true"`), then what
  `modifyPopulatorList` beans of other extensions add or remove, in load order; each entry
  links to its bean. A populator's hover names the converters it ends up in. Configurable
  populators (`configurablePopulatorModification`) the same way, by option.
- Part 3, merge directives (1–1.5 days): `listMergeDirective` and `mapMergeDirective` beans. The
  target bean's hover shows what is merged into which property, and from which extension; the
  directive's hover names its target and property.
- Done when the populator lists of 10 converters and the interceptors of 10 types on the ant
  project equal what a started server has (a Groovy script that prints them), order included.
- Outcome, part 1: `core/spring/interceptors.ts` (the mappings the registry gets, the kinds of an
  interceptor class, what runs for a type), the Spring XML parse keeping the values of the
  properties in `PROPERTIES_WITH_VALUES` (values, refs, and inner beans by their index in the
  file's beans, which the cache keeps; lists with `merge`), `SpringIndex.liveBeans` (the beans a
  context makes from its XML, each name's winner at the place the name was first registered,
  nameless beans where they stand) and `classOf` (own class or a parent's), a Spring check
  `unknown-type` (a warning, with the closest types as quick fixes), and in the server
  `features/interceptors.ts`: the hover of a type in items.xml, of a Model class and of a
  `typeCode`, Find References on a type and on a `typeCode`, Go to Definition and completion of
  `typeCode` (`<property>` and `p:`). The rules, read first in the class files of
  `DefaultInterceptorRegistry`, `InterceptorMapping` and `ComposedType` in the ant project's
  `coreserver.jar` (javap; the Gradle project's three classes are the same bytes): the registry is a
  bean of the core context (`interceptor-spring.xml`, `autowire="byType"`), so it gets the
  InterceptorMapping beans of the core and global contexts and none of the web contexts; it
  registers a mapping under its typeCode in lower case, also for a type that doesn't exist (with
  a warning); for a type it takes the type and `getAllSuperTypes()` (nearest first) reversed, so
  `Item` first, keeps the mappings whose interceptor `isInstance` of the kind's interface, sorts
  them with `OrderComparator.sort` (stable; the default order is `Integer.MAX_VALUE`) and then
  `removeAll`s every mapping's `replacedInterceptors` (by object: a bean, not a class). The
  `InterceptorExecutionPolicy` disables interceptors only by session attributes, which files
  don't show. Of what isn't plain text: `T(….XModel)._TYPECODE` is read as `X`, and
  `Ordered.HIGHEST_PRECEDENCE`/`LOWEST_PRECEDENCE` with a number added or taken away as an order;
  other expressions are listed as not read (none on either project). Measured (three runs each):
  the ant project has 406 mappings (56 own, all in the core context), for 221 types; 32 without
  a name, 6 with an inner bean, 14 typeCode expressions, 23 that replace others; every
  interceptor's kind was read (36 of two kinds or more), every type is declared, no
  `unknown-type` problem. The index takes 1.5–3.5 ms, the lists of all 1,465 item types 28–38
  ms, reading the interceptor classes' kinds 116–117 ms the first time (in the background after
  the jars) and 1–2 ms after. The Gradle project: 326 mappings (6 own), 179 types, 27 without a
  name, 6 inner beans, 8 expressions, 10 replacing; 1.4–2.1 ms, 893 item types 16–21 ms, kinds
  58 ms the first time; no problem. The counts in Why (11 / 105) were lines that name the class,
  and a mapping's id often ends in `InterceptorMapping` too: they are 6 / 56 beans. Checked on
  the ant project for 10 types (Product, Quote, QuoteEntry, Address, B2BComment, B2BCustomer,
  Employee, CronJob and two of the project's own types) against a second reading, written apart
  for the check, that shares with the index only the loaded extensions and the core context's
  files (regular expressions over those files for the mappings, bean overrides and aliases,
  items.xml for the supertypes, javap and the sources for the interfaces): the 50 lists (type
  and kind) are the same, order included, three of them with a replaced interceptor. **Not done: the comparison
  with a started server**, which wasn't available; `docs/interceptors-per-type.groovy` prints, in
  hAC's scripting console, the lines the smoke script `server/smoke/interceptors.smoke.ts` prints
  for `TYPES=a,b,c`, to compare with diff when a server is at hand. Beyond the chunk: Find
  References and the hover on a `typeCode` too; the hover lists at most 10 per kind; a mapping
  whose interceptor's class can't be read is listed apart, as of a kind not known. Left out: a
  mapping made by a `@Bean` method (none on either project), prototype-scoped interceptors (a
  `replacedInterceptors` of one wouldn't match on a server; none of the replaced ones is).
  For parts 2 and 3: add the properties they read to `PROPERTIES_WITH_VALUES`; `liveBeans`
  gives what a context makes from its XML; the hovers add lines the way `withInterceptors`
  does; the Spring cache format is at 11.
- Outcome, part 2: `core/spring/populators.ts` (`PopulatorIndex`: per context, each converter's
  and populator list's populators in the order they run, each configurable populator's by
  option, the modification beans and what they change; where a bean runs), the Spring XML parse
  keeping `populators`, `list`, `add`, `remove`, `target`, `key` and `keyType` too, with a
  `<map>`'s entries, the items of a `<util:list>`/`<util:set>` and whether a value is a list's
  (cache format 12), `SpringIndex.definitionIn` (the definition a context has under a bean name,
  as Spring's `getBeanDefinition` finds it), and in the server `features/populators.ts`: lines in
  the hover of a bean name (`id`, `ref`, `@Resource` in Java, a process file's bean) for a
  converter, list or configurable populator, and for a populator the ones it runs in. The rules,
  read first in platformservices' sources on the ant project (`AbstractPopulatingConverter`,
  `DefaultPopulatorList`, `ModifyPopulatorList`, `ModifyPopulatorListBeanPostProcessor`,
  `ChildBeanPostProcessorStrategy`, `DefaultModifableConfigurablePopulator`,
  `ConfigurablePopulatorModification`, `ModifableConfigurablePopulatorPostProcessor`; the
  Gradle project's class files are the same bytes), in its two test Spring files with their
  tests, and in Spring 6.2.17's `DefaultListableBeanFactory` (javap; the ant project ships 6.2.17,
  the Gradle project 6.2.19, as the `spring-beans` jars in `platform/ext/core/lib` say): the post
  processors are beans of the core context (`converters-spring.xml`); a post processor reacts to
  the modification beans of its own bean factory and finds the target among that factory's own
  PopulatorList beans, by object, so a web context's `modifyPopulatorList` beans never change a
  converter of the core context, with or without a post processor of their own; a converter
  declared in the web context changes only if that context declares the post processor (neither
  project does), and then every converter and list of that context needs its chain of parent
  names inside the context, else the first modification bean fails and the web application
  doesn't start (the hover says so only when the parent is a bean of a parent context: not for
  an alias, which wasn't run, nor for a name the index doesn't know, which proves nothing);
  each modification is applied when its bean is made, so in the order the
  context lists its beans (extensions in load order, a replaced bean at its first place); it goes to every
  PopulatorList bean of the same bean factory whose chain of parent names has the target's
  name, the target itself included, so a child converter gets its parent's changes whether its
  list merges or replaces the parent's; there it removes the first `remove` (by object) and then
  appends `add`, without looking whether it's there already (the converter takes out duplicates
  of its declared list only, when it's made, before any change), so an `add` can make a
  populator run twice; a `ref` as `populators` is one populator unless it's a `<util:list>`; a
  configurable populator's `add` sets the option (replacing its populator), `remove` takes the
  option out only while it has that populator, and the caller decides which options run. The
  chain of parent names is looked up with `getBeanDefinition`, which reads the definitions and
  not the aliases: SAP's extensions register three aliases named `abstractPopulatingConverter`
  over platformservices' bean, which take the name for `parent` but leave the definition, and
  `liveBeans` now keeps such a definition too (Spring still makes it). Before that fix 726 core
  chains seemed to end at an alias, where the platform would fail to start; after it none does,
  on either project. Part 1's numbers stayed the same. When two extensions that don't require
  each other both change a list (both add, or one takes out what the other adds, or both set the
  same option), the hover says their order isn't certain rather than guess. Measured: the ant
  project's core context has 787 converters and populator lists (406 own), 18 configurable
  populators, 64 `modifyPopulatorList` beans (28 own, 2 that remove) and 1 configurable
  populator modification; all apply, 51 lists change, 2 run a populator twice (an own extension
  adds one the list already has), 5 have an order that isn't certain; its Backoffice web context
  has 2 converters and no modifications. The Gradle project: 390 and 36 own, 6 configurable, 69
  modifications (31 own, none removing) and 4 of configurable ones (1 own); 41 lists change, 14
  with an order that isn't certain, none runs a populator twice. No class had to be taken by the
  shape of its `populators` (all were read). Working out every context takes 26–41 ms on the ant
  project (the core context 15–16 ms) and 11–30 ms on the Gradle project (9–10 ms), the first
  time a hover asks after a Spring rebuild; where a bean runs, 0.02–0.05 ms a hover. Startup and
  the Spring rebuild are unchanged (three runs each, before / after in the same sitting: the ant
  project 1,077–1,086 / 1,080–1,100 ms cold, 576–592 / 563–584 ms warm, rebuild 100–102 /
  100–101 ms; the Gradle project 608–612 / 607–614 ms, 277–280 / 280–283 ms, 35–36 / 35–36 ms);
  the Spring cache grows by 0.2 MB and 0.1 MB, the heap by 2 MB and 1 MB. The Why's 71 / 369 were
  lines naming converters and populators; the own converters and lists are 36 / 406. Checked on
  the ant project for 9 converters (cart, order entry with a removal, product, customer, cart
  RAO with a populator added twice, B2B order with an order that isn't certain, base site,
  image, extended cart), a populator list and 2 configurable populators (one changed by a
  modification) against a second reading written apart for the check (a Python script over the
  core context's files that shares only their list with the index: its own XML parse, bean and
  alias registration as Spring 6.2 does it, parent merge, the modifications applied as above):
  the same lists, order included; then for every named converter, list and configurable
  populator of the core context: 805 on the ant project, 396 on the Gradle project, the same.
  On 2026-11-28 the web-context rule was confirmed on a started server of the Gradle project, in a
  storefront's root web context, in three runs. 1: without the post processor in the web
  context, neither a core converter nor a web one changed, while a core context's modification
  of a core converter did. 2: with `ModifyPopulatorListBeanPostProcessor` declared there, a web
  converter without a parent changed, the core converter (the same object in both contexts)
  still didn't. 3: with also a web converter of `parent="abstractPopulatingConverter"`, the
  first modification bean failed with `NoSuchBeanDefinitionException` and the web application
  didn't start. The index now says each of these in the hover; the configurable post processor
  follows the same rule, read in the class files only. Over 14 projects (12 with the platform on
  disk, 2 without) the "doesn't start" reason fires in no context and no web context declares
  either post processor; the core contexts of the two without the platform have 30 and 405
  chains of parent names the index can't follow, which is why the reason needs the parent to be
  a known bean of a parent context.
  **Not done: the comparison with a started server** of the rest (the lists themselves);
  `docs/populators-per-converter.groovy` prints, in hAC's scripting console, the lines the smoke
  script `server/smoke/populators.smoke.ts` prints for `CONVERTERS=a,b,c`, to compare with diff
  when a server is at hand. The second reading shares the reading of the platform's rules with
  the index, so it confirms the code, not the rules. Not checked against a server either: that
  the modification beans are made in the context's order on a real start (a bean that something
  else needs early would be made sooner), and the platform's load order of extensions that don't
  require each other. Beyond the chunk: the hover says when a removal finds nothing, when a
  populator runs twice and when a change does nothing in its context. Left out: Find References
  from a populator to its modifications, a converter made by a `@Bean` method (none on either
  project), prototype converters. For part 3: `definitionIn` and `liveBeans` follow Spring's
  definitions under aliases now; the parse keeps a `<map>`'s entries for the properties in
  `PROPERTIES_WITH_VALUES`; the hover lines come from `populatorsMarkdown`, added in
  `resolutionMarkdown`, where a merge directive's target could add its own; the cache format is
  at 12.
- Outcome, part 3: `core/spring/mergeDirectives.ts` (`MergeDirectiveIndex`: per context, each
  directive with what it does to each bean its `depends-on` names, and each list or map the
  directives change, with what it held before, what each added or replaced and where, in the
  order they're applied), `listMerge.ts` (the platform's placing of a list directive's `add`,
  which the populator index uses too), the Spring XML parse keeping `depends-on`, a
  `<util:map>`'s entries and class, a list as a map entry's value, `<util:constant>` values, the
  directives' properties, and the values of every property set to a list, set, array or map
  (cache format 13), and in the server `features/mergeDirectives.ts`: lines in the hover of a
  bean name (`id`, `ref`, a Java name) for a bean directives change and for a directive, and on
  a name in a directive's `depends-on`, which is the only place a directive without an id has.
  The rules, read first in the class files of `de.hybris.platform.spring.config` in the ant
  project's `coreserver.jar` (javap: `ListMergeDirective`, `MapMergeDirective`, their two post
  processors, `AddListProcessor`, `SortListProcessor`, `BeanDefinitionValueResolver`; the
  Gradle project's are the same bytes; commerceservices' classes of the same names only extend
  them, as its sources show); the cases of commerceservices' own test (`ListMergeDirectiveTest`
  with its Spring file), worked through by hand with these rules, give what its assertions
  expect, and a unit test has the one between two classes: the post processors are beans of the core
  context (`core-spring.xml`, an extension that declares one of the same name replaces it), so
  a web context's directives change something only when that context declares the post
  processor too, which OCC and storefront web contexts often do (the Backoffice's the list one
  only); on its first bean the post processor takes every bean definition of its own factory
  whose merged class is a directive and that has a `depends-on` (abstract and lazy ones too; the
  depends-on isn't inherited, as Spring takes it from the child) and keeps it under each name the
  depends-on has, as written; when a bean is made under that name (for a `<util:list>`, the list
  it makes, not the factory) the directives are applied to it in the order of the definitions,
  built from their definitions, so before anything else can change the bean. A depends-on that
  names an alias or a bean of a parent context never matches: such a directive is applied when
  the directive bean itself is made (getBean of the name; never for an abstract one), so after
  the ones by the bean's own name, and from a web context it changes the core context's bean.
  The list or map is the bean, or the getter of `listPropertyDescriptor`/`mapPropertyDescriptor`,
  or the field `fieldName` (a descriptor wins). A list directive appends `add` and then, when any
  after or before property is set, places it: from the first place the list has `add` (equals),
  behind the highest index of `afterBeanNames` (getBean), `afterValues` and instances of
  `afterClasses` (searched from the end, and a class found replaces what the names found), then
  in front of the lowest of the before ones, where an old place that isn't `add` any more makes
  the platform fail, and none of the before ones in the list puts it first. A map directive with
  a `key` the map has whose value is a collection adds `value` to it (all of it when `value` is a
  collection); else a `sourceMap` is put whole; else `key` and `value` are put. A directive into a
  converter's `populators` is applied when the converter is made: after its @PostConstruct (so
  not taken out as a duplicate) and before every `modifyPopulatorList`, whose `list` makes the
  converter first; part 2's lists now have them (the ant project: one more list changes, 52;
  the Gradle project has none).
  Where the order can't be known the hover says so: two directives of extensions that don't
  require each other on one list (or one map key), a list whose contents before aren't in the XML
  (a property the class fills, or set by a ref other than to a list bean, which the parse doesn't
  keep), a class that can't be read for `afterClasses`, and a map that isn't a `LinkedHashMap`
  (a `MapFactoryBean` with `targetMapClass`, `map-class`). Measured (three runs each): the ant
  project's core context has 101 list and 69 map directives (27 own), all applied, 91 of them by
  an alias; they change 78 lists and maps (48 lists), 4 with an order that isn't certain, 2
  directives with after or before properties, neither of which moves its `add`; 3 directives into
  properties (2 by descriptor, 1 by field, into `cancelDenialStrategies` and a populator list's
  `populators`); none changes nothing, no list is one whose contents before aren't read. Its web
  contexts: the Backoffice's has the list post processor and no directive; two storefronts have
  14 and 28 directives (25 own), the two OCC web contexts 2 and 4, 6 web context lists of the core
  context changed, 3 `add`s moved in front of a filter, 2 orders not certain. The Gradle project:
  76 list and 56 map directives in the core context (6 own), 75 by an alias, 67 lists and maps
  (41 lists), 3 orders not certain; the Backoffice 2, its OCC web context 19 (16 own, 15 into
  properties), its storefront 1. The own directives are 23 / 54 (the Why's 58 counted files that
  aren't loaded). Working out every context takes 9–20 ms on the ant project (the core context
  6–8 ms) and 6–16 ms on the Gradle project (4–5 ms), the first time a hover asks after a Spring
  rebuild; the hovers on every changed bean and directive of the core context 3–7 ms and 2–5 ms in
  all. Startup and the Spring rebuild are unchanged (three runs each, before / after in the same
  sitting: the ant project 1,085–1,118 / 1,101–1,131 ms cold, 575–598 / 587–593 ms warm, rebuild
  101–103 / 102 ms; the Gradle project 612–723 / 614–623 ms, 281–287 / 280–284 ms, 35–36 /
  35–36 ms); the Spring cache grows by 0.6 MB and 0.4 MB, the heap by 2 MB on both. Checked on
  the ant project against a second reading written apart for the check (a Python script over each
  context's files that shares only their list with the index: its own XML parse, bean and alias
  registration as Spring 6.2 does it, merged definitions, directives found and applied as above):
  every list and map directives change in the core context (78, among them more than 10 of each
  kind, the two with after properties and the one into `cancelDenialStrategies`) and in the four
  web contexts with directives (15, among them the three moved by `beforeBeanNames` and the core
  lists the OCC contexts change), the same contents in the same order; on the Gradle project the
  same, for every context. (The second reading leaves out the Spring files inside jars, the
  Backoffice's cockpit files, which have no directive.) **Not done: the comparison with a started server**, which wasn't
  available; `docs/merge-directives.groovy` prints, in hAC's scripting console, the lines the
  smoke script `server/smoke/mergeDirectives.smoke.ts` prints for `TARGETS=a,b.property,c`, to
  compare with diff (the core context only: hAC's console has that one). The second reading
  shares the reading of the platform's rules with the index, so it confirms the code, not the
  rules; not checked against a server either: that a directive bean by an alias is made at its
  place among the context's beans (one something else needs early would be made sooner, and a
  context that makes beans lazily, as the Backoffice's does with some, might not make it), that a
  getter returns the list it was given, and `${…}` and `#{…}` values, which the hover shows as
  written (the server works them out). Beyond the chunk: the hover on a name in `depends-on`;
  directives into a converter's populators in part 2's lists; a web context's directives on a
  core bean shown on the core bean; what a directive put in place of what in a map. Left out: a
  directive made by a `@Bean` method (none on either project), keys that are beans (shown by the
  bean's name; a server shows them by their `toString`), and the property index for `${…}`
  values. The chunk as a whole: the three parts share the user guide's section on what the
  platform makes out of beans.

**19.3 Review of type system changes against the base branch** (4–6 days). Needs: 6.1.
- Why: the checks of 6.1–6.2 look at items.xml as it is. A review asks what changed, and whether
  `ant updatesystem` will apply it: it adds types and columns, but doesn't drop or alter them.
  Neither the IntelliJ plugin nor the other VS Code extensions do this.
- The base: the merge base of `HEAD` with the default branch (`origin/HEAD`, else `main`,
  `master` or `develop`; a setting names another). The server reads it with git: the items.xml
  files that differ, as they were at the base. Uncommitted changes count. No git, or no base:
  the feature is off, and the server info says why.
- The comparison is in `core`, from two sets of parsed items.xml files to a list of changes, so
  it's tested without git. One server test runs against a temporary repository.
- Reported on the changed line (for something removed: on its parent element), a kind of their
  own (`typeSystemChanges`), each a setting like every check:
  - an attribute or a type removed: the column or the table and its rows stay;
  - an attribute's type, its `columntype` or its persistence changed, or `localized:` added or
    removed: the existing column isn't altered;
  - a deployment's table or typecode changed, or `extends` changed to a type with another
    deployment: existing rows stay where they were;
  - an attribute made mandatory with no default value (the check of 6.2 covers new attributes;
    this one covers existing ones); a unique index added to an existing type;
  - an enum value removed;
  - a relation's cardinality or `ordered` changed, or an end's qualifier renamed;
  - an attribute removed and another of the same type added in the same type: probably a
    rename, and the data stays in the old column.
- **SAP Commerce: Review Type System Changes**: a read-only summary of the branch per extension
  (types, attributes, relations and enum values added, changed and removed, each a link), and
  whether an update is enough.
- Before coding, each rule is confirmed: from SAP's documentation, or by making the change on a
  started server and running `ant updatesystem`. The rules and their sources go into
  `docs/decisions`. A rule that can't be confirmed isn't built.
- Done when each rule has a fixture case, and the reports for the last 10 merged branches that
  touch items.xml on the two reference projects were each looked at (how many, how many real).
- Outcome: `core/typeSystem/typeSystemChanges.ts` (`compareTypeSystems`: two whole type systems,
  sharing the unchanged files as the same objects, to the types, relations, attributes, enum values
  and indexes added, changed and removed, each with what changed and the problems of the rules;
  problems only for the own extensions), the items.xml parse keeping `<indexes>`, `<columntype>`
  and a relation end's `cardinality` as written (cache format 14), 14 checks of a kind of their own
  (`typeSystemChanges`), and in the server `changedFiles.ts` (the base, the changed files and a
  file at a commit, with git; nothing in it knows about items.xml, for 19.8) and
  `typeSystemReview.ts` (per project: the base read in the background, the comparison against the
  project's type system now, editor text included, the problems and the summary); the request
  `hybris/typeSystemReview`, the notifications `hybris/workspaceTrusted`, `hybris/gitChanged` and
  `hybris/reviewChanged`, and the review's state in the server info. The client: **SAP Commerce:
  Review Type System Changes**, a Markdown preview of a read-only document of its own scheme
  (`hybris-review:`), each change a link to its line, which follows the review while it's open;
  the setting `hybris.review.baseBranch` (restricted). The rules, all read in the 2211 platform's
  class files (javap; `ybootstrap.jar` and `coreserver.jar`, the same on both projects) and
  written down with their sources in `docs/decisions/0005-type-system-update-rules.md`: the update
  diffs the database's schema against a clone of it to which `DbModelAdjuster` only adds tables
  and missing columns and changes indexes, so it drops no table or column and alters no column;
  its DML is INSERT or UPDATE of type system rows, never DELETE and never the items;
  `PatchedYTypeSystemLoader` keeps an existing type's deployment from the database (the platform
  logs that a table or typecode change "won't be performed"), an existing attribute's column, its
  not-unique flag and its persistence type (only property or jalo to dynamic is taken); and
  `MandatoryAttributesValidator` checks an existing item's mandatory attribute only when it
  changed. SAP's KBAs 3781823 (a column type change isn't applied) and 3305866 (removed attributes
  stay) say the same; no help.sap.com page found lists what the update does. Built: a type or
  relation, attribute or enum value removed (information), an attribute's type, column type (by
  database), persistence or `localized:` changed, a deployment changed (own, added, or through
  `extends`), an existing attribute made unique, a unique index added to an existing type (not
  when it only gets more keys), a relation's cardinality (an end without one is `many`, as
  items.xsd says) or an end's qualifier changed, a probable rename (warnings), and an existing
  attribute made mandatory (information: with or without a default, since a default doesn't reach
  existing items, a departure from the chunk's "with no default value"; and existing items don't
  fail their next save, the validator skips unchanged attributes). Severities: none is an error,
  since they stay for the life of a branch and are notes for its reviewer; a warning where the
  database ends up other than the file says or the update can fail, information where it applies
  the change and only leaves data behind. Left out, as not confirmed: `ordered` changed (the
  update adds the position column; what existing links get wasn't found), which table a type
  reads after its typecode changed (the message says only that no rows move), and whether a
  failed index creation stops the update. What reads git again: a moment after the start (2 s,
  off the startup path), the client's notification when the built-in Git extension reports a
  change in a repository (commit, switch of branch, fetch, index) or the window gets the focus
  back, an edit or save of items.xml, a change of the setting, and trust granted; an edit also
  recomputes the comparison at once. No request waits on git: the summary answers from the last
  read and says while it's being read, and the client waits for `hybris/reviewChanged`. git runs
  only in a trusted workspace, with an argument list, a checked branch name, and fsmonitor,
  hooks, external diff and pager turned off. Measured (`server/smoke/typeSystemReview.smoke.ts`,
  three runs each): the branch checked out, the Gradle project: base 37–42 ms, 177 changed files
  51–66 ms, 2 items.xml at the base 9–11 ms, the comparison of 127 files 7–9 ms; the ant project:
  43–47 ms, 25 files 192–226 ms, 1 file 11–12 ms, 161 files 38–45 ms. The last 10 merges that touch
  items.xml: on the Gradle project, of `origin/main`'s first-parent history, 18 differences and 1
  report, not real (a unique index given a third key, a new attribute: rows unique on two keys
  stay unique on three), so a unique index that only gets more keys isn't reported any more, 0
  reports after; on the ant project, the last 10 PR merges of its default branch's first-parent
  history (the others are release merges), 22 reports, of which 2 were attributes moved up to a
  supertype, which are listed and not reported now; of the 20 left, 19 are real (3 unique indexes
  added to SAP's types, 7 column types, among them the PR made for it, 2 attributes made unique,
  a rename, 6 attributes removed), 1 is true with nothing to do (an attribute moved down to three
  subtypes). One merge of 40 moved files (a CCv2 restructuring) showed 0 differences: a moved
  items.xml is compared with the file of the same name it was moved from (in the server too).
  Beyond the chunk: the summary lists every extension's changes but reports problems in the own
  extensions only (an upgrade changes SAP's files too); column types compared by database;
  attributes moved up not reported; the page follows the review. **Not done: confirming the rules
  on a started server**, which wasn't available.

**19.4 ImpEx: document ids, classes and bean names, script lines, columns** (4–6 days). Needs: 4.6, 15.2.
- Why: the largest gap to the IntelliJ plugin, and the ant project has 2,056 ImpEx files.
- Part 1, document ids (1.5–2 days): `&name` columns and their uses in reference columns. Go to
  Definition from a use to the row that defines the id, Find References, rename (F2), the id in
  the outline. Checks: an id no earlier row of the file defines, and one defined twice; count
  them first on the ant project's 1,061 uses (222 files; 4 on the Gradle project), since ids can
  come from a file imported before.
- Part 2, classes and bean names (1–1.5 days): the classes of `translator`, `cellDecorator` and
  `processor` go to their source (or into the jar, as a Spring `class` does) and are checked
  against the class index of 15.2 (22 / 430 uses). `ServicelayerJob`'s `springId` values go to
  the bean of the core context and are checked: a wrong name fails only when the job runs
  (15 / 323 cron job, trigger and job headers). A trigger's `cronExpression` gets a hover that
  reads it in words.
- Part 3, script lines (0.5–1 day): Groovy and BeanShell in `#%` lines are highlighted as code
  (VS Code's own Groovy grammar, embedded), with the markers `beforeEach:`, `afterEach:`, `if:`
  and `endif:`. 1 / 792 lines (171 files).
- Part 4, columns (1–1.5 days): a hover on a value names its column (the attribute and its
  type), which a wide table hides. Commands on the block under the cursor: remove the column,
  move it left or right, insert one; values move with their header, multi-line values stay
  whole.
- Done when both reference projects' ImpEx files parse as before (the smoke report), what the
  new checks report there was each looked at, and the commands leave a formatted block
  formatted.
- Outcome, parts 1–2: `core/impex/documentIds.ts` (the `&name` columns, the ids their rows
  define and the values of references that use them), `references.ts` (the classes of
  `translator`, `cellDecorator` and `processor`, a job's `springId`, a trigger's
  `cronExpression`), `cron.ts` (a Quartz expression in words, with its fields named), the four
  checks in `analysis.ts`, and `resolve.ts`, where what analysis and navigation share moved so
  the new modules import no cycle. In the server: definition, references, hover, highlights,
  rename and the outline for ids; definition and hover for classes (one without source goes
  through the request a compiled bean's class uses, so the client asks the Java extension) and
  for job beans; quick fixes (the ids of the column, the classes of the same simple name, the
  core context's names); the project-wide checks run again once the jars are read. What ImpEx
  does with ids, read in impexserver.jar (2211, bytecode: `DocumentIDRegistry`,
  `ImpExImportReader`, `Importer`, `DocumentIDTranslator`) and in the platform's tests
  (`ImpExImportTest`, `DocumentIdTest`): `Importer` makes one registry per import and gives it to
  the reader of every later pass; it maps the name after `&` to its values, each to a PK, in
  hash maps, so both are case-sensitive; a use whose id isn't known yet puts the row aside for
  the next pass (`DocumentIdTest` imports customers whose addresses come below them, with no
  unresolved lines); the same id for another PK throws "id … for qualifier … already used for
  item with pk=…"; `<ignore>` registers nothing. Data a `#%` line includes is read by the same
  reader; another file imported on its own starts empty (commerceservices'
  `DefaultSetupImpexService`, which system setup uses, imports each file with an `ImportConfig`
  of its own), so ids from a file imported before don't resolve. `springId` is declared on
  `ServicelayerJob` (processing-items.xml) and redeclared with defaults by its subtypes
  (`RetentionJob`, `ConsumeAllChangesJob`, `ScriptChangeConsumptionJob`, `Y2YSyncJob`,
  `OutboundSyncJob` and others); `ServicelayerJob.getPerformable()` (processingserver.jar) asks
  `Registry.getApplicationContext()`, the core context, for it. `springIdCronJobFactory`, also on
  `ServicelayerJob`, is read by nothing in processing and is left out. `Trigger` reads
  `cronExpression` with `org.quartz.CronExpression` (quartz 2.5.1); the error messages are
  Quartz's. Counted before building the id checks, on the own extensions: the ant project's 2,056
  files, 380 with ids, 1,380 id columns, 41,634 ids defined and 36,127 uses, of which 35,973 are
  defined in an earlier row, 154 only in a later one, none only in another file and none
  nowhere; 234 ids defined a second time, 68 for the same item (same type and unique values) and
  166 under another `#% if:` line. The Gradle project: 54 files, 3 with ids, 23 definitions, 23
  uses (13 defined further down). So the check is "an id no row of the file defines", not "no
  earlier row" as the chunk said: the 167 uses defined further down are all imported in ImpEx's
  next pass, and reporting them would be noise. Defined twice is reported only when the two rows
  are surely two items (types that aren't subtypes of one another, or one type with the same
  unique columns and other values, macros replaced), not across `#% if:` lines. Both checks are
  warnings and on: they report nothing on the own extensions of either project; on SAP's files
  (676 on the ant project, 1,245 on the Gradle project) the first reports 2, both real, in SAP's
  sample content (an id column whose value lost its `;`, and a link no row defines). Not
  checked: a file that includes data with a `#%` line. Classes: 414 uses of 4 classes on the ant
  project, 23 uses of 7 on the Gradle project (9 through a macro), all found (in a source folder
  or a jar), so `unknown-class` reports nothing; it uses the Spring checks' lookup, which counts
  generated Models and DTOs too. Job beans: 113 `springId` values on the ant project, 5 on the
  Gradle one; `unknown-bean` reported 2 on the ant project: one real (a cache filler job named a
  performable no Spring file declares), one a REMOVE of a job whose bean was gone, so REMOVE
  blocks aren't checked now, and neither is a `default=` no row takes. Both checks need the
  platform on disk; classes wait for the jars. Cron expressions: 88 on the ant project (34
  different) and 8 on the Gradle project, all read in words once a `/` with nothing before it
  was read as `*/`, as Quartz does (`0 /15 * * * ?`). The words are built from the values a field
  stands for, not its text: a step that doesn't divide its field (`0/7` in seconds) lists its
  values instead of saying "every 7 seconds"; `L` or `W` in a list, a name with a step and a year
  step without an end get the fields only. Timing, the ant project's own files parsed and
  checked (the core validation smoke, run alternately with the code of the last commit, seven
  times each): 1,825–2,234 ms before, 1,956–2,098 ms after; reading the ids and the repeats
  alone takes 55–80 ms of it. The server's checks of the same files (three runs) take
  1,129–1,137 ms before the jars are read and 1,076–1,133 ms after, with the class and bean
  checks. The existing ImpEx smoke reports are as before on both projects,
  apart from the 2 ids above. **Not done: trying the navigation into a jar with Language Support
  for Java running, and the features by hand in the Extension Development Host**; they're
  covered by tests over the protocol.
- Outcome, parts 3–4: script lines in the parser (`ImpexDirective` in `core/impex/parser.ts`:
  the language, the marker and the code of each `#%` line; `documentIdRepeats` now asks for the
  `if` marker instead of a regular expression) and in the grammar (`impex.tmLanguage.json`: a
  rule per language, quoted and unquoted, embedding VS Code's `source.groovy`, `source.java` for
  BeanShell and `source.js`, declared as `embeddedLanguages` so comments and brackets follow the
  script's language). Confirmed in impexserver.jar (2211, bytecode): `ScriptCodeLineFactory`
  drops `#%`, reads an end marker alone (`beforeEach:end`, `afterEach:end`, `endif:`), else a
  language right after `#%` and its `%`, then maybe `beforeEach:`, `afterEach:` or `if:` (in any
  case), else BeanShell (`bsh`); the languages are the engines of `scriptEnginesRegistry`
  (scripting-spring.xml: `groovy`, `beanshell`/`bsh`, `javascript`/`js`), named exactly, else
  "Engine name … is not supported". `ImpExConstants.Syntax.CodeMarkers` also has `forEach:`,
  which nothing reads, so it's left out. The script is cell 0 of the line as `CSVReader`
  (coreserver.jar) reads it, trimmed: unquoted it ends at the first `;`, quoted it may hold `;`
  and line breaks, with `""` for a quote. Code runs when the import's `enableCodeExecution` is
  on; `ImportConfig` leaves it to `ImpExImportCronJob`, whose default is true (impex-items.xml),
  and system setup (`DefaultSetupImpexService`) doesn't change it. What the chunk didn't say:
  `impex.legacy.scripting` is true by default (the impex extension's project.properties; neither
  project changes it), and then `ImpExReader.createCodeLineLegacyWay` runs every line as
  BeanShell, joins its cells and knows only `beforeEach:`, `beforeEach:end`, `if:` and `endif:`;
  Groovy, JavaScript and `afterEach:` need it false. The grammar highlights them as written
  anyway, and the user guide says so; a check for them under legacy scripting would be a small
  follow-up. Three things were found by tokenizing: vscode-textmate drops a rule whose only
  pattern is a grammar it doesn't have, so each line rule has a second, never-matching pattern;
  an unquoted line is a begin/while rule, so whatever its code leaves open ends with the line;
  and Java reads `""""` in a quoted script as a text block, so `""` is injected as an escape
  into the embedded code. Tests: the grammar with stub grammars in the unit tests (the bounds of
  a line, the closing quote), with VS Code's own in the extension tests
  (`_workbench.captureSyntaxTokens` on the new fixture `sampledata-scripts.impex`), and in
  `npm run smoke`, which now tokenizes with the grammars of the VS Code the extension tests
  download: 1,566 script lines on the Gradle project (BeanShell 1,204, end markers
  358, Groovy 4) and 2,122 on the ant project (BeanShell 1,454, end markers 664, Groovy 4), all
  files counted; every one read as a script and the line after it as
  ImpEx again, headers recognized and quotes closed as before.
  Part 4: `core/impex/columns.ts` (`impexCellAt`, `editImpexColumn`), the hover of a value in the
  server (the column first, then what a document id, job bean or cron expression says; the
  column alone elsewhere, nothing on an empty subtype field), and the request
  `hybris/impexColumn`, which the client's four commands (**Move ImpEx Column Left** and
  **Right**, **Insert ImpEx Column After**, **Remove ImpEx Column**) apply as one undo step, the
  cursor following the column; they're in the command palette and in an **ImpEx Column** submenu
  of the editor context menu. No default keybindings: none could be shown free on macOS,
  Windows and Linux. A command cuts each line at the `;` that separate its fields as the parser
  reads them and moves the pieces whole; a short row gets empty fields where a value moves past
  its end, which a move back drops again, and the empty fields a row ends with stay. A block the
  formatter would leave as it is gets formatted again with the user's options (an empty column
  inserted at the end is laid out as the formatter lays it out once it has a name). Before
  anything changes, the edited text is parsed again: every row must have its values in the new
  order and every other block its own, else nothing changes. Refused, with a message: a block
  with a syntax error, a header or value continued with `\`, a macro whose value has a `;`, a
  value past the header's columns, and an unnamed column moved to the end (the parser drops an
  empty last header cell, so there'd be no way back; found by the smoke). Round trips
  (`core/smoke/impexColumns.smoke.ts`, in memory: each block with the macros above it, a column
  moved right and back from the first, the middle and the second-last, and one inserted and
  removed after the type, the middle and the last; on the files as they are and after Format
  Document, where each block must also stay formatted): the Gradle project's 54 files, 241
  blocks, 1,160 round trips in each pass, none failed or refused; the ant project's 2,056 files,
  8,370 blocks, 43,841 round trips in each pass, none failed, 4 refused (the unnamed column, in
  four copies of one file). The first runs found two bugs, fixed and now in the unit tests: a
  `;` at the very end of a row, which starts no field of the parser's, and edits applied with one
  copy of the text per row, which took minutes on a block of 100,000 rows. A command on the ant
  project's largest file (16 MB) takes 252–301 ms (two runs of three), most of it reading the
  file back; on the Gradle project's largest (55 KB) 4–10 ms. Parsing all 4,972 ImpEx files of
  the ant project (111 MB), old and new parser alternating in one process, seven times each, in
  three runs: 1,613–1,667 ms before, 1,614–1,696 ms after; its own 2,056 files 838–861 ms before,
  841–862 ms after. The other reports of `npm run smoke` are as before on both projects, timings aside. Not done: trying the commands, the hover and the
  highlighting by hand in the Extension Development Host; the extension tests and the tests over
  the protocol cover them.

**19.5 Type localization files** (2–3 days). Needs: 1.1.
- Why: `resources/localization/*-locales_*.properties` name types and attributes by key, and
  nothing reads them: a typo leaves the type without its name, silently. 273 / 3,618 keys in
  11 / 38 files.
- A file kind for them. Keys `type.<Type>.name`, `type.<Type>.<attribute>.name`,
  `type.<Enum>.<value>.name` and their `.description`: Go to Definition to items.xml, hover,
  completion of types, attributes and enum values. Find out first how the platform matches the
  keys' case. Find References on a type, attribute or enum value in items.xml lists its keys;
  the type's hover shows its name in the languages found.
- Checks, a kind of their own (`localization`): a key whose type, attribute or enum value
  doesn't exist, and a key twice in one file. A type or attribute of your own items.xml with no
  name in any language: information, and only if the count on the real projects shows that
  projects do localize; else off by default.
- Done when what both reference projects report was each looked at.
- Outcome: `core/typeSystem/localization.ts` (the files of the loaded extensions, the four key
  forms, what a key names against the type index, `LocalizationIndex` with the value the platform
  takes per language, the checks), `server/localizations.ts` (each file read once, an open one
  from the editor, the index read in the background after loading), and in the server
  `features/localization.ts`: a file kind of its own, placed before the configuration
  properties' (whose features and checks key on the files the property index reads, so they
  never took these files; a test says so), with Go to Definition from each part of a key, a hover
  with what it names and its value in each language, Find References to the same key in the other
  files, completion of types, then attributes, enum values and `name`/`description`, quick fixes
  (closest types; closest attributes and enum values); in items.xml Find References lists the
  keys of a type, attribute (also on its supertypes and subtypes) or enum value, and the hover
  shows the names and descriptions. Checks of a kind of their own (`localization`), own files
  only: `unknown-type`, `unknown-attribute` (also an enum's value), `duplicate-key` (in any case),
  `file-not-read`, `enum-value-description` (information), and `missing-name` on items.xml,
  information and off by default; `CheckInfo.offByDefault` is new for it (`default` leaves such
  a check off, a severity turns it on). What the platform does, read in the 2211 platform's
  class files (javap; the same bytes on both projects): first from the type system update
  (`TypeLocalization.localizeTypes`, `JaloBasedTypeLocalization`), then a second reading from
  `ant updatesystem`'s entry (`UpdatePlatformAntPerformableImpl` sets `localizetypes` from
  `update.localizeTypes.enabled`; `Initialization` calls `localizeTypes`) through the JDBC way that
  is the default (`types.localization.jdbc.mode.enabled=true` in the platform's
  project.properties): `JdbcBasedTypeSystemLocalization`, the six row queries,
  `PropertiesBasedLocalizationInfo`, `LocalizableAttributeRow`, and SAP's own
  `JdbcBasedTypeSystemLocalizationIntegrationTest` (`shouldAllowToOverrideAttributeNameInSubtype`).
  Files: for each language of the database and each loaded extension in load order
  (`Utilities.getExtensionNames`), the files of `<extension dir>/resources/localization` (a
  directory stream, not below it) named `String.format("%s-locales_%s.properties", extension name,
  language isocode)` compared with `equalsIgnoreCase`, loaded into one `Properties` per language,
  a later file's key replacing an earlier one's; the language part is whatever isocodes the
  database has (`en`, `zh_TW`, `es_CO` and so on; the files can't tell which). Encoding:
  `resource.bundle.encoding`, default and in the platform's project.properties UTF-8. Case: every
  key is put in lower case (`Locale.ROOT`, `LocaleHelper.getPersistenceLocale`) after loading,
  and the codes it's matched with come lower case from the database (`InternalCodeLowerCase`,
  `QualifierLowerCaseInternal`, `codeLowerCase`); `Localization.getLocalizedString` lowercases
  too. So case doesn't matter, and two keys that differ only in case are the same key (which of
  two in different files wins after lowercasing isn't certain; in one file the later one).
  Keys: `type.<code>.name`/`.description` for composed (enums and relations too), atomic,
  collection and map types; `type.<type>.<qualifier>.name`/`.description` for every attribute
  descriptor, inherited ones on each subtype too, looked up along the inheritance path from the
  type itself up (JDBC way; the Jalo way takes only the owner's key), so a supertype's key names
  a subtype's attribute; `type.<enum>.<value>.name` for enum values, no description; a blank
  value counts as none. No other forms. Found by the counts, not by the chunk: the platform makes
  `<relation><qualifier>LocMap` map types for localized relations (ybootstrap's
  `YTypeSystem.createRelationEndAttribute`), which the type index doesn't have, so they aren't
  reported. SAP's help pages weren't found by a search; the rules come from the classes only.
  Counted (the chunk's 273 / 3,618 keys in 11 / 38 files were partly wrong): own extensions 35 /
  85 files, 293 / 3,666 keys, 273 / 3,519 of the four forms (the rest are messages and other
  shapes such as `type.Product.x.code.name`, left alone); with SAP's files 1,561 / 2,101 files
  and 205,688 / 233,634 keys. Own declarations with a name in some language: item types 19 / 35
  and 251 / 568, enums 0 / 10 and 4 / 64, relations 0 / 14 and 0 / 165, attributes 89 / 260 and
  1,380 / 1,621, relation ends 14 / 27 and 185 / 258. Neither project names most of its own types,
  and the Gradle project not most of its attributes, so `missing-name` is off by default (it
  would report 210 / 691); relations are left out of it. Findings in the own files: the Gradle
  project 13 (10 `unknown-attribute`, 3 `unknown-type`), the ant project 162 (140
  `unknown-attribute`, 20 `unknown-type`, 2 `duplicate-key`), every sort and a sample of each
  looked at against every items.xml on disk, loaded or not: all real, keys of attributes and
  types removed or renamed, typos (`signeddontract`), a type's name used as a qualifier, 42 keys
  of `ConsignmentProcess` attributes copied from the template extension that isn't loaded, and
  two keys repeated in another case; the ant project's one file not read is empty, so not
  reported. Run once over SAP's files to learn from them: 12,401 / 13,845 problems, nearly all
  stale keys of types and attributes SAP removed (hmc wizards and the like), enum value
  descriptions (1,657 / 2,169; true, the platform never reads them) and duplicates (most of them
  `type.localized:java.lang.String.name`, where the `:` ends the key in Java's properties format).
  Two sorts were false and are fixed: a key on a supertype naming a subtype's attribute (the
  JDBC lookup), and non-navigable relation ends and the `LocMap` types, now not reported. Not
  reported either, as files don't show them: variant types' attributes and dynamic enums'
  values. Timing (three runs each, before / after in the same sitting): startup unchanged (the
  ant project 567–572 / 569–603 ms warm; the Gradle project 288–303 / 287–295 ms; cold runs vary
  with the order they ran in), as the files are read only in the background after loading:
  517–522 ms and 455–470 ms, the longest stretch without giving way 66–72 ms and 45–62 ms, 64 MB
  and 55 MB of heap (114 MB and 100 MB before the entries were made smaller); publishing the
  problems 103–104 / 111–112 ms and 29.6–30.2 / 30.5–30.6 ms (the checks 7 ms and 0.6 ms; a
  first version took 72 ms until attribute and relation lookups were kept per type index).
  Smoke: `core/smoke/localization.smoke.ts` (counts, what keys name, every problem in own
  files, SAP's by sort with `ALL=1`, names of own declarations), and a line in the server's
  performance smoke. **Not done: confirming the rules on a started server, and trying the
  features by hand in the Extension Development Host**; tests over the protocol and an extension
  test cover them. Left out: a check for files not in UTF-8 (the ant project has one own file, a payment addon's,
  that isn't valid UTF-8, whose accents the platform shows wrong), keys of a form the platform
  doesn't read (`type.X.y` without `.name`, five-part keys), rename.

**19.6 Without VS Code: the checks on a command line, the indexes as MCP tools** (5–7 days). Needs: 18.4.
- Why: `core` has no VS Code imports and the smoke scripts already run every check on a whole
  project, so the same answers can be had in a pipeline and by an agent. The IntelliJ plugin
  got MCP tools in 2026, but they need the IDE running.
- Part 1, command line (2–3 days): `hybris-check [folder]`, a second bundle beside the server's.
  It loads the project as the server does and runs what `hybris.checks.scope: customExtensions`
  runs, with the check settings of the project's `.vscode/settings.json`, so the editor and the
  pipeline agree. Output as text (`file:line`, as compilers print it), JSON or SARIF; `--changed
  <base>` keeps the problems of changed files only; the exit code says whether errors were
  found.
- Part 2, MCP server (3–4 days): over stdio, a third bundle, read-only tools: the loaded
  extensions and why; a type as the extensions merge it; a DTO; the Spring bean a name means in
  a context, with its alias chain; references of a type, attribute or bean; the problems of an
  ImpEx text or a query; the project's problems. It sends nothing anywhere: the privacy note in
  the README stays true. Setting it up for Claude Code goes into the user guide. Check first
  whether VS Code's own registration of MCP servers (from 1.101, the version we need anyway)
  can offer it without setup.
- Done when the command line reports what the Problems view shows on both reference projects,
  in a few seconds, and an agent answers "which bean wins for this alias in the storefront's
  context" and checks an ImpEx snippet through the tools.
- Outcome, part 1: the command line, in `server/src/cli/` (it needs the server's `ProjectState`
  and the features' checks, not the connection, so it isn't a package of its own):
  `projectRun.ts` (`findProjectLayouts`: the folder, `hybris/`, `core-customize/hybris/` as the
  client finds them, else every `hybris` folder with a marker up to four levels down, as the
  client's search of the whole workspace; `loadProjects`: a `Workspace` without a connection,
  each project loaded, then what the server does in the background and the checks wait for: the
  jars and class folders without a cache entry, every jar's listing (the Spring index again with
  the jars' XML, the classes the property check needs), the widget definitions, where properties
  are read, the localization files; not the ImpEx index of usages, which no check reads;
  `collectProblems`: the problems by the kind of check that found them; `ownJavaFiles`),
  `options.ts` (the arguments by hand, the usage text), `settingsFile.ts` (a small parser of JSON
  with comments and trailing commas that names the line of an error, dotted keys and objects
  nested alike, `.vscode/settings.json` over a `.code-workspace` file's `settings`),
  `reports.ts` (text, JSON, SARIF), `hybrisCheck.ts` (`runCheck(args, version, io)`, which tests
  drive in-process) and `main.ts`, the entry with its `#!` line. To share the server's code
  instead of copying it: `projectProblemsByKind` in `projectProblems.ts` (what
  `projectProblemsByFile` merges, each kind's problems as its settings want them) and
  `savedFileProblems` in `projectChecks.ts` (a closed file's problems, which `checkFile` of
  `createServer.ts` now calls); `resolveBase` and the review's `refresh` take the name of where the
  branch came from, for the reasons (`--changed`, or the setting). The bundle,
  `dist/hybris-check.js`, is built by `scripts/build.mjs` beside the server's and ships inside the
  `.vsix` only (a pipeline takes it out with `unzip -p … extension/dist/hybris-check.js`); made
  executable where the mode is kept. No new dependency; the bundle takes nothing of VS Code nor
  the node connection of `vscode-languageserver` (a test checks esbuild's inputs). Decisions:
  - Settings: `hybris.checks.*` (each check and `scope`), `hybris.tests.environment`'s
    `HYBRIS_OPT_CONFIG_DIR` (`${workspaceFolder}` as the folder) and `hybris.review.baseBranch`,
    from `<folder>/.vscode/settings.json`, over the `settings` of `--workspace <file>`.
    `HYBRIS_OPT_CONFIG_DIR` of the process wins over the setting, as for the platform, so a
    pipeline picks its environment's folder. `--scope` and `--check <kind.code>=<severity>` (also
    by the setting's name) override the settings; the scope's default is the setting, else
    `customExtensions`.
  - What is reported: what the server publishes under the scope, every kind of file, and the
    queries of the own Java files (their source folders, not `gensrc`), which the editor checks
    only while a file is open: they cost 1.3–1.4 s on the ant project (5,506 files, 26 problems)
    and 0.3–0.4 s on the Gradle project (1,275 files, 23), so they're on, with `--no-java`. The
    review against the base branch only with `--changed`, the one time git runs. Hints are left
    out unless `--min-severity hint`, as the Problems view leaves them out; the exit code counts
    reported problems only.
  - `--changed [<branch>]`: a branch name, tried as it is and on origin, as the setting is; the
    next argument is the branch unless it starts with `-`; without one, the setting, else
    `resolveBase`'s default. The review's `refresh` reads the base and the changed files once (the
    merge base against the working tree, untracked files too), and both the filter and the
    `typeSystemChanges` problems come from it; paths compared as real paths. No trust question:
    the user runs it on their own repository; the same safe options and argument list as the
    editor. With no base, exit 2.
  - Output: text `path:line:column: severity: message [kind.code]`, relative to the folder, sorted,
    and a summary line; JSON `version` 1 with the tool, the projects (relative), scope, `java`,
    `changed`, counts and problems (1-based lines and columns, UTF-16 columns as the editor's);
    SARIF 2.1.0, one run, a rule for every check of the table (`kind/code`, description, default
    level, `enabled: false` for those off by default) and for the parsers' `syntax` codes,
    results with relative `artifactLocation` (`uriBaseId` SRCROOT) and 1-based regions; no
    absolute path in either. `--output` writes a file; the report on stdout, the run on stderr.
    Exit codes 0, 1 (a problem at `--fail-on`, default `error`; `none` never), 2 (usage, no
    installation, a settings file it can't read, a load that fails).
  - Caches: none by default (each run parses everything), `--cache-dir <folder>` uses the
    server's caches there. Neither the cache nor `--output` may be inside an installation.
  Compared with the server: `cli/sameAsServer.test.ts` starts the server over the protocol on a
  copy of the fixture with a settings file (and an added Java file with three query problems),
  with the same settings in its initialization options, collects every problem it publishes, and
  compares them with the command line's JSON (files, ranges, severities, codes, messages): equal;
  then opens every own Java file at once and compares what that publishes with the command line's
  Java problems: equal. `server/smoke/hybrisCheck.smoke.ts` does the same on a real project, the
  Java files in batches of 200: on the Gradle project 83 problems without the Java queries and 23
  in 1,275 Java files, on the ant project (with its optional config folder) 4,676 and 26 in
  5,506 files, with no difference either way. The first run showed 12 differences on the ant
  project; they were the properties check's problems on Java files, which the smoke had counted as
  Java query problems; the smoke now splits by kind. What it reports at information and above:
  the Gradle project 43 (14 errors, 25 warnings, 4 infos in 17 files: 13 localization, 2
  properties `duplicate-key`, 2 Spring `missing-dependency`, 4 items.xml information, 3 ImpEx,
  19 queries, most of them in Java tests); the ant project 1,160 (132 errors, 994 warnings, 34
  infos in 357 files: ImpEx 615 `unknown-macro`, 183 `too-many-values`, 101 `unknown-attribute`;
  localization 162; 12 properties `unknown-key`; 4 Backoffice `unknown-widget`; Spring 3
  `unknown-class`, 1 `unknown-bean`, 4 `missing-dependency`, 1 `unknown-field`; items.xml 2
  `created-twice` and more). The counts the earlier Outcomes give are there: localization 13 /
  162, `duplicate-key` 2 / 0 and `unknown-key` 0 / 12 (19.1), `missing-dependency` 2 / 4 (19.9),
  4 widget warnings on the ant project (19.11). With `--changed` (git read-only): the Gradle
  project 177 changed files against `origin/main`, 2 problems; the ant project 25 against its
  develop branch, 136 problems in 16 files, no `typeSystemChanges` problem.
  Timings, the whole process (`time node dist/hybris-check.js`, production bundle, three runs
  each): the Gradle project 3.40–3.52 s cold, 2.85–2.91 s with a cache, 3.13–3.15 s with
  `--no-java`, 3.63–3.73 s with `--changed`; the ant project 9.45–9.54 s cold, 8.30–8.33 s with a
  cache, 8.14 s with `--no-java`, 9.79–9.83 s with `--changed`. Where the ant project's time goes
  (one profile): loading 1 s, the jars and the rest 4.2 s, the checks 4.1 s (ImpEx 2.1 s, Java
  1.0 s); the server settles in about the same time (9.4–9.6 s in the smoke). The caches are 11 and
  16 MB. The bundle is 986,119 bytes (production; 1,327,036 for development), the `.vsix`
  3,594,130 bytes before and 3,838,706 after (3.43 MB to 3.66 MB). Tests: `cli/hybrisCheck.test.ts`
  (24: arguments, the settings reader with comments, trailing commas, strings that look like
  comments and a broken file, the three formats with a structural SARIF check, the exit codes,
  `--output`, `--cache-dir`, the settings over the scope and `--check` over the settings, a project
  below the folder, `fixtures/custom-only`, `HYBRIS_OPT_CONFIG_DIR`, and `--changed` in a
  temporary git repository made from the fixture: a committed items.xml change, an uncommitted
  and an untracked ImpEx file), `cli/sameAsServer.test.ts` (2), `cli/bundle.test.ts` (3: the
  bundle built by esbuild as the build does, run as a process on the fixture). Not done: the SARIF
  file wasn't uploaded to GitHub code scanning (no repository there), and no schema validation of
  it (structure checked by the test only). "A few seconds" holds for the Gradle project; the ant
  project takes about 9.5 s, most of it the same work the server does after it starts.
- Outcome, part 2: the MCP server, in `server/src/mcp/`, the fourth bundle (`dist/hybris-mcp.js`,
  1,018,874 bytes production; the `.vsix` 3,838,706 bytes before, 4,093,959 after). No new
  dependency, no SDK. The protocol, read on modelcontextprotocol.io (versioning, the base protocol
  and `_meta`, the stdio transport, `server/discover`, tools, the schema and the changelog of
  2026-07-28; the lifecycle of 2025-11-25): the current revision 2026-07-28 has no handshake (every
  request names its version and the client's capabilities in `_meta`; `server/discover`;
  `resultType`, `ttlMs` and `cacheScope` in results; no `ping`), and a server may serve the
  `initialize` revisions too. `protocol.ts` does both ("dual-era"): a request with the modern
  `_meta` is served as 2026-07-28 says (an unknown version gets -32022 with the versions it takes,
  missing capabilities -32602, `ping` -32601), `initialize` agrees on 2025-11-25, 2025-06-18,
  2025-03-26 or 2024-11-05 (the client's if it's one of them, else 2025-11-25) and later requests
  without `_meta` are served in it, including those before `notifications/initialized`; before
  either, a request is refused with -32602 that says what to send (`ping` is answered). Titles,
  output schemas and structured content from 2025-06-18, annotations (`readOnlyHint`,
  `openWorldHint: false`) from 2025-03-26. JSON-RPC errors for what isn't JSON (-32700), isn't a
  request or is a batch (-32600), an unknown method (-32601) or tool and bad `params` (-32602);
  arguments are checked against each tool's input schema by `schema.ts` (types, required, no
  others, enums, lengths, bounds) and a bad call is an error result that lists what is wrong.
  `notifications/cancelled` drops the answer (the work isn't stopped; a call takes milliseconds
  once the project is read); with a `progressToken`, a call that has to wait for the reading sends
  `notifications/progress`. One message per line on stdout, nothing else (the console goes to
  stderr, a worker's stdout too); lines up to 16 MB; exit when stdin closes. Not implemented:
  resources, prompts, logging, completion, `subscriptions/listen` and `listChanged` (the tool list
  never changes), tasks, pagination (one page). Decisions:
  - Tools (`tools.ts`, `answers.ts`, each a reading of the indexes the hovers read): `extensions`
    (the list, by default the own extensions; one extension with the chain from
    `localextensions.xml`, requires, required by, web module and its context), `item_type` (as the
    hover, plus deployment with the type it comes from, the Model class, own and inherited
    attributes with the modifiers that aren't items.xsd's defaults, relations, indexes,
    interceptors, subtypes; `attribute` for one in full, `detail` for relation ends, index keys and
    each interceptor), `dto`, `spring_contexts`, `spring_bean` (the alias chain, the bean with its
    class, what it replaces, `certain` from 19.2's `uncertain`, a converter's populators, and the
    other contexts where the name means another bean), `references` (type, attribute, bean, DTO,
    property: what Find References lists, counted by kind and grouped by file), `check_impex` and
    `check_query` (the editor's checks of a text, with the titles of the editor's quick fixes),
    `project_problems` (`collectProblems` of part 1, errors first, by path prefix, kind, code and
    severity, with totals; worked out once per state of the files). Added: `property` (19.1's
    index; values of keys that look like secrets left out) and `reload`. Left out: a business
    process's nodes (the flow preview has them; not asked for often enough). Answers are JSON;
    paths relative to the project folder with the line; lists of attributes and properties give
    the line in their extension's file, named once (`itemsFiles`, `beansFiles`); `notes` says
    what was left out or may be off. Product on the two reference projects: 8 and 10 KB with the
    default limits (39 KB before the answers were made smaller).
  - Which project: `hybris-mcp [folder]`, found and with the settings read as `hybris-check` does;
    several installations: the first, `notes` names the others, a `project` argument picks one.
  - Loading: the main thread speaks the protocol and answers `initialize` and `tools/list` at once;
    a worker thread of the same file reads the project from the start, in the stages the tools
    wait for (the files; the jars and the Spring index with their XML; where properties are read;
    the localization files; the ImpEx usages). A worker that dies is started again and the calls
    waiting get an error result.
  - Freshness: `fs.watch` recursive on each installation (FSEvents on macOS: set up in under 1 ms
    on both projects, events about 13 ms after a write), the files the editor's watchers take;
    before each call the changes go through `ProjectState.takeChanges` as the server's do (macOS
    reports every change as a rename: what the indexes know decides between created and changed).
    Checking when nothing changed costs under 0.1 ms; taking in one changed file costs 4–9 ms for
    an items.xml and 42–109 ms for a Spring file on the two projects, and after an items.xml change
    the next ImpEx references read the ImpEx files again (up to 0.8 s on the ant project). Worst
    case: a change written within a few tens of milliseconds before a call is missed by that call.
    On Linux only `bin/custom` and `config` are watched (a recursive watch there is a watch per
    folder); `reload` for the rest, and every answer says so when the watcher fails. Walking and
    checking the times of the own files before each call was measured first: 0.27 s on the ant
    project, too much per call.
  - Boundaries: nothing written into the project (a cache only with `--cache-dir`, refused inside
    an installation), no other program, no socket; `pathPrefix` refused outside the folder; no file
    contents in answers; text from the project only as data.
  - VS Code: `vscode.lm.registerMcpServerDefinitionProvider` and the `mcpServerDefinitionProviders`
    contribution are in the 1.101 typings. `mcpProvider.ts` gives one `McpStdioServerDefinition`
    per workspace folder with an installation: `process.execPath` (the extension host's Electron)
    with `ELECTRON_RUN_AS_NODE=1`, the folder, the `.code-workspace` file and a cache in the
    workspace storage. Behind `hybris.mcp.enabled`, off by default: VS Code may start it when chat
    opens, and it reads the whole project once more (440 MB and 1.2 GB resident on the two projects).
    Not in an untrusted workspace (it reads `hybris.tests.environment` from the settings file).
    The extension test shows the provider registered, VS Code asking it by itself, no definition
    without the setting, and the definition started as VS Code would, answering over stdio. Not
    shown: VS Code starting it from its own list (`workbench.mcp.startServer` started nothing in the
    test instance, which has no chat set up, and `vscode.lm.tools` listed no MCP tools).
  Done-when, through the tools. On the fixture (`bundle.test.ts`): `spring_contexts` lists `global`,
  `core`, `web:shopocc`; `spring_bean` `warrantyFacade` in `shopocc` goes through the web
  context's alias to its own bean and names the core context's other one; `commercePriceService`
  ends at shopcore's bean, replacing commerceservices' alias, certain; `productReviewPopulator`
  is not certain; `check_impex` gives the unknown attribute at line 1, column 41, with "Change to"
  quick fixes, and nothing for the correct text. On both reference projects the same two questions
  were asked of the storefront's web context (an alias with three definitions there, through the
  core context) and checked against the files: right, and on both the winner is decided by load
  order only, which the answer says. On the ant project "storefront" matches two web contexts; the
  answer says so and lists them. The ImpEx snippet with an unknown attribute gives one error with
  the right "Change to" fix on both, the correct one none. `project_problems` gives the totals part 1's
  command line reports (43 / 1,160 at information and above). Timings (`smoke/mcp.smoke.ts`,
  production bundle, three runs): the first answer after the process starts 0.78–0.81 s / 1.20–1.22 s
  for `extensions`, 2.07–2.15 s / 3.88–3.94 s for one that needs the jars; the first
  `project_problems` 1.30–1.40 s / 5.49–5.53 s; afterwards every tool answers in 0–6 ms (a property
  no file sets 21 ms on the ant project, for the close names). Tests: `mcp/protocol.test.ts` (18:
  both eras in-process, the errors, every tool's argument errors, progress, cancellation),
  `mcp/bundle.test.ts` (18: the bundle as a process with the test client `mcp/testClient.ts`:
  each era, an older and an unknown version, before `initialize`, bad JSON, a message split across
  writes, each tool's answers and errors validated against its output schema, two installations
  in one folder, a folder without an installation, a cache inside one, stdout only protocol, nothing written into the fixture, exit
  on stdin closing; a copy of the fixture with an items.xml, a Spring file, a new ImpEx file and an
  `extensioninfo.xml` changed between calls), `client/src/mcpServer.test.ts` (3) and the extension
  test `mcpServer.test.ts` (2). Tried afterwards with a real client: Claude Code 2.1.319, run
  headless on the fixture with this server alone, listed the contexts, resolved `warrantyFacade`
  in the OCC web context and found an ImpEx snippet's unknown attribute at its line and column,
  both as the fixture's files say. Not done: VS Code's agent mode hasn't talked to it, and no real
  client was tried on a real project; Linux and Windows not tried.

**19.7 OCC field-level mappings** (2–3 days). Needs: 2.3, 15.1.
- Why: `FieldSetLevelMapping` beans name a DTO's fields in strings, per level; a field with a
  typo is found at the request, if at all. 52 / 550 uses.
- Read these beans: `dtoClass` and the `levelMapping` entries (BASIC, DEFAULT, FULL), whose
  values are field lists with nesting (`entries(product(code),quantity)`) and level names.
- A field goes to its property in beans.xml (through `extends`; a nested field to the property
  type's DTO, also the element type of a list), completes and has a hover. Find References on a
  beans.xml property lists the mappings that name it. A DTO only SAP's jars have is read from
  its class file, as the property check of 15.4 reads setters.
- Check (in `springXml`): a field the DTO doesn't have. Confirm first, on a started server, what
  OCC does with one; the message says that.
- Done when both reference projects report only real ones, each looked at.
- Outcome: `core/spring/fieldMappings.ts` (`parseFieldList`, the value split as the platform
  splits it, tolerant of what is being typed; `fieldTypeShape`, what a field's parentheses are
  read against; `dtoFields`, a DTO's fields from beans.xml through `extends`, else from its class
  file, up to `Object`; `FieldMappingIndex`: every FieldSetLevelMapping bean the contexts make
  (`liveBeans`, `classOf`), its `dtoClass` and levels (a parent's where the bean has none, or
  merges), each element resolved against the class at its depth as `field`, `level`, `unknown`
  or `not-checked`, the levels each class has, where each is defined, and the mappings that name
  each property), the Spring parse keeping `dtoClass`, `levelMapping`, `parentClass` and
  `subclassesSet` (and a `<value>`'s place without the whitespace around it, with `decoded` where
  entities make the text differ, so offsets in a value are offsets in the file; cache format 15),
  the class file reader keeping each class's declared fields with their generic types
  (`classMembers().fields`, `javaType`), a check `springXml` `unknown-field` (a warning, with the
  DTO's closest fields as quick fixes), and in the server `features/fieldMappings.ts` (Go to
  Definition of a field to its property in beans.xml, or to the class of a class file's field;
  of a level or a level's key to the mappings that define that level of its class; hovers of
  fields and levels; Find References on a field; completion of the fields and levels of the DTO
  at the cursor's depth; all on the document as edited), Find References on a beans.xml property
  listing the mappings, `ProjectState.fieldMappings()` (made again when the Spring index, beans.xml
  or the jars change) and `ClassMembersIndex.declaredFieldsOf` (from the class file, also for a
  class with a source). What OCC does, read in webservicescommons' class files (javap on the
  Gradle project's `webservicescommonsserver.jar`; its test sources `DefaultFieldSetBuilderTest`
  and `DefaultFieldSetLevelHelperTest` are on disk too): `DefaultFieldSetLevelHelper` gets every
  FieldSetLevelMapping bean of its context and the ones above it
  (`BeanFactoryUtils.beansOfTypeIncludingAncestors`, when the context sets it) and keeps a map by
  `dtoClass` (the class itself: a subclass or superclass has its own levels); a second mapping of
  the same class appends its value to the first's per level (`existing + "," + value`), so
  mappings add up and none replaces another. `isLevelName` is BASIC, DEFAULT and FULL, or any key
  of the class's map: any key is a level. `DefaultFieldSetBuilder` trims the value, refuses one
  ending in `,` or `(`, splits elements at `,` with the name ending at `(` or `,` and trimmed
  (whitespace is every character up to a space, so line breaks too), takes a name that is a level
  of the class at that depth as that level (BASIC and DEFAULT a mapping doesn't define are the
  class's own non-static, non-final fields, FULL all of them up the superclasses), and otherwise
  looks the name up with `getDeclaredField` in the class and its superclasses, by the field's
  name (not a getter); with a subclass registry (cmswebservices, assistedservicewebservices,
  personalization and a few more set one; commercewebservices doesn't) it then looks in the
  subclasses SubclassMapping beans register; else it throws `ConversionException("Incorrect
  field:'<name>'")`. Parentheses are read against the field's type: a Collection's element type,
  an array's component type, a type variable by the request's DTO (`buildTypeVariableMap`), a
  Map's as `((key fields)(value fields))`; a simple type (primitives, the boxed types, String,
  Date, Time, Object, Number and its subclasses, enums, HybrisEnumValue) refuses non-empty
  parentheses; a field of another class without parentheses takes that class's BASIC. No
  wildcards. What happens with an unknown field, read twice: from the builder (above; SAP's own
  `testIncorrectFieldName` expects that message), and from the controller side:
  commercewebservices' controllers call `DataMapper.map(source, XWsDTO.class, fields)`, whose
  `DefaultDataMapper.createMappingContext` calls `createFieldSet` on every call with nothing
  caught (no exception table) and nothing cached; `BaseController`'s exception handlers (its
  sources are on disk) don't take `ConversionException`; the web context's
  `RestExceptionResolver` reads `webservicescommons.resthandlerexceptionresolver.ConversionException.status=400`,
  `messageFormatterType=FORWARD` and `logstack=true` from webservicescommons' project.properties
  (an extension can set its own). The level helper reads the values once, when it's made, and
  checks nothing then. So a mapping with an unknown field starts fine, and every request whose
  `fields` reach that level of that DTO (also through another DTO's `product(DEFAULT)`) fails
  with 400 and the message; the check's message says so, with "with OCC's default error
  settings". **Not done: confirming this on a started server**, which wasn't available; the two
  readings agree. Counted (the Why's 52 / 550 were lines of a regular expression): own mapping
  beans 19 / 277 (the Gradle project's all in commercewebservices' web context, from OCC
  extensions' `resources/occ/v2/*/web/spring` files; the ant project's in its two own web
  extensions' web contexts, 117 and 160), 56 / 831 levels, 395 / 4,588 names in them (324 / 3,576
  fields, 71 / 1,011 levels); with SAP's 205 / 322 beans, 610 / 963 levels, 3,365 / 5,092 names.
  Every own DTO is in beans.xml (19 / 171); of SAP's on the ant project one is only in a jar
  (`SearchPageWsDTO`, with a source too, read from its class file); no own field was left
  untold, of SAP's 8 / 1 (below a map). No mapping uses a `ref`, entities or CDATA. Findings in
  the own files: the Gradle project none, the ant project 1, real: a mapping names `datePlaced`
  where the DTO's property is `placed`. Run over SAP's mappings to learn from them: 13 on the
  Gradle project (b2bocc: `sorts` and `pagination` in three levels of two list DTOs, `orgUnit` of
  `BudgetShallowWsDTO`), 10 on the ant project (cmswebservices' `SyncJobData`: `cronJobStatus`
  and `syncJobResult` in three levels; personalizationwebservices' `segmetns`;
  previewwebservices' `userGroup` for `userGroups`, twice; the deprecated cmsoccaddon's
  `description` of cmsfacades' `AbstractPageData`), each checked with javap against the DTO the
  build generated (`bootstrap/modelclasses`): all real, latent until a request asks for that
  level. No false positive turned up, so no rule had to change; the first runs left
  `SearchPageWsDTO` untold until the class file was read for a class with a source.
  Timing (three runs each, before / after in the same sitting, the performance smoke): startup
  unchanged (the ant project 1,094–1,129 / 1,094–1,111 ms cold, 567–597 / 563–600 ms warm; the
  Gradle project 619–855 / 622–634 ms cold, the 855 a first run, 283–294 / 287–294 ms warm), as
  the index is made only when problems are published or a feature asks; the Spring cache grows by
  0.1 MB on both. The index takes 8.6–8.9 ms on the ant project (322 mappings, 963 levels) and
  6.1–6.3 ms on the Gradle project (205, 610) with the class files read; the Spring checks with it
  77–80 / 77–80 ms and 23 / 23 ms (the index kept between them); an edit of an own Spring file
  with every check after it, where the index is made again, 216–217 / 227–236 ms and 66–69 /
  73–74 ms.
  Smoke: `server/smoke/fieldMappings.smoke.ts` (counts, where DTOs come from, what wasn't told
  and why, every own problem, SAP's with `ALL=1`), and a line in the performance smoke. Beyond
  the chunk: a level's hover and Go to Definition, Find References on a field in a mapping, the
  subclass registry, a value over several lines. Left out: a field with parentheses whose type
  takes none (`code(x)`, which fails too), empty elements and a value ending in `,` (which fail
  too), the fields inside a Map's parentheses, levels of a `<util:map>` a `levelMapping` names by
  `ref` (read for the level names, not navigated; none on either project), the hover or
  navigation of `dtoClass` itself, and an own DTO written by hand in a source folder (its fields
  aren't read, so its mappings aren't checked; none on either project). **Not tried by hand in
  the Extension Development Host**; tests over the protocol and an extension test cover the
  features.

**19.8 Tests: JUnit 5 and debugging through ant, tests of what changed** (2–4 days). Needs: 3.A2.
- JUnit 5 through ant first (0.5 days): 25 test files of the Gradle project use
  `org.junit.jupiter`, and the runs of 6.8 left them out. Run one through `ant unittests`: if
  ant doesn't run it or the report lacks it, the Test Explorer says so instead of showing a run
  with no result.
- A debug profile for ant runs (1–1.5 days): today there is only a run profile, so integration
  tests, which only ant runs, can't be debugged. Start the test JVM waiting for a debugger and
  attach Debugger for Java when the port opens. A spike first, to find the property the
  platform's test targets take JVM options from; dropped if the JVM can't be reached.
- Tests of what changed (0.5–1 day): **Run Tests of Changed Classes** runs the test classes of
  the files changed against the base (read as in 19.3; until that's there, against `HEAD`): a
  changed test itself, and `FooTest`, `FooUnitTest` or `FooIntegrationTest` for a changed `Foo`.
- Class and test (0.5 days): a command that goes from a class to its test and back, by the same
  names, within the extension.
- Done when a breakpoint in an integration test of the ant project is hit, and the changed-tests
  run picks the right classes on a branch of each reference project.
- Outcome: in `core/testRunning`, `testNames.ts` (`testNamesOf`, `classNamesOfTest`,
  `pickChangedTests`: a changed test itself; for a changed `Foo` its `FooTest`, `FooUnitTest` and
  `FooIntegrationTest` in the same extension, those in `Foo`'s package when there are any there;
  a deleted class still picks its tests, a deleted test isn't run), `withDebugAgent` and
  `listeningPort` in `debugPort.ts`, `resultsOfMethod` in `junitReport.ts`, and in discovery a
  `junit5` flag and `@ParameterizedTest` / `@RepeatedTest` methods. In the server,
  `testsOfChanges.ts` with the requests `hybris/changedTests` (git read when asked, with
  `changedFiles.ts` as 19.3 reads it, only in a trusted workspace; the client passes
  `hybris.review.baseBranch`, so the review's setting is reused) and `hybris/testOrClass`; the
  path mapping of 19.3 moved to `changedFiles.ts` (`projectPaths`); the test list carries
  `standalone.javaoptions` as the properties expand it. In the client, a debug profile per test
  kind next to each run profile, **Run Tests of Changed Classes** and **Go to Test or Class**
  (`tests/testCommands.ts`).
  What the platform does, read in the 2211 platform's `resources/ant/testing.xml` (the same in
  both projects) and in `yant.jar` with javap: `annotationtests` finds classes by SAP's class
  annotations only (`TestClassesUtil` and `YTests` map `unittests` to `@UnitTest` and so on), and
  with `tests.runner.legacy=false`, the default in the platform's `project.properties`, the
  `yunit` macro runs them through `yunitlauncher` (`JUnitLauncherTask`, one forked JVM, the
  Jupiter and Vintage engines of `ext/core/lib`); with `true` it's `yunitint`, which the
  property's comment says runs JUnit 4 and Spock only. So JUnit 5 classes with `@UnitTest` run,
  and what 6.8 left out was its own command-line runs. Found in the first run: the launcher's
  report names a JUnit 5 method `name()` (`name(String)[1]` for a parameterized one), which the
  Test Explorer didn't match, so every method of a JUnit 5 class showed no result; now matched,
  a parameterized method's runs counted as one (the worst), and a method the report lacks is an
  error with a message. A JUnit 5 class with no results says that `tests.runner.legacy=true`
  leaves it out. The test JVM's options: the macro's `jvmargs` default is
  `${standalone.javaoptions} ${standalone.jdkmodulesexports} -Ddeployed.server.type=… -javaagent:…`,
  and nothing else of the test targets reads `standalone.javaoptions` (`yrun`, which also does,
  runs only in `yunitinit` and the like). A `-D` on ant's command line wins over the platform's
  properties, so the debug run passes `-Dstandalone.javaoptions=<the winning value, expanded>
  -agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:<free port>`, and the
  agent's line `Listening for transport dt_socket at address: <port>` comes through ant's output
  (`[yunitlauncher] …`), which is when Debugger for Java attaches. A debug agent already in the
  value is taken out; if Debugger for Java doesn't attach, ant is stopped, since the JVM would
  wait for ever.
  Run in a copy of the Gradle project (2211-jdk21, HSQLDB, ant from the platform), each class read
  first: by hand, a pure JUnit 5 unit test through `ant unittests`: 6 of 6 passed in 29 s, in the
  report as `name()`; the same with the JDWP agent: the port opened 7 s after ant started, `jdb`
  attached and continued, 6 of 6 passed; `ant yunitinit` (94 s), then an integration test that only
  imports ImpEx and runs a Groovy script on the junit tenant: 2 of 2 in 33 s. Through the
  extension: the profile `smoke-debug` (`client/test/debugTests.test.ts`, only with its variables)
  sets a breakpoint in that integration test, starts the debug profile, waits for the session's
  `stopped` event, checks the frame (the reason `breakpoint`, the line, the class), continues and
  checks the class passed in the Test Explorer: passed in three runs of three; the debugger
  attached 9 / 9 / 9 s after the start, stopped at the breakpoint after 37–38 s, 43–44 s in all.
  Without Set Up Java Navigation the frame has no source (Red Hat Java has the file in no
  project), but the breakpoint is set and hit by class and line. `smoke-ant` on the copy: the JUnit
  5 class through the Test Explorer, 6 of 6 methods passed (35 s); and, in a git repository made in
  the copy for it, Run Tests of Changed Classes with one changed class picked its JUnit 5 test,
  which passed (git 49 ms). Tests in a Backoffice extension's `backoffice/testsrc` aren't found by
  ant (`ant unittests` on one says "No tests found!"), so they stay out of the Test Explorer and the
  picking.
  The picking on the reference projects, read-only (`server/smoke/changedTests.smoke.ts`, the
  server's code, git as `changedFiles.ts` runs it): the Gradle project, `develop` against
  `origin/main`: 177 changed files, 33 Java, 3 tests picked (two changed tests whose classes
  changed too, and a changed test); of the other 28, 15 are the extensions' constants classes, 4 are
  the `…Test` classes extgen writes, without SAP's annotations (ant doesn't run them either), 2 are
  a Backoffice class and its test in `backoffice/src` and `backoffice/testsrc` (see above), and 7
  (services, managers and controllers extgen writes, an action) have no test of their name and
  none that names them; right. The ant project, a feature branch with its owner's
  uncommitted changes, against its base branch: 25 changed files, 6 Java, 1 test picked
  (a new service and its new test); the other 5 have no test that names them; right. Timings
  (three runs): the lookup 111–178 ms on the Gradle project (git 88–151 ms) and 280–332 ms on the
  ant project (git 237–286 ms).
  Tests: unit tests of the names, the picking, the report names, the debug agent and JUnit 5
  discovery; over the protocol, a temporary repository from the shop fixture (a class changed and
  committed, a test changed and not, an untrusted workspace) and Go to Test or Class; extension
  tests on the fixture (a JUnit 5 class `shopfacades`' `DefaultWarrantyFacadeTest`, the fake ant
  writing the launcher's names and the agent's line): the JUnit 5 results, the message without
  them, the debug profile's arguments and attach (the attach replaced), the message without
  Debugger for Java, the command on a changed class (against `HEAD`), without a base, and the way
  from a class to its test and back. Left out: `@TestFactory` and `@TestTemplate` methods
  (the class still runs), tests in `backoffice/testsrc`, a debug run of several installations at
  once (each gets its own port and session, not tried). **The ant project itself wasn't tried**:
  no ant or debugger runs there; **not tried by hand in the Extension Development Host**.

**19.9 Small additions** (5–6.5 days). Needs: –.
Each piece stands alone; take them in any order, one commit each.
- Type hierarchy (1 day): VS Code's Type Hierarchy view (supertypes and subtypes) for an item
  type, from its name in items.xml, ImpEx, a query, Backoffice config or a Model class.
- Queries in Groovy scripts (1–1.5 days): the checks, navigation and completion of 6.4–6.5 in
  `.groovy` files, in single, double and triple-quoted strings; a `${…}` part is an unknown
  part. 0 / 81 queries (61 files).
- Rename of FlexibleSearch aliases (1 day): F2 on a table alias renames it throughout the
  query, in files and in a Java string that holds the whole query.
- A literal where a parameter belongs (0.5–1 day): a hint on a literal compared with an
  attribute (`{code} = 'abc'`) in Java queries, and on a value joined into the query: a
  `?parameter` keeps the query cacheable and safe. Count first; not in `.fxs` files, where
  queries are tried out.
- Spring references to extensions that aren't required (1.5–2 days): a `ref`, `parent`, alias
  or `class` that only an extension the file's own doesn't require (directly or through others)
  provides, a warning like `itemsXml.missingDependency`. Count on the 12 projects first, and
  skip it if what it finds isn't real (as 16.3 was skipped).
- Outcome, type hierarchy: in the server, `features/typeHierarchy.ts` (one item per type, however
  many items.xml files declare it: its code, as detail the extension that creates it and
  `extended in …` the ones that add to it, and the `code` value of the creating declaration, else
  of the first one, to go to; the direct supertype, and the direct subtypes by name), a member
  `typeAt` in the file kinds (items.xml: any value that names a type; ImpEx: a header's type and a
  type in a column; FlexibleSearch and Polyglot files: a type in braces; Backoffice config: a
  type; Java: a type in a query string, a Model class or generated enum by name, else the
  generated class the file is), and the requests `textDocument/prepareTypeHierarchy`,
  `typeHierarchy/supertypes` and `typeHierarchy/subtypes` (LSP 3.17; `vscode-languageserver` and
  `vscode-languageclient` 11.0.1 have them). An item carries the installation and the code, so
  expanding it needs no document. The subtypes come from the type index's subtype map, built
  once with the index. Item types, relations (below `Link`) and enums (below
  `EnumerationValue`) have a hierarchy, as they are composed types in the platform; collection,
  map and atomic types don't, and nor does a type no items.xml declares (an attribute's owner
  only) or a supertype that isn't declared (no platform). An unknown name, or a type only the
  edited document has (before the index takes the edit in, 300 ms later), gets none, without an
  error; an item whose type is gone since expands to nothing.
  Java: VS Code asks only one Type Hierarchy provider per document, the first by selector score,
  then the most recently registered (`TypeHierarchyModel.create` takes `[provider] =
  registry.ordered(model)`, read in the workbench of VS Code 1.148 under `.vscode-test`; the
  provider that prepared an item also expands it). Red Hat Java registers its own through its
  language client, so a provider of ours on `java` would take Java's Type Hierarchy away, or
  never be asked. The provider is registered dynamically for the XML languages, ImpEx and the
  two query languages only, and in Java **SAP Commerce: Show Item Type Hierarchy** (editor
  context menu) asks the server for the type (`hybris/itemTypeAt`) and opens the built-in
  References view's Type Hierarchy (`references-view.showSubtypes` with the location of the
  type's declaration in items.xml, where our provider is the only one); the Java editor stays.
  Without that built-in extension, it opens the declaration and runs **Peek Type Hierarchy**.
  Timings over the protocol (`server/smoke/typeHierarchy.smoke.ts`, an ImpEx document held in
  memory, five requests of each in a run; six runs for `GenericItem`, three for the others): the
  subtypes of `GenericItem` 1.7–2.7 ms on the Gradle project (349 direct subtypes) and 1.9–4.0 ms
  on the ant project (414); of `Link` 1.6–2.8 / 2.4–3.9 ms (400 / 562), of `EnumerationValue`
  1.0–1.2 / 1.3–1.6 ms (228 / 300), of `CronJob` 0.3–0.4 ms (42 / 43); prepare and supertypes
  0.1–0.9 ms. The first requests of a run are slower (up to 2.7 ms for a prepare and 6.7 ms for
  the subtypes of `Item`), the server's code not warmed up yet.
  Tests: over the protocol (`serverTypeHierarchy.test.ts`; the harness now keeps the server's
  dynamic registrations) from items.xml, ImpEx, a query file, Backoffice config and Java (Model
  class, query string, generated class), the registration without Java, the kinds without a
  hierarchy, an unknown and an unindexed type, a stale item; extension tests
  (`client/test/typeHierarchy.test.ts`) through `vscode.prepareTypeHierarchy`,
  `vscode.provideSupertypes` and `vscode.provideSubtypes`, no item of ours on a Java file, and the
  command on a Model class. Left out: types in Spring XML (an interceptor mapping's `typeCode`),
  process XML and localization files, which can be added through `typeAt`. **Not tried by hand
  in the Extension Development Host**; what the References view then shows wasn't looked at (only
  that the command runs and our provider answers at the location it's given); and not tried with
  Red Hat Java installed, so that its Type Hierarchy stays on Java files is from VS Code's code,
  not from a run.
- Outcome, queries in Groovy scripts: `core/src/flexibleSearch/groovyQueries.ts` scans Groovy text
  into the tokens the Java query finder reads (`findQueriesInTokens`, split out of
  `findJavaQueries`): each literal comes with its characters unescaped and the span each was
  written as, and a GString's `$name`, `$name.path` or `${…}` (braces, strings and closures
  inside skipped) is an operand of its own between the literal parts, joined by `+` tokens that
  take no text. So joining with `+`, constants, `.append` on a StringBuilder, unknown parts, the
  incomplete rule and the mapping back work as for Java, with no second copy of them. Strings:
  `'…'` and `'''…'''` don't interpolate; `"…"`, `"""…"""`, slashy `/…/` (where an operand is
  expected; after a name, a number or a closing bracket a `/` divides) and dollar-slashy
  `$/…/$` do, each with its own escapes (`\` escapes in the quoted ones, only `\/` in slashy, `$$`
  and `$/` in dollar-slashy); a `\` at a line's end joins lines; `.stripMargin()` (and
  `.stripMargin('#')`) takes the margins out, `.stripIndent()` and `.trim()` need nothing, as
  whitespace doesn't matter to a query. Comments and a `#!` first line aren't read. A line break
  ends a statement where Groovy ends one (not inside brackets, not after an operator, not before
  a line starting with `.`), so appends spread over lines make the query incomplete as Java's `;`
  does, and a `final String` constant without `;` is a constant. Departures from the piece: an
  interpolated constant (`${ProductModel._TYPECODE}`, `$ProductModel.CODE`) is resolved as the
  same constant joined with `+` is; any other interpolation is an unknown part. `<<` on a
  StringBuilder isn't read (the Java side has no such thing; on the ant project the 41 `<<` lines
  are Spock data tables and streams, none in a file with a query). In the server
  `features/groovy.ts` is one more file kind (`.groovy`): definition, references, hover,
  completion, `typeAt` and problems through the functions of `javaQueries.ts` (whose cache now
  takes the finder); the same check kind and settings as Java queries (`flexibleSearch`) and their
  quick fixes. The Type Hierarchy provider is registered for `groovy` too (VS Code's own Groovy
  support is a grammar). The client serves `groovy` documents and watches `*.groovy`. Unlike
  Java files, Groovy files are in the project-wide checks (`hybris.checks.scope:
  customExtensions`): every `.groovy` file anywhere in an own extension's folder except build
  output, `gensrc` and `web/webroot` (on the ant project 100 scripts in `resources` and 24 Spock
  tests in `web/testsrc`; on the Gradle project 7 tests in `testsrc` and 1 script in
  `resources`), listed once per load and again when one comes or goes. Find References on a type
  or attribute in items.xml doesn't list the queries that use it, in Groovy as in Java (it never
  did for Java strings).
  Counts (`core/smoke/groovyQueries.smoke.ts`, loaded extensions): the Gradle project 8 own Groovy
  files, 0 queries; the ant project 124 files, 130 queries in 88 files (the regular expression of
  the piece said 81 in 61), 8 incomplete, 15 unknown parts, no constants. What the checks find in
  the ant project's own files, all looked at, all real: 14 unknown types in 8 migration and
  upgrade scripts (6 names no items.xml of the installation declares, types removed since the
  scripts ran), 3 unknown attributes (each declared on another type: a subtype of the queried
  type, a product instead of a media container, a B2B unit instead of a configuration), 2 hints
  on a type written in another case. None was a false positive, so nothing was fixed for them; a
  commented-out script and queries with `%s` templates are rightly skipped. SAP's Groovy files
  (938 / 1,006 in loaded extensions, run once each): 114 queries in 16 files, most in parser tests
  that build invalid queries on purpose (unknown types and attributes, syntax errors); 25
  `polyglot-unsupported` warnings on `{C}= ? c`, a parameter with a space after `?`, which SAP's
  spec says parses: a gap in our Polyglot Query parser (also in `.pgq` files and Java), not in
  the Groovy scanner, left as it is; 2 `mixed-separators` hints are real.
  Timings (three runs each, same sitting): nothing is added to loading a project (the list of
  Groovy files is made at the first project-wide check). The project-wide checks, with
  `customExtensions`: listing the Groovy files the first time 108–123 ms on the ant project
  (27–30 ms on the Gradle project; the rest of the first listing 72–75 / 14–15 ms), later
  listings reuse it; checking the Groovy files 184–328 ms per run on the ant project (2–7 ms on
  the Gradle project), of a run of 2.2–2.9 s (30–111 ms); two data scripts of 0.8 and 0.45 MB take
  most of it, and the scanner reads them in one stretch of about 120 ms (the Java finder on the
  same text takes as long). Scanning alone, the ant project's own files 178–272 ms per pass.
  Tests: unit tests of the scanner (each string kind with its escapes, interpolations, slashy and
  division, comments and `#!`, joins, appends, margins, statement ends, multi-line mapping both
  ways, the fixture script), over the protocol (`serverGroovy.test.ts`: definition, references,
  hover, Type Hierarchy, problems after a joined line, completion, and the project-wide checks of a
  closed script and of one added later), the quick fixes, and an extension test
  (`client/test/groovy.test.ts`). Fixture: `shopcore/resources/scripts/warrantyCleanup.groovy`.
  Left out: configuration properties read in Groovy (`Config.getParameter`), Groovy's other
  string forms (`ProductModel."CODE"`, method calls in `$name.method()`) and constants declared
  without a type (`static final NAME = "…"`). **Not tried by hand in the Extension Development
  Host**, and not with a Groovy extension installed (one with its own Type Hierarchy would take
  the view, as Red Hat Java does on Java files).
- Outcome, rename of aliases: `core/src/flexibleSearch/aliasRename.ts`. F2 on an alias's
  declaration (`{Product AS p}`, `{Product p}`, a join's) or on a use (`{p.code}`, `{p:name[en]}`)
  renames the declaration and the uses that mean it: those in its query and in the subqueries that
  see it (`aliasUsages` of 5.3, which resolves each use as the checks do), aliases being
  case-insensitive. An inner query's alias of the same name is another alias and stays; UNION
  branches are subqueries (`({{ … }} UNION ALL {{ … }}) x`), so each has its own scope; a join's
  ON may hold a subquery. A file's queries are split by `;` and the rename stays in one.
  prepareRename gives the alias's range and the name as written there; anywhere else in a query
  it's refused ("Only a table alias can be renamed here"), outside every query it answers null.
  Refused too: a type used without an alias (`{Product.code}`, which isn't a declaration), an
  alias no FROM declares, a piece of a query without FROM, an alias declared twice in one query,
  and Polyglot Query (the parser reads `GET {Product AS p}`, but Polyglot Query has no aliases and
  5.4 reports them as errors, so renaming them helps nobody). The new name: letters, digits and
  `_`, not a keyword (`FXS_KEYWORDS`), and none that changes what a column means: another entry
  of that name in the alias's own query (an alias, or a type without one, which a use by type
  code would name), one in a query between a use and the declaration (the use would mean it), or
  an outer alias of that name that columns inside the alias's query use (they would mean the
  renamed one). Last, the edited query is parsed again and must have the same shape and errors,
  every column meaning the entry it meant (`queryShape`). Departure from the notes: "no clash with
  an alias visible where the renamed one is used or declared" refused an inner query taking the
  name of an outer alias nothing in it uses, which real queries do (the ant project: an inner
  `product` beside an outer `product`); that shadowing is allowed. In strings
  (`javaAliasRenameAt`), the rule is: the query is known whole, with every part a literal, a Model
  constant or a constant of the same file, and not a piece (appended over several statements,
  grown with `+=`, or a constant joined into other strings); and every place of the alias lies
  inside one literal and is written there as the query reads it. Then each place is edited in its
  literal through the mapping of 6.4, also over several literals and lines and in Groovy's
  strings. Refused with the reason otherwise: an unknown part (a variable, a method call, another
  class's constant, a Groovy `${…}`) may hold a use; a piece of a query has its other uses
  elsewhere; an alias in a constant's value (of the same file) would change the other queries
  that use the constant, so it isn't edited there (the notes allowed same-file constants: they
  are, when the alias isn't in them); an alias split between two literals or written with an
  escape (`\u0070`) is left to the user. An alias is identifier characters, so no escaping is
  needed in any string kind. In the server: `prepareRename` and `rename` of the two query file
  kinds (from the document alone), of Java and of Groovy; the rename registration now takes
  `flexiblesearch`, `polyglotquery`, `java` and `groovy` too.
  Java: VS Code asks every rename provider of a document in turn (`RenameModel` of the editor's
  rename contribution, read in the workbench of VS Code 1.148 under `.vscode-test`): for the
  location, the first by selector score and registration whose prepareRename gives a range wins;
  one that answers nothing or refuses (an error becomes a reject reason in the extension host's
  `RenameAdapter`) passes to the next, and if none gives a range, the reasons are shown together.
  The edits are asked of the provider that gave the location. So ours lives beside Red Hat
  Java's: null outside query strings, a refusal inside them but on an alias. Tried once with Red
  Hat Java 1.58.0 in Standard mode on the fixture (a throwaway probe in the `fixture-red-hat-xml`
  profile, not kept): F2 on a field gives Java's rename; on an alias in a query string Java's is
  asked first and refuses ("Renaming this element is not supported."), then ours renames; on a
  type in the query both refusals are shown.
  Counts (`core/smoke/aliasRename.smoke.ts`, own extensions; every alias of every query renamed
  in memory to a fresh name and back, the text the original again and the parse the same shape):
  no query files on either project. The Gradle project: 107 queries in Java strings, 41 declare
  aliases (70 aliases), 33 of them can be renamed whole; 62 aliases renamed and back, 8 refused
  (6 in a constant's value, 2 in pieces of a query); no queries in Groovy. The ant project: 526
  queries in Java strings, 344 declare aliases (869), 253 renameable whole; 648 renamed and back,
  221 refused (146 by unknown parts, 4 of them a `String.format`, 67 in pieces of a query, 8 in
  a constant's value); 130 queries in Groovy strings, 61 declare aliases (151), 56 whole; 132
  renamed and back, 19 refused by `${…}` parts. No failures on either. Real code uses keywords as
  aliases (`{Order AS order}` 6 times in Java, `order` and `group` in Groovy, which the parser
  takes after AS): the name check refuses a keyword as a new name, so the smoke renames those
  back by their places. No query has a UNION of two FROM blocks in one query (where the branches
  would share a scope); the ant project's 15 UNIONs are all of subqueries.
  Tests: unit tests (`aliasRename.test.ts`: declaration and uses, case, nested subqueries, UNION
  branches, a join with a subquery in ON, several queries in a file, each refusal and name check,
  shadowing, Java literals around Model constants and escapes, a text block, unknown parts,
  appends, a constant's value, split and escaped aliases, Groovy strings with and without
  interpolations), over the protocol (`serverRename.test.ts`: the registration, the fixture's
  `.fxs` file and an unsaved one, Polyglot and a type as alias, a Java string in one literal and
  over several around Model constants, each refusal, null outside query strings, a Groovy string
  and the fixture script's `${prefix}` refusal), and an extension test
  (`client/test/aliasRename.test.ts`: `vscode.prepareRename` and
  `vscode.executeDocumentRenameProvider` in the query file, a Java string and the Groovy script).
  Left out: SQL aliases outside braces (`FROM ({{ … }}) x` then `x.PK`), which the parser keeps as
  plain tokens; renaming an alias inside a constant's value. **Not tried by hand in the Extension
  Development Host** (the rename box, its preview, the message of a refusal); with Red Hat Java only
  through the one probe above, not in a real project.
- Outcome, a literal where a parameter belongs: `core/src/flexibleSearch/literals.ts`.
  `queryValues` walks the parsed query (subqueries too): after each attribute column (also inside
  a function, `LOWER({p.code}) = 'abc'`) an operator (`=`, `<>`, `!=`, `<`, `>`, `<=`, `>=`,
  `[NOT] LIKE`, `[NOT] IN (…)`, `[NOT] BETWEEN … AND …`; also a value before the column,
  `'abc' = {code}`) and its value: a literal written in the query's text (string, number,
  boolean), or an unknown part where the value is (`'" + code + "'` in quotes, `" + years` bare,
  an element of an IN list, inside a LIKE pattern, a Groovy `'${code}'`). An unknown part
  anywhere else (a type, an alias, a whole condition, an ORDER BY) isn't a value; a Model
  constant and a constant of the same file are known parts and skipped; `IN ({{ … }})` and
  `?parameters` are nothing. `valueProblems` turns them into two checks of kind
  `flexibleSearch`, both hints: `joined-value` (on) and `literal-value` (off by default, 19.5's
  `offByDefault`). Two checks, not one with two messages, as they differ in reason and in noise:
  the joined one is worth having on, the literal one is for teams that want every value as a
  parameter. They run in `validateJavaQuery` only (after its filter, since a joined value lies on
  the unknown part), so not in `.fxs`, `.flexsearch` and `.pgq` files: nothing there needs it,
  and Polyglot Query already reports literals (`polyglot-unsupported`), so the literal hint
  leaves Polyglot queries alone. In the server, `javaQueryDiagnostics` takes the host (`java`,
  `groovy`); Turn off and Change severity apply as for every check.
  What FlexibleSearch does, read in the 2211 platform's classes in the Gradle project (javap on
  `coreserver.jar`): `QueryParser.translateQuery` looks the translation (FlexibleSearch to SQL) up
  in a map keyed by `getQueryKey`: the user's PK, the query text, the dynamic restrictions and
  four flags; a miss parses and translates the text and puts it in (when the query is
  cacheable). The map is `cache.flexiblesearchquery.map` (`YFastFIFOMap` in advanced.properties),
  of `cache.flexiblesearchquery` entries (1,000 in the code, 10,000 in advanced.properties, at most
  50,000). The result cache's key (`FlexibleSearch$FlexibleSearchCacheKey`) compares the SQL
  template and the values, among others. So both parts of the guess hold: a joined value makes a
  new text per value, translated again and filling the FIFO map (pushing other queries'
  translations out); results are cached per value either way. A literal written in the source is
  one text, translated once, so the literal hint claims nothing about caches. SAP's documentation
  wasn't read (nothing downloaded), nor what the database does with differing SQL.
  Counts (`core/smoke/queryValues.smoke.ts`, loaded extensions; every own finding of the ant
  project's Java and Groovy listed and looked at, samples elsewhere):
  - The Gradle project: 107 queries in Java strings; 7 literals (6 strings: 3 `=`, 2 LIKE, 1 `<>`,
    all but one in tests; 1 number), 1 joined value, a false positive (a test joins a function
    with a parameter, `LOWER(?code)`, as a LIKE operand). No queries in Groovy.
  - The ant project, Java: 526 queries; 60 literals: 45 strings (26 `=`, 11 IN, 7 `!=`, 1 `<>`),
    all fixed codes (business units, item type codes, order and status codes, a user id) or
    `''`; 15 numbers, all flags (`= 1`, `!= 1`) and `-1`. 2 joined values, both quoted, real: two
    query builders join a code taken from a mapping and a key. Groovy: 130 queries; 172 literals
    (161 strings, 129 of them `=` and 19 LIKE: catalog ids, versions, codes in migration and
    cleanup scripts; 11 numbers); 15 joined values, all real: 14 quoted (catalog ids, versions,
    business units, codes, an owner, from the scripts' variables) and a PK.
  - SAP's code (once, on the ant project's platform; the Gradle project's is about the same):
    983 queries in Java, 119 literals (111 strings, mostly tests: 54 IN lists of language codes,
    40 `=`, 15 LIKE), 22 joined values (5 of them names of other classes' constants
    and a subquery constant, the rest test values, LIKE prefixes, a `String.join("','", …)` NOT IN
    list, PKs); 114 queries in Groovy with one literal and one joined constant.
  Decided from them: `joined-value` on, in Java and Groovy (2 + 15 on the ant project, real;
  the Gradle project's one false positive is in a test). A joined part that looks like another
  class's constant (last name in capitals, also `X.Y.getCode()`) isn't reported: 5 in SAP's code,
  among them a subquery constant joined into an IN, which isn't a value. A PK
  (`getPk()`, `pk`) is reported without the part about changing the query: it can't, but it
  still makes a new text per value. `literal-value` off by default and only for Java: on own
  code every literal looked at is a fixed value; numbers and booleans (flags), LIKE patterns and
  `''` aren't reported even when it's on (42 on the ant project, 4 on the Gradle project, 95–96
  in SAP's Java). In Groovy literals aren't reported at all: 161 in migration scripts, none
  worth a hint. With these rules the checks report, at the default settings, 2 / 15 hints on the
  ant project (Java / Groovy), 1 / 0 on the Gradle project, 16–17 / 0 in SAP's code.
  Timings (the ant project, three smoke runs of three passes each, checking every own query):
  Java 526 queries 36.5–38.7 ms before, 38.4–42.6 ms after (the value hints alone 2.1–2.5 ms);
  Groovy 130 queries 9.0–10.3 / 10.4–11.4 ms (1.2–1.7 ms); "before" is the old body of
  `validateJavaQuery`, run in the same sitting. About 4 µs a query, 5–10 % of checking them.
  Tests: unit tests (`literals.test.ts`: each operator, a value before the column, in a function,
  negative numbers, IN lists, subqueries, parameters and IS NULL, Model and file constants,
  Polyglot, joined parts in quotes, bare, in IN lists and LIKE patterns, joined parts that aren't
  values, constant-like names, the PK message, an incomplete query, Groovy interpolations, a
  quoted name), the Groovy tests updated (the fixture script's `'${prefix}%'` is now a hint), and
  over the protocol (`serverQueryValues.test.ts`: a Java file with the literal hint off, on and
  off again, and the code actions; a Groovy file with the literal hint on that still reports
  only the joined value; a `.fxs` file with nothing). Left out: `String.format` templates
  (`'%s'`), which the finder skips as before (2 on the ant project, 5–7 in SAP's code); the type
  of a joined name isn't known, so an `int` gets the part about changing the query too;
  whether a literal suits its attribute's type (a string compared with an enum or item
  attribute) would be another check, not looked at. **Not tried by hand in the Extension
  Development Host.**
- Outcome, Spring references to extensions that aren't required: built in part, after counting.
  When such a reference is a problem, from the earlier Outcomes (8.x, 15.x) and the 2211
  platform's classes in the Gradle project (javap on `ybootstrap.jar` and `coreserver.jar`):
  the core context is one application context of every loaded extension's
  `<ext>.application-context` files in load order, so a `ref`, `parent` or alias to a bean of an
  extension that isn't required resolves as long as that extension is loaded, and fails loudly
  at startup (no such bean) when it's removed. `class`: `PlatformInPlaceClassLoader` is one class
  loader with every loaded extension's `resources`, `lib/*.jar`, `classes` and `bin/<ext>server.jar`
  (`addExtensionURLs` for each in build order), so a class of an extension that isn't required
  loads at runtime; ant compiles each extension against what it requires, but a `class` in XML
  is a string nothing compiles. A web application's class loader (`HybrisWebappLoader`) has the
  platform's as its parent and adds its own `WEB-INF`; another extension's web classes aren't
  there at all (not looked at further). A web context's files: the web module's
  `contextConfigLocation`, then `<servlet context name>.additionalWebSpringConfigs`, then
  `<servlet context name>.additionalWebSpringConfigs.<ext>` for each extension in
  `ExtensionManager` order (`HybrisContextLoaderListener.fillConfigLocations`); the web module's
  own files always come first. So a reference to what a non-required extension provides works
  while both are loaded and breaks loudly when one goes; what goes wrong silently is order: a
  bean or alias name two extensions define, where neither requires the other, is won by the one
  that happens to load later.
  Counts (`server/smoke/springDependencies.smoke.ts`, read-only: the jars read, no disk cache;
  every finding of each sort listed with the file, the reference and the providers, and the
  pairs of extensions it comes from). A name counts as provided by the extensions that register
  it in the first context of the chain (web, core, global) that has it; a class by every
  extension whose source folders, class folders or jars have it (a jar outside every extension
  provides to all); never counted: the file's own extension, what it requires directly or through
  others, the platform's extensions (`dependencyChecker` adds them to every extension), and in a
  web context the web module itself (an addon's web files are read into the storefront's
  context). All 12 projects loaded, each with its platform (two are checkouts of one code base
  and give the same numbers); in the own extensions' Spring files (44–361 files a project):
  `ref` 0–130 findings a project, `parent` 0–48, alias targets 0–1, `class` 0–6; names whose
  definitions compete with another extension's, neither requiring the other, 0–826 in the core
  context and 0–7 in web contexts.
  What they turned out to be. The references: on 11 projects 1–67 a project, true, and harmless
  while both extensions are loaded; about a quarter (0–42 a project) are a provider that requires
  the file's own extension (a core extension naming a facade's bean or class), where requiring it
  back would be a cycle, so the fix is moving the bean, not a requirement. The rest are missing
  `requires-extension` lines (an extension that requires nothing naming a commerce services
  bean as `parent`; a Backoffice module naming a bean of an extension it doesn't require). On
  one project 161 of 183 come from an own extension that is a clone of the Backoffice web
  application, whose files name beans of the Backoffice's jars. Not built: what they guard
  against is removing an extension from `localextensions.xml`, which stops the server at
  startup with the bean or class named, and a third of them have no fix the check could offer.
  The overrides: most are two own extensions made from one template (one project: 823 among
  four site extensions, the same bean ids in each; 0–16 on the others), where only the last one's
  definition is used and requiring each other isn't the fix. Against an extension that isn't own
  (SAP's modules, third-party extensions), on 10 of the 12 projects 1–12 a project and one
  project's Backoffice clone with 442 more (copies of the Backoffice's own beans, which win over
  SAP's only by order): every one looked at is a customization that wins only because the own
  extension happens to load later (`customerAccountService`, `calculationService`,
  `cartLoaderStrategy`, `imageFormatMapping`, `commerceCartService`), or one that loses and isn't
  used: an alias `cwsImageFormatMapping` that OCC's own redefines, three order process actions of
  a payment extension that the order management template's replace, `calculationService` that
  another module's replaces, an OData case strategy and an object mapper. Their definitions'
  shape doesn't tell copies from customizations (a customized image format mapping has the same
  class and property names as SAP's), so copies aren't told apart.
  Built: `springXml.missing-dependency`, a warning (`loadOrderProblems` in `springChecks.ts`): a
  bean or alias name an own file defines in the core or global context whose winner the load
  order decides (`Resolution.uncertain`: the winner doesn't require an extension whose
  definition it replaces), against an extension that isn't own: "This "x" replaces the one in y
  only because z happens to load later: z doesn't require it (add it to extensioninfo.xml)", or
  "The "x" of y replaces this one, so this one isn't used: z doesn't require y, which loads later
  (add it to extensioninfo.xml for this one to win)". Not reported: a winner that requires what
  it replaces, two own extensions, web contexts (the web module first, then the addons' files),
  files in jars. With the default settings it reports 2 / 4 on the Gradle / ant project and 0–12
  a project on the other 10, plus the Backoffice clone's 442. No quick fix: items.xml's
  `missing-dependency` has none to model it on. References (`ref`, `parent`, alias, `class`) and
  own-against-own overrides are left out, for the reasons above; the smoke keeps counting them.
  Found on the way, left as they are: the index takes the addons' `additionalWebSpringConfigs`
  in the order of the property index, not the load order, keys them by the extension name, not
  the servlet context name, and doesn't read the key without an extension; the hover's
  "uncertain" in a web context doesn't know that the web module's files come first.
  Timings (three smoke runs each, three passes a run): the check alone 0.4–1.5 ms a pass on the
  Gradle project (44 own files) and 1.2–2.1 ms on the ant project (283); all Spring checks 43–45 ms (again after a change 25–26 ms) and 186–189 ms (81–84 ms).
  Tests: unit tests (`springChecks.test.ts`: a win by order, a loss, an alias, a certain override,
  another own extension's name, a web context, nothing once the requirements are there), the
  project test (`features/springChecks.test.ts`, the fixture's one warning), over the protocol
  (`serverSpringOrder.test.ts`: the warning, its code actions, an edit that removes it, the
  setting off and on). Fixture: `shopextras` defines `productReviewPopulator` of
  `commercefacades`. **Not tried by hand in the Extension Development Host.**

**19.10 Business process flow preview** (1.5–2 days). Needs: 8.1.
- Why: a process reads badly as XML, and the ant project has 69 of them. Diagrams were out of
  scope; this one is taken back in (scope.md), the type system and extension dependency diagrams
  stay out.
- **SAP Commerce: Show Process Flow**, also a button in the editor's title bar on a process
  file: a view beside the editor with the nodes and their transitions. The start node is
  marked; actions show their bean, transitions their name (`OK`, `NOK`), ends their state;
  `onError` paths are dashed, and nodes nothing leads to are greyed, as the check of 8.1 greys
  them. A click on a node goes to it in the XML; the view follows the file as it changes.
- How it's drawn is decided first: Mermaid bundled into the view, or a layered layout of our
  own into SVG. What counts: the size it adds to the package (3.4 MB today) and how the largest
  real process reads. The view loads nothing from the network.
- Done when the largest process of the ant project can be read and followed, and a click lands
  on the right node.
- Outcome. Decided first, from the numbers: an own layout. Mermaid 12.4.0 (registry metadata
  and jsDelivr's file listing; nothing installed) is 130.8 MB unpacked with 22 dependencies, and
  its browser bundle `mermaid.min.js` alone is 5.76 MB: three times both our bundles together
  (0.87 MB extension, 1.02 MB server), so it would make the installed extension about four times
  as large and add an estimated 1.5 MB or more to the 3.4 MB package. It would also bring its own
  theming and click handling. The own layout is about 650 lines of core code with no dependency.
  Built: `core/src/processes/processFlow.ts` (from the parsed process to boxes and edge paths),
  `processFlowSvg.ts` (the SVG, every text of the file escaped, and the stylesheet on VS Code's
  theme variables), `xmlSyntaxError` in `xml.ts` (a process whose XML doesn't parse isn't drawn),
  the parser reads a wait's event or case event, a timeout's delay, a script's type, a notify's
  user groups and an end's text; `server/src/processFlow.ts` and the request `hybris/processFlow`
  (the text as edited, or from disk when closed; needs no project); `client/src/processFlow.ts`
  (the webview); `core/smoke/processFlow.smoke.ts`. The layout: top to bottom (processes are long
  chains); cycles broken by a depth-first walk in document order; layers by the longest path from
  the start node; waypoints for edges that span layers, so they bend only in the gaps between
  rows and don't cross boxes; twelve barycenter sweeps keeping the order with the fewest
  crossings; x by weighted least squares under the order (pool adjacent violators), where ends
  that only close a branch weigh little, so the main path stays one column with its failure ends
  beside it; edges back up leave and enter at the right of the boxes; labels near where an edge
  leaves, moved along it or beside it until they cover no box or label. The process's `onError`
  is a dashed box above its node with a dashed edge (the attribute is the process's, not a
  node's); a name no node has is a dashed box of its own; what the start node doesn't lead to,
  ends included, is greyed in rows of its own under a caption (the check greys only non-ends).
  Same file, same picture. The layout runs in the language server: the server bundle grew by 25.6
  KB (1,022,499 → 1,048,149 bytes), the extension's by 14.1 KB (870,514 → 884,594: the page, its
  script and the stylesheet; no layout code), the `.vsix` by 13 KB (3,570,371 → 3,583,334 bytes).
  The view: one panel per file beside the editor, reused; a click (or Enter) selects the node's
  id, opening the file where its editor was, or beside the view if the view took that place; a
  click after an edit asks again and goes where the node is now. Edits are followed after 300
  ms; a broken XML keeps the last picture with a note naming the line. Wheel zooms, dragging
  pans, Fit and 100 % buttons. No serializer: the view doesn't come back after a restart.
  Security: `default-src 'none'`, the style sheet and the one script by nonce, no
  `localResourceRoots`, no command URIs or forms; the page inserts the server's SVG and sends only
  `ready` and `reveal` with an index, which the extension checks. Looked at as PNGs of the SVG:
  the ant project's largest process (24 boxes, 33 edges, 15 layers, 1130 × 1844 px) reads top to
  bottom along one column, each `NOK` end beside its action, the payment wait's loop back to its
  action clear; the first try drifted down to the left in a staircase (an action sat between its
  next action and its failure end) and a loop's two edges ran side by side with their labels mixed,
  both fixed as above. Also looked at: a small email process with `onError`, the Gradle project's
  own process, SAP's test process with a split, an approval process with eleven edges into one
  error end (readable; long edges run down the right), and the fixture. Smoke (three runs each):
  ant project 70 own files (628 boxes, 750 edges), all laid out and drawn in 17–18 ms, the largest
  in 0.80–1.88 ms; 51 SAP files in 8–9 ms; Gradle project 1 own file and 62 SAP files in 10 ms,
  the largest SAP one (18 boxes) in 0.86–1.11 ms. No picture with overlapping boxes, an edge
  through a box, a label on a box or label, or an edge with the flow going up. Of the ant
  project's own pictures 23 of 70 are wider than tall: short email processes of three or four
  nodes. Tests: `processFlow.test.ts` (each kind, a loop, a split and join, unreachable nodes, no
  start, unknown names, a self loop, a ring, determinism, 200 nodes, escaping with an allowlist of
  the SVG's elements and attributes, syntax errors), `serverProcessFlow.test.ts`, the page's
  policy and message check (`client/src/processFlow.test.ts`), and the extension test
  (`test/processFlow.test.ts`: the command opens one panel beside the file and reuses it, a click
  message selects the node, also with the file closed, edits and a broken XML are followed).
  Fixture: `warranty-claim-process.xml`. Left out: the page script runs only in a webview, so
  zoom, pan and the click itself were tested by nobody; **the view was not looked at in the
  Extension Development Host**, nor in a dark or high-contrast theme (the colours are theme
  variables, and only the light fallbacks were seen, in the PNGs). Not drawn: a notify's
  messages, an action's parameters, `nodeGroup`.

**19.11 Backoffice widgets.xml** (2–3 days). Needs: 6.6, 16.1.
- Why: `*-backoffice-widgets.xml` has no support at all, not even its schema. The numbers are
  small (3 / 2 files, 7 / 39 widget connections), so it stays with references and one check.
- A file kind, with an outline of the widgets (nested as they are) and the connections, and the
  platform's schema for Red Hat XML, as 1.3 did for the four others.
- `sourceWidgetId` and `targetWidgetId` of a `widget-connection`, and the `widgetId` of a
  `widget-extension`, go to the widget in any loaded Backoffice module's file, also SAP's in
  jars (through the jar index of 16.1): Go to Definition, Find References, completion, hover.
  `widgetDefinitionId` goes to the definition's `definition.xml` where it's on disk or in a jar.
- Checks (in `backoffice`): a widget id no module declares, only while SAP's widgets can be
  read; a widget id twice in one file. Socket names (`outputId`, `inputId`) only if the
  definitions turn out easy to read; else left out.
- Done when both reference projects' connections resolve, and what's reported was looked at.

- Outcome. Read first in the Backoffice's class files (javap of the Gradle project's cockpit jars:
  `XMLWidgetPersistenceService`, the module-aware `XmlModuleAwarePersistenceService`,
  `DefaultConfigurationImportSupport`, `XMLWidgetPersistenceJAXBLookupHandler`,
  `DefaultCockpitComponentDefinitionService`, `ResourceCockpitComponentLoader`,
  `DefaultWidgetLibUtils`, `DefaultWidgetService`), then a second time from the other end: the
  Backoffice extension's own Java sources (`doc/sources/backoffice-module-sources.jar`:
  `BackofficeModuleConnector`, `BackofficeLibraryHandler`, `BackofficeWidgetPersistenceService`,
  and `BackofficeModules` in `backofficeserver.jar`), `widgets.xsd` and its documentation, and
  every connection of SAP's own files run through the rules. What they say:
  - The main tree is the `backoffice` extension's `resources/backoffice-widgets.xml` (property
    `backoffice.cockpitng.widgetConfig.filename`, a classpath resource). Each loaded extension with
    `<meta key="backoffice-module" value="true"/>` adds the classpath resource
    `<ext>-backoffice-widgets.xml` (so `resources/`), in the platform's build order. Of a module's
    file only `widget-extension`, `widget-connection`, `widget-connection-remove` and `import` are
    taken; its top-level `<widget>`s are not (neither project's files, own or SAP's, have any).
  - Imports are applied after all modules: each resource once, relative to the importing file's
    folder (a leading `/` from the classpath's root), read from the classpath; an imported file's
    widgets are taken too. Other attributes of `<import>` are template parameters (`${…}`);
    `<requires>` skips an import whose required file wasn't imported (logged). Then the
    extensions, in that order: `remove`, `remove-all`, `move` (validated, `failOnError`),
    settings, virtual sockets, `access`, then the added widgets. An extension of a widget that
    doesn't exist (yet) is logged as an error and left out.
  - A widget is found by id through the whole tree, depth first in document order, the first
    one wins: nothing reports a duplicate. A connection whose source or target isn't found (as a
    widget, or as a stub) is dropped without a message (`createWidgetTree`).
  - `STUB_<code>`: for every action or editor definition with sockets, a stub widget definition of
    that code (`DefaultCockpitComponentDefinitionService.registerWidgetStubDefinitions`). Composed
    widgets (a definition folder with its own `widgets.xml`) are cloned with new ids at runtime,
    so their inner ids can't be named from a widgets file.
  - Definitions: every `cockpitng/widgets/**/definition.xml` on the classpath (the cockpit jars in
    the Backoffice's `WEB-INF/lib`, the `backoffice` extension's `resources/cockpitng`) and every
    `definition.xml` of a module's `<ext>_bof.jar` (built from `backoffice/resources`). The code is
    the root `*-definition` element's `id`; one without an id changes the definition its `extends`
    names. Sockets are `<sockets><input|output id type>` (and `forward`s), and a definition gets the
    sockets of its `extends` chain it doesn't declare itself; a widget adds its `virtual-sockets`,
    and an extension adds to them.
  - The merged tree is stored in a media (`cockpitng-widgets-config`) once the Backoffice has run;
    the files are read again on a reset. So all of this is what the files say, not what a running
    Backoffice holds.
  Built: `core/backoffice/backofficeWidgets.ts` (widgets files and definitions parsed with
  offsets; what the value at the cursor is), `core/backoffice/widgetIndex.ts` (which files, in the
  Backoffice's order, imports resolved; the definitions on disk and in jars, `_bof.jar` copies of a
  module's own sources dropped; the index of ids, stubs, definitions and sockets; the checks),
  `JarContents.allXml` (every jar's XML, not only the first jar with a path), and in the server
  `backofficeWidgets.ts` (each file kept until it changes, the jars' definitions by the jar's size
  and time across loads; built when first asked, again in the background after the jars) and the
  file kind `features/backofficeWidgets.ts`: XML files whose root is `<widgets>`, Go to Definition,
  Find References, hover and completion on widget ids (connections, extensions, `remove`, `move`,
  `widget-connection-remove`), `STUB_` ids (to the action or editor), `widgetDefinitionId` (with the
  definitions that change it), socket names and `import`; the outline; the checks
  `backoffice.unknownWidget` (with the closest ids as quick fixes) and `backoffice.duplicateWidget`
  in the project's problems, published as the file is edited. The unknown-id check is silent until
  the main file is read, about `STUB_` ids until the jars are, and about ids with `${`. The client
  gives Red Hat XML the schema inside the Backoffice's cockpit jar as a `jar:` URI (Red Hat XML
  reads it; nothing of SAP's is copied), once the server has said where the `backoffice` extension
  is, in two ways, because widgets files name their schema by URL
  (`xsi:noNamespaceSchemaLocation="http://www.hybris.com/schema/cockpitng/widgets.xsd"`): read in
  LemMinX 0.31.2 (the server of Red Hat XML 0.29.3), a file association is used only for a file
  that names no schema, then an XML catalog, then the download cache. So an XML catalog of ours,
  written into the extension's global storage folder, maps that URL (and its https form) to the
  jar; the associations (`*-backoffice-widgets.xml`, the Backoffice's own file and the folders of
  their imports) serve the files that name none. Without the catalog, a file that names the URL got
  the associated schema for validation but no schema for completion (or a downloaded copy from the
  web); the first version of this chunk had only the associations, and its extension test passed
  only by chance and let Red Hat XML download the schema. The extension test now runs with
  `xml.downloadExternalResources.enabled` off in a user data folder of its own, and asserts on an
  element only the fixture's schema has, in the validation message and in completion, in a file that
  names the URL (by the catalog) and in one that doesn't (by the association); LemMinX's cache
  wasn't written during five runs. Users need no setting.
  `xml.symbols.excluded` leaves the module files' outline to us. Widgets files keep the `xml`
  language: the own XML languages are there for file icons, which these files don't need.
  Counted (own: files / widgets / extensions / connections; the chunk's 3 / 2 files were short by
  the ant project's imported file): the Gradle project 3 files, 1 widget, 1 extension, 7
  connections; the ant project 3 files (one imported), 14 widgets, 8 extensions, 39 connections,
  1 import. SAP's files the Backoffice reads: 32 files (16 imported), 543 widgets, 63 extensions,
  1,089 connections in the Gradle project (24 modules loaded); 42 files (16 imported), 526
  widgets, 69 extensions, 1,183 connections in the ant project (39 modules). Definitions: 397
  (189 in jars) and 476 (189 in jars); `STUB_` is used in 112 and 179 places, every one resolving.
  Every own connection and extension was listed with where its ids go (`backofficeWidgets.smoke.ts`):
  in the Gradle project all resolve, to SAP's main file, an imported file of a SAP module and the
  own file; in the ant project all but three connections, whose two ids no file declares: their
  widgets were taken out of the module's file in a commit years ago and the connections left, so
  the Backoffice drops them (4 warnings, real). On SAP's own files the check reports 65 and 177
  places (32 and 82 ids); each id was searched for in every file and jar of the installation and
  is declared nowhere: families of `<module>-explorer-tree`, `-tree-node-adapter` and the like
  left from an old module template in 3 and 9 modules, and a handful of single ids (an
  organization perspective's tree, a deep link, a compare view's extractor). The first run found
  more: editor and action definitions in `resources/cockpitng` and in SAP's `_bof.jar`s, which a
  first rule (skip a `_bof.jar` when `backoffice/resources` exists) left out; fixed by reading both
  and dropping only copies of the module's own definitions. No duplicates anywhere.
  Socket names: built for navigation, hover and completion, since the definitions read easily;
  no check: on SAP's own files it would report 49 and 63 sockets that the definitions don't
  declare (an `activate` input of containers, an action's `…success` outputs on editor areas,
  outputs of stubs), which the running Backoffice evidently has; no own socket name was unknown.
  Timings (three runs each, `performance.smoke.ts`, same sitting, against the same smoke built from
  the last commit): startup, cache sizes (11.4 and 16.7 MB) and the project's checks unchanged
  (no cache of its own: `CACHE_FORMAT` stays); building the widget index with every definition
  92–134 ms (Gradle) and 108–149 ms (ant) once, +4 MB heap, again after an edit 5.3–6.5 ms; its
  checks 0–0.1 ms. Tests: `backofficeWidgets.test.ts` in core (parsing, the files and their
  order, imports, definitions in jars and built copies, the index, sockets, each check and the
  silent cases), over the protocol `features/backofficeWidgets.test.ts` (each navigation, Find
  References, completion, hover, the outline, the checks while editing, the silent case in a copy
  without the main file), the quick fix in `quickFixes.test.ts`, and the Red Hat XML extension test
  (an element only the fixture's schema has, named by the validation message and offered by completion, with downloads off; our outline). Fixture: a `backoffice` stub and a
  `shopbackoffice` module, a stub cockpit jar with a widgets schema of our own and definitions.
  Left out: `requires`, `move` targets and the order of extensions (one that extends a widget a
  later extension adds fails at runtime) aren't checked; `definition.xml` files have no features of
  their own and no schema; a widget's `slotId` isn't checked against the parent's view; template
  parameters aren't filled in. Not tried by hand in the Extension Development Host, and not
  compared with a started Backoffice.

**19.12 `hybris-check` faster on a large project** (0.5–1 day). Needs: 19.6.
- Why: 19.6 asked for "a few seconds". The ant project took about 9.5 s.
- Profile first (`node --cpu-prof` on the bundle, the ant project, no cache). Then change only
  what the profile supports. The reports must stay the same.
- Done when the whole process is timed before and after on both reference projects, cold and with
  a cache (three runs each, in one sitting), the reports are the same, and `hybrisCheck.smoke.ts`
  shows no difference from the server on either project.
- Outcome: the profile (ant project, development bundle, 9.9 s under the profiler): loading 1.1 s;
  the jars without a cache entry 0.5 s; the jars' listings and the rest 1.7 s, of which the
  classes of the own beans (`classMembers.warm`) took 0.96 s, and 0.7 s of that went to
  `JavaFiles.find`, which tries each source folder with `existsSync`; where properties are read
  1.4 s, as the Java of every loaded extension's source folders was read (SAP's too) for a check
  that looks at the own extensions only; the localization files 0.33 s, all read for
  `missing-name`, which is off by default; the checks of files 3.3 s: ImpEx 1.85 s (0.43 s of it
  a new set of every property key for each file, 0.32 s the inherited attributes made again for
  each lookup), the queries in Java files 1.3 s; garbage collection about 0.9 s throughout.
  Changed:
  - The source class index keeps, for each class, the source folder where it was found first,
    which is where `JavaFiles.find` finds it. `ClassMembersIndex` takes the file from there. It
    leaves the class to `find` after a folder with a dot in its name, a symbolic link or a folder
    it can't list, and once its file comes or goes.
  - `TypeIndex.findAttribute`: each type's attributes by qualifier, made once (the index doesn't
    change). ImpEx: the set of property keys once per property map. `LineIndex`: `indexOf` for
    text without `\r`.
  - The command line reads only what its checks read (`loadProjects` with the check settings):
    where properties are read only in the own extensions' Java (not tests) and Spring files
    (`PropertyUseIndex.warmCheckedInBackground`; the check reads them through `checkedUses`, in
    the editor too, the same files in the same order); every localization file only with
    `missing-name` on.
  - The queries in Java files need only the type index. The bundle checks them in a worker thread
    of its own file from the moment a project is loaded, while the main thread reads the jars
    (`cli/javaChecks.ts`: the items.xml files the type index is made of, the platform's presence,
    `lang.packs` and the files, all plain data). Their problems are added last, as before. In
    tests (in-process), and should the worker fail, the same function runs in the main thread;
    the failure is named on stderr.
  - `--changed`: the checks of one file run only on the changed files.
  The first two points are in code the editor runs too, so it should gain as well (not measured).
  Nothing else in it changes.
  Timings (production bundle, the whole process, three runs each, old and new bundle alternated
  in one sitting):

  | | before | after |
  |---|---|---|
  | ant project, cold | 9.43–9.59 s | 5.06–5.07 s |
  | ant project, with a cache | 8.34–8.48 s | 4.17–4.24 s |
  | ant project, `--no-java` | 8.24–8.28 s | 4.88–4.94 s |
  | ant project, `--changed` | 9.71–9.76 s | 3.92–4.01 s |
  | Gradle project, cold | 3.50–3.54 s | 1.97–1.99 s |
  | Gradle project, with a cache | 2.85–2.97 s | 1.37–1.38 s |
  | Gradle project, `--no-java` | 3.23–3.27 s | 1.92–1.94 s |
  | Gradle project, `--changed` | 3.58–3.65 s | 2.05–2.07 s |

  Peak memory (one run each): 1.24 GB before, 0.93 GB after on the ant project; 446 and 352 MB on
  the Gradle project. The bundle is 992,019 bytes (987,459 before). Where the time goes now (ant
  project, one profile, main thread 5.3 s): loading 1.0 s, the jars without a cache entry 0.52 s,
  the jars' listings and the rest 0.98 s, properties 0.34 s, the project's checks 0.43 s, the
  checks of files 1.28 s (ImpEx about 1 s), garbage collection 0.5 s; the worker's 1.27 s runs
  beside it. Same results: the ten reports of the old and the new bundle (JSON with hints, with
  `--changed`, with `--no-java`, SARIF and text, on both projects) are the same byte for byte,
  the timing left out. `hybrisCheck.smoke.ts`: the Gradle project 83 problems and 23 in Java
  files, the ant project 4,676 and 26, no difference from the server either way. Tests:
  `text.test.ts` (the new path of `LineIndex` against the old, for every kind of line end),
  `typeIndex.test.ts` (`findAttribute` against a search of `attributesOf`, for every type and
  attribute of the fixture, in any case), `classMembers.test.ts` (the file from the index against
  `find` for every class; a dotted folder, a symbolic link and a file that came left to `find`),
  `propertyUses.test.ts` (the own files alone give the same uses in the same order, and the same
  problems), `hybrisCheck.test.ts` (the Java check elsewhere, its fallback, `missing-name` still
  reading every file), `bundle.test.ts` (the bundle with its worker thread reports what this
  thread reports, Java problems included). Tried, no gain: a larger young generation for V8
  (`--max-semi-space-size` 32 and 64), within the noise (4.87–5.27 s), and a bundle can't set it.
  Left: on a cold run the Spring index is built three times (on loading, after the jars without a
  cache entry, after the listings; 1.2 s in all); the ImpEx check needs the jars and the Spring
  index, so it stays in the main thread; the jars' listings aren't kept between runs. Each needs a
  change in how the server loads a project.

### Phase 20: Injected beans in Java

Asked for on 2026-12-02: IntelliJ marks an injected field in the gutter and goes to its bean from
there. VS Code gives an extension no gutter icon that can be clicked (only breakpoints, tests,
comments and Git's changes have one), so it's a code lens, as the class has one already.

How the own Java of the 11 projects on disk gets its beans (regular expressions over the files,
one run, every Spring XML counted whatever its context, so approximate; ten of them have the
platform on disk):

- `@Resource` without a name on a field: the main style of 8 projects, 213–4,438 fields a
  project. A bean has the field's name for 93–99% of them on 8 of the 10 projects with the
  platform, for 78 and 80% on the other two.
- `@Autowired` on a field: the main style of 3 projects. On the 5 projects with the platform and
  50 or more such fields without a `@Qualifier`, a bean has the field's name for 64–92% of them;
  for 16% of 2,650 on the project without the platform.
- `@Resource` or `@Autowired` on a setter: up to 158 a project. `@Inject`: 1 field in all. A
  constructor Lombok writes: none.

So the name answers nearly every `@Resource` field and about three quarters of the `@Autowired`
ones (20.1); the type answers the rest, and costs more (20.2).

Looked at and left out: constructor parameters, `@Named`, `@Value`; setters an XML
`<property ref>` fills (another lookup, from each definition of the class's beans); icons in the
gutter, inlay hints, links in the hover; a pushed refresh of the lenses when a Spring file changes
(VS Code asks again when the editor is shown or edited).

**20.1 A lens on injected fields and setters, by bean name** (1 day). Needs: 2.5.
- Why: `@Resource(name = …)` and `@Qualifier` go to the bean from the name in the string; a field
  without one, the common case, has nothing to go from.
- The rules, to confirm first in Spring's classes (`CommonAnnotationBeanPostProcessor`,
  `DefaultListableBeanFactory`, of the Spring version 2211 ships):
  - `@Resource`: the name is the annotation's, else the field's name, else the setter's property
    (`setWarrantyService` → `warrantyService`). A bean of that name is taken, whatever its type.
    Only when the name is the default one and no bean has it does the type decide (20.2).
  - `@Autowired` and `@Inject`: the type decides; `@Qualifier("x")` names bean `x`; among several
    beans of the type, the one named as the field (or the setter's parameter) wins. So here: the
    bean of that name, unless its class is known not to be of the field's type
    (`isClassOf` says false).
- `Spring bean: <id>` above the annotation of each injected field and each injected setter with
  one parameter, to the definition that wins for the name in the context the class runs in
  (`contextOf`: a web module's web context, an addon's storefront, the Backoffice's), aliases
  followed. Nothing has the name: no lens. It opens through `hybris.showLocations`, as the
  class's lens does.
- The injections are read by a function of their own (`packages/core/src/java/javaInjections.ts`),
  not by `parseJavaOutline`, which reads every Java file when a project loads.
- A setting, `hybris.java.injectedBeanLens`, on by default: a class with eight injected fields
  gets eight more lines.
- Done when: the reader has unit tests on strings (annotations on their own line and on the
  field's, other annotations between, a generic type, a text that only looks like one in a comment
  or a string, a local variable and a constructor that aren't taken); the fixture has a field
  named as an alias, an `@Autowired` field, a `@Qualifier`, an injected setter, a field nothing is
  named after, and in the web module a field whose bean the web context replaces; the lenses are
  tested on the fixture and over the protocol, the setting too; counted on the reference project:
  injections read and lenses shown, by annotation; the time of a lens request on the file with the
  most injections, three runs.
- Outcome: `core/java/javaInjections.ts`: `parseJavaInjections` reads, in the text with comments
  and strings blanked, each `@Resource`, `@Autowired` and `@Inject` (simple or qualified with
  Spring's, jakarta's or javax's package) directly in a class, interface, enum or record body,
  the annotations and modifiers after it skipped, and keeps a non-static field, or a method with
  one parameter (its name and type), with `@Resource`'s `name` and a `@Qualifier`'s value;
  `injectedBeanName` gives the name Spring looks up. Constructors, locals, members of methods and
  anonymous classes, static members and methods with none or several parameters aren't taken.
  `javaCodeLenses` adds `Spring bean: <id>` above the annotation, opening the definition that wins
  for the name in `contextOf`'s context through `hybris.showLocations`; nothing of the name, an
  abstract bean or one with no place in a file (a compiled class): no lens. For `@Autowired` and
  `@Inject` the bean is left out only when `isClassOf` says its class (`SpringIndex.classOf`, the
  parent's for a child bean) is not of the field's type and not a `FactoryBean`; the field's type
  is checked only when it's imported, written qualified or a class next to the file (a wildcard
  import or `java.lang` leaves it unchecked), not for an array. The supertypes come from the
  project's `ClassMembersIndex` (`supertypesOf`, a new optional member of `JavaProject`).
  `hybris.java.injectedBeanLens` (default on) goes to the server in the initialization options
  and as a configuration change; the server then asks the client for the lenses again
  (`workspace/codeLens/refresh`) when it supports that. Nothing cached changed: no new
  `CACHE_FORMAT`.
  - The rules, read with `javap` in Spring 6.2.19 (spring-context and spring-beans, as 2211
    ships them): `CommonAnnotationBeanPostProcessor.ResourceElement` (and `LegacyResourceElement`
    for `javax.annotation.Resource`) takes the annotation's `name`; without one the member's
    name, and for a method starting with `set` and longer than three letters the rest through
    `StringUtils.uncapitalizeAsProperty` (`setURLResolver` stays `URLResolver`); any other
    method its own name. `autowireResource` resolves that name with `resolveBeanByName`, whatever
    the bean's type; only a default name no bean has goes by type. A static `@Resource` member or
    a `@Resource` method without exactly one parameter is an error. `AutowiredAnnotationBeanPostProcessor`
    handles `@Autowired` and jakarta's and javax's `@Inject`. `DefaultListableBeanFactory.doResolveDependency`
    first takes the bean named as the dependency (`DependencyDescriptor.getDependencyName`: the
    field's name, or the parameter's, which the platform's ant build keeps with `-parameters`)
    when it is of the type, an autowire candidate (a `@Qualifier` must match), not a fallback, and
    no other bean of the type is primary (`hasPrimaryConflict`); else the qualifier's value
    (`QualifierAnnotationAutowireCandidateResolver.getSuggestedName`). Among several beans of the
    type, `determineAutowireCandidate` takes the primary one first, then the one named as the
    dependency (or one of its aliases), then the qualifier's. Not followed here: a primary bean of
    the type that beats the name (needs 20.2's lookup), `<qualifier>` elements, `${…}` in a
    `@Resource` name.
  - Fixture: `WarrantyReminderJob` and `WarrantyPageController` (fixtures/README.md lists the
    cases). Tests: the reader on strings (9), the lenses on the fixture (navigation.test.ts) and
    over the protocol with the setting off at start, turned on and off again, and the refresh
    asked once per change (serverFeatures.test.ts); the extension test opens the job's lenses and
    turns the setting off.
  - The reference project (`packages/server/smoke/injectedBeans.smoke.ts`): 372 injections in
    154 files of its own code (src and web code), 367 lenses: bare `@Resource` fields 222 of 222,
    `@Resource` setters 123 of 127, `@Resource(name)` fields 20 of 20 and setters 2 of 2,
    `@Autowired` fields 0 of 1; the type check left none out. Its test folders: 56 of 56. The lens
    request on the file with the most injections (18): 1.9–3.6 ms the first time and 0.4–0.5 ms
    after, over three runs of five requests. The five without a lens look up by type (or name
    the application context).
  - The ant project, which injects with `@Autowired` (the same smoke, one run): 4,841 injections
    in 1,739 files of its own code, 3,506 lenses: `@Autowired` fields 1,454 of 2,734, with a
    `@Qualifier` 1,066 of 1,067, `@Resource(name)` fields 924 of 938, bare `@Resource` fields 58 of
    98, the 4 setters all. The type check left out 164 `@Autowired` fields that have a bean of
    their name; of 45 looked at, each was a field of one of the project's own interfaces named as a
    bean of the platform, whose class isn't of that interface: Spring injects another bean there,
    by type (20.2). The lens request on the file with the most injections (23): 6.3 ms the first
    time, 1.0–1.1 ms after.
  - `npm run check` again after the chunk: typecheck, lint and the 1,034 unit tests pass. Of four
    runs of the extension tests one passed whole; the others failed in "moves, inserts and removes
    a column" (ImpEx: its three `undo` change nothing) and once in "tags close as you type" (Red
    Hat XML), tests that type into the test window, on a machine in use. Both fail the same way on
    a copy of the commit before this chunk (one of three runs), so they aren't from it; the lens's
    test passed in every run.
  - Not tried: by hand in the Extension Development Host; the rules on a started server.

**20.2 The same lens by type, where no bean has the name** (1–2 days). Needs: 20.1, 19.2.
- Why: what 20.1 leaves: the `@Autowired` fields no bean is named after (a quarter of them on most
  projects, most of them on one) and the few `@Resource` ones.
- The candidates are the beans of the context and its parents that Spring would make (XML beans
  that are top-level and not abstract, scanned components, `@Bean` methods) whose class is the
  field's type or extends or implements it (`isClassOf` over `ClassMembersIndex.supertypesOf`).
  One: `Spring bean: <id>`. Several: the primary one when exactly one is primary, else
  `Spring beans: N`, all of them in a peek. None: no lens.
- No lens by type for a collection, an array, a map, `Optional`, `ObjectProvider` or `Provider`
  (Spring collects the beans of the element's type), nor for a type with type arguments: Spring
  matches those too (`Converter<ProductModel, ProductData>`), and the raw type alone would list
  every converter.
- The cost comes first: it needs the supertypes of every bean class of a context, and the
  projects have about 20,000 bean names. Reading the classes of the own beans alone took 0.96 s in
  19.12's profile (0.7 s of it removed since). Measure the lookup on both reference projects
  before deciding where it's built: not in the lens request and not while a project loads; in the
  background (`inBackground`), with the lenses by name answered meanwhile and the client asked to
  ask again once it's there (`workspace/codeLens/refresh`, when the client supports it). Whether
  it goes into the caches (a new `CACHE_FORMAT` then) is decided by the numbers.
- Done when: the lookup's time (three runs, a range) and its size are given for both reference
  projects, and a lens request never waits for it; the fixture has an interface one bean of
  another name implements, one that two implement, one with a primary bean, one whose only bean
  is in the web context, and a field of a collection; tested on the fixture and over the protocol;
  counted on the reference project: the fields 20.1 left, and of them one candidate, several,
  none.
- Outcome: `core/spring/beanTypes.ts`: `buildBeanTypeIndex` (a generator that yields every 50
  classes read) puts each bean definition a context registers itself (`SpringIndex.ownBeans`: the
  definition that wins each bean name, XML beans, scanned components and `@Bean` methods by their
  return type, and top-level XML beans without a name) under its class and every type above it,
  read through `ClassMembersIndex.supertypesReader` (a class file read for this keeps only its
  supertypes). `candidates(context, type)` walks the context and its parents, a parent's bean hidden
  when a context below registers its name again. Left out: abstract beans, a bean a factory method
  makes, one without a class, a `FactoryBean` (its bean is what `getObjectType` says; 50 and 96 of
  them on the two projects) and `autowire-candidate="false"`. `noTypeLookup` says which injections
  aren't looked up: `@Resource(name)`, a `@Qualifier`, an array, a collection, map, `Optional`,
  `Stream`, `ObjectFactory`, `ObjectProvider` or `Provider`, a type with type arguments, and a type
  `qualifiedTypes` can't qualify (no guess at a wildcard import's class). `injectedBeans` in
  `features/java.ts`: `@Resource` keeps the bean of its name whatever its type, and goes by type
  only for a default name no bean has; `@Autowired` and `@Inject` keep 20.1's bean of the name
  unless another bean of the type is primary; else `chooseByType`: the one primary bean, else the
  only one (`Spring bean: <id>`), else all of them, or all the primary ones (`Spring beans: N`, a
  peek through `hybris.showLocations`); a bean of the class being injected counts only when no
  other does. Read now: `primary="true"` and `autowire-candidate="false"` on XML beans (each
  definition its own), `@Primary` on a component and on a `@Bean` method, in sources and class
  files. That changes what the Spring, component and compiled caches hold: `CACHE_FORMAT` 16.
  - The rules, read with `javap` in Spring 6.2.19 (spring-beans): `findAutowireCandidates` takes
    `BeanFactoryUtils.beanNamesForTypeIncludingAncestors` (a parent's name only when the child
    doesn't have it, `containsLocalBean`), drops what `isAutowireCandidate` refuses, and counts a
    self reference only when nothing else is left. `determineAutowireCandidate`: the primary bean
    (`determinePrimaryCandidate`), then the one named as the dependency or with that name as an
    alias (`matchesBeanName`), then the qualifier's, then `@Priority`, then the only non-fallback
    one. `doResolveDependency` takes the bean of the dependency's name first unless another bean
    of the type is primary (`hasPrimaryConflict`). `AbstractBeanDefinition.overrideFrom` sets a
    child definition's `primary` and `autowireCandidate` from the child, not the parent.
    `CommonAnnotationBeanPostProcessor.autowireResource` goes by type only for a default name
    `containsBean` doesn't know.
  - Where it's built, from the numbers: on first need, not while loading. The first lens request
    on a Java file with an injection to look up by type answers by name, notes that it wanted the
    beans by type, and the server reads them with `inBackground` once the jars' classes are there
    (`takeBeanTypesAsked`, also asked at the end of `readCompiledInBackground`), then asks the
    client for the lenses again when it supports that. A lens request never waits for it. It is
    current while the Spring index, the class cache and the jars are the ones it was made from;
    a saved Java file of a class it read drops it; the next lens request reads it again. Not in the
    caches: the first read takes about a second once a session, a later one 35–67 ms, and the
    cache would have to follow every class file.
  - Measured with `packages/server/smoke/injectedBeans.smoke.ts`, three runs a project, three
    builds a run. The Gradle project: 9,427 bean definitions in 20 contexts, 9,576 classes read
    (30 unreadable); read as the server does it the first time 0.87–1.18 s, at once from cold class
    caches 0.85–0.92 s, again 34–44 ms; 27,026 entries, 2.1 MB on the heap, and 21.4 MB with what
    the class cache keeps of the first read. The ant project: 14,008 definitions in 36 contexts,
    12,796 classes (39 unreadable); 0.97–1.56 s the first time, 1.14–1.40 s at once from cold, 50–67
    ms again; 43,809 entries, 3.1 MB, 31.5 MB with the class cache (it was 45–57 MB on the two
    projects before the class cache kept only the supertypes of what it reads for this). The lens
    request on the file with the most injections, by type: 0.4–0.6 ms and 1.0–2.2 ms.
  - The Gradle project: of the 5 injections of its own code without a lens by name, 3 have several
    candidates (two strategies of one interface; eight beans of a library's client class), 1 none
    (the application context, which Spring gives without a bean), 1 isn't looked up (a converter
    with type arguments): 370 lenses. The ant project: of 1,335 without a lens by name, 1,279 have
    one candidate, 4 several, 20 none, 32 aren't looked up (14 `@Resource` names no bean has, 9
    lists, 6 types not qualified, 2 with type arguments, 1 `@Qualifier` without a bean of its
    name): 4,789 lenses, up from 3,506; its test folders 41 of 47. No lens by name changed for a
    primary bean on either project. Looked at: about twenty of the single candidates, each a field
    of one of the project's own interfaces or classes and the one bean of it under another name
    (checked in the XML for three: one bean named as its class, one replacing a platform bean's
    name with the project's class); the several (one field in four classes, two DAOs of its
    interface); the none: objects Spring registers without a bean definition here (the servlet
    request, the JMS listener registry, the application context, a namespace's handler adapter),
    a clock a factory method makes, and 11 fields of Backoffice code whose package a storefront's
    component scan covers: `contextOf` gives them that storefront's context instead of the
    Backoffice's (a 20.1 rule; the lens is missing, not wrong). Left for later.
  - Fixture: `WarrantyClaimService` and the beans of `WarrantyClaimHandler`, `WarrantyExporter`
    and `WarrantyLabeler` in `shopcore-spring.xml`; an `@Autowired WarrantyController` in
    `WarrantyPageController`; `WarrantyReminderJob`'s two fields without a lens by name have one
    by type now. Tests: `beanTypes.test.ts` (10: the candidates, parents, hiding, what's left out,
    the steps, the choice, a self reference, several primary, the primary conflict, `@Primary` in
    sources, `noTypeLookup`); the lenses on the fixture (navigation.test.ts); over the protocol, a
    request before the beans by type are read answering by name, the refresh asked once they are,
    and again after a Spring file changes (serverFeatures.test.ts); the extension test waits for
    the lenses by type.
  - `npm run check` again after the chunk: typecheck, lint and the 1,046 unit tests pass; of the
    extension tests one timed out, "items.xml is validated against the platform schema" (Red Hat
    XML, in a run of that suite that took 50 s instead of 20–36), and the suite alone then passed
    three times of three. The smoke once more on both projects: the same counts, the first read
    1.05 and 1.09 s.
  - Not tried: by hand in the Extension Development Host; the rules on a started server;
    `@Primary` read from a class file (no fixture class has it); `<qualifier>` elements, a class's
    own `@Qualifier`, `default-autowire-candidates`, `@Priority`, `@Fallback` and generic type
    arguments aren't followed.
