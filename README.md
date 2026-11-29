# SAP Commerce for VS Code

**Find your way around an SAP Commerce (Hybris) project, and catch mistakes before the server
does.** Navigation, completion, checks and test running for `items.xml`, `beans.xml`, Spring
XML, ImpEx, FlexibleSearch, configuration properties, business processes, Backoffice files and
the Java around them.

It reads your project from its files: which extensions load and in what order, the merged type
system, the DTO beans, the Spring contexts. No running server, no hAC, nothing sent anywhere.
The same checks run on a command line for a pipeline, and the same indexes answer an agent's
questions as MCP tools.

![A hover on a type in items.xml: where it's created and extended, its supertypes, table and attributes](packages/client/images/screenshots/items-xml-hover.png)

Every feature, setting and command, and the known limitations, are in the user guide,
[packages/client/README.md](packages/client/README.md), which is also the extension's page in
VS Code. What each version added is in the [changelog](packages/client/CHANGELOG.md).

## What it does

### Know where things come from

Hover over any type, attribute, enum value, DTO, Spring bean or extension to see where it's
declared, which extensions extend it, and what it replaces. **Go to Definition** and **Find
References** work across extensions and into SAP's own files, and the **SAP Commerce
Extensions** view shows which extensions load and why. **Show Type Hierarchy** on a type's name
in items.xml, ImpEx, a query or Backoffice config shows its supertypes and subtypes as the
extensions merge them.

![The SAP Commerce Extensions view and the file icons in the Explorer](packages/client/images/screenshots/extensions-view.png)

![The Type Hierarchy view with the subtypes of GenericItem, each with the extension that creates it](packages/client/images/screenshots/type-hierarchy.png)

### ImpEx that knows your type system

- Completion for types, attributes, modifiers, enum values and macros.
- Validation of headers, values and macros as you type, with quick fixes.
- Formatting that lines up the columns, and commands that move, insert and remove a column with
  its values.
- Navigation from any column to its `items.xml`. Document ids (`&name`) go from a use to the row
  that defines them, and rename in the file. Translator and processor classes go to their
  source, and a job's `springId` to its Spring bean.
- Hovers: a value's names its column, and a trigger's cron expression reads in words.
- Script lines highlighted as Groovy, BeanShell or JavaScript.

![Completion of a Warranty's attributes in an ImpEx header](packages/client/images/screenshots/impex-completion.png)

![An unknown attribute in an ImpEx header, with "Change to 'years'" as the quick fix](packages/client/images/screenshots/impex-quick-fix.png)

### FlexibleSearch and Polyglot Query

In `.fxs` and `.pgq` files and in the queries in your Java and Groovy strings: completion, checks
of types and attributes, hovers and navigation; rename of table aliases; formatting in the
query files. In strings, a hint on a value joined into the query where a `?parameter` belongs.

![A hover on a type in a FlexibleSearch query](packages/client/images/screenshots/flexiblesearch-hover.png)

### Spring, the way SAP Commerce assembles it

References resolve in the right context (global, core, each web context, the Backoffice and its
modules), following aliases, imports (also from jars), component scans, Java configuration and
SAP's compiled classes. The hovers also show what the platform makes out of the beans:

- **Interceptors:** the hover of a type and of its Model class lists the interceptors that run
  for it, by kind and in the order they run, its supertypes' too.
- **Converters and populators:** a converter's hover lists its populators in the order they run,
  with what other extensions' `modifyPopulatorList` beans and merge directives add and take out.
  A populator's names the converters it's in.
- **Merge directives:** the hover of a list or map they change shows what it holds, in order,
  and which extension added what.
- **OCC field-level mappings:** a field goes to its property in `beans.xml` (a nested one to its
  type's DTO), has a hover and completes. Find References on a property lists the mappings that
  name it.

![A hover on a converter in Spring XML: its populators in the order they run, with the extension that added or took out each](packages/client/images/screenshots/spring-populators-hover.png)

Your own Spring files are checked: beans that don't exist, classes that aren't there, properties
without a setter, names defined twice, interceptors mapped to a type no extension declares,
mapping fields the DTO doesn't have, and beans that replace another extension's (or are replaced
by it) only by a load order no `requires-extension` sets. The quick fixes offer the closest
names.

![An unknown bean in Spring XML, with the closest bean name as the quick fix](packages/client/images/screenshots/spring-quick-fix.png)

### Configuration properties

From `Config.getParameter("…")`, `@Value("${…}")`, `${…}` in Spring XML or `$config-` in ImpEx,
**Go to Definition** goes to the value that wins, and the hover lists every file that sets the
key, in the order the platform reads them: `advanced.properties`, each extension's
`project.properties`, `local.properties` and the optional config folder. In the properties
files, **Find References** lists where a key is read, and `local.properties` completes the keys
the other files set. Keys set twice in one file and keys read that no file sets are reported.

### Type localization files

In `resources/localization/<extension>-locales_<language>.properties`, a key such as
`type.Product.code.name` goes to the type, attribute or enum value in `items.xml`, completes,
and its hover shows its value in every language found. In `items.xml`, a type's, attribute's or
enum value's hover shows its names, and **Find References** lists its keys. Keys that name
nothing, keys set twice and files the platform doesn't read are reported.

### Java

A Model class, enum or DTO used in your code goes to its `items.xml` or `beans.xml`, and classes
show the Spring beans they are. **Show Item Type Hierarchy** opens the Type Hierarchy view on
the item type of a Model class, next to Red Hat Java's own hierarchy of the class.

With Language Support for Java by Red Hat, **Set Up Java Navigation** gives it the project's
classpath, so Go to Definition reaches SAP's classes in jars (and, if you agree, downloads the
sources of libraries that open decompiled).

![A hover on ProductModel in Java code, showing the Product item type](packages/client/images/screenshots/java-model-hover.png)

### Business processes

Node names, transitions and action beans navigate and complete. Unknown nodes and beans, nodes
nothing leads to, and process files no Spring bean loads are reported. **Show Process Flow**
draws the process beside its editor (nodes, transitions, the start, `onError`, what nothing
leads to); a click on a box goes to the node, and the picture follows your edits.

![A hover on an action's bean in a business process: the component class and its context](packages/client/images/screenshots/business-process-hover.png)

![The flow of a business process beside its XML: actions, a wait, a split and its join, a script action, the ends and onError](packages/client/images/screenshots/process-flow.png)

### Backoffice

In `*-backoffice-config.xml`, type codes and attribute paths navigate, complete and are checked.
In widgets files, widget ids, `STUB_` ids, definitions and sockets go to where they're declared,
in SAP's files and jars too, with completion, an outline, and a check of ids no widgets file
declares. With XML by Red Hat, widgets files are validated against the schema in your
platform's cockpit jar.

### Tests and ant

Your extensions' JUnit 4 and 5 tests in the Test Explorer, run and debugged through ant as the
platform runs them (integration tests too); **Run Tests of Changed Classes** for the tests of
what your branch changed; **Go to Test or Class**; **Attach Debugger to Server**; and the common
ant targets as VS Code tasks, with compiler errors in the Problems view.

![The Test Explorer with a test class run through ant](packages/client/images/screenshots/test-explorer.png)

### Review what a branch does to the type system

**SAP Commerce: Review Type System Changes** compares the branch's `items.xml` files, uncommitted
changes included, with the base branch where the branch left it. It lists per extension the
types, attributes, relations, enum values and indexes added, changed and removed, each a link,
and says whether `ant updatesystem` is enough. What the update doesn't apply (a column it
doesn't alter, a renamed attribute's data left in the old column, a unique index on existing
rows) is in the Problems view on the changed line. It reads git, in a trusted workspace only.

![The review page beside items.xml: types added in core, an attribute removed and one whose type changed in shopcore, with what an update doesn't apply](packages/client/images/screenshots/type-system-review.png)

### The checks on a command line

`hybris-check`, a file inside the extension (`dist/hybris-check.js`), runs the same checks
without VS Code, for a pipeline:

```bash
node hybris-check.js path/to/repository
```

It reports what the Problems view shows with `hybris.checks.scope: customExtensions` and the
project's `.vscode/settings.json`, as text (`file:line:column`), JSON or SARIF, optionally only
for the files a branch changes. Its exit code says whether errors were found. A project with
184 extensions takes about 5 seconds.

### The project for an agent

`hybris-mcp` (`dist/hybris-mcp.js`) is an MCP server over stdio for Claude Code, VS Code's agent
mode or any MCP client: read-only tools that answer from the same indexes as the hovers.

- The loaded extensions, and why each one loads.
- A type or a DTO as the extensions merge them.
- The Spring bean a name means in a web context, with its alias chain and whether load order
  decides it.
- References, configuration properties and the project's problems.
- The problems of an ImpEx text or a query given as a string.

It keeps up with changed files by itself. The user guide says how to set it up.

### And more

Checks for `items.xml`, `beans.xml`, `localextensions.xml` and `extensioninfo.xml`. Each of the
112 checks can be turned off or given another severity. Also outlines and breadcrumbs, rename of
ImpEx macros and process nodes, read-only SAP code, file icons, and a walkthrough to get
started.

![The Get Started walkthrough](packages/client/images/screenshots/get-started.png)

## Get started

1. Build the package and install it into VS Code (Node 22.13 or later):

   ```bash
   npm install
   ```

   ```bash
   npm run package
   ```

   ```bash
   code --install-extension vscode-hybris.vsix
   ```

2. Open the folder that holds your SAP Commerce installation (the one with `hybris/`), or a
   CCv2 repository. The **SAP Commerce** item in the status bar shows what was found.
3. Optionally install **XML** and **Language Support for Java** by Red Hat; **SAP Commerce: Get
   Started** walks you through the rest.

It needs VS Code 1.101 or later. It's developed and tried on macOS; Linux and Windows haven't
been tried yet.

## Privacy

- The extension reads your project's files and sends nothing anywhere. The process flow view is
  drawn from the file and loads nothing from the network.
- In a trusted workspace it runs git, read-only and locally, for the review against the base
  branch and for **Run Tests of Changed Classes**.
- `hybris-check` reads the project the same way, writes only the report and an optional cache
  outside the project, and runs git only for `--changed`.
- `hybris-mcp` reads the project the same way too, writes nothing but an optional cache outside
  the project, runs no other program and opens no network connection. It answers the client that
  started it over stdin and stdout, and the texts it checks stay in memory. What that client
  does with the answers (an agent sends them to its language model) is up to the client.
- The one exception is **Download Library Sources**, which you start yourself: it asks Maven
  Central (or the mirror you configure) for the sources of open-source libraries.

The screenshots above are of the synthetic test project in `fixtures/shop`.

## How it was built

- [scope.md](scope.md): what we build and why.
- [plan.md](plan.md): how we build it, chunk by chunk, with what each chunk delivered and what
  wasn't tried.
- [docs/decisions](docs/decisions): decisions and their reasons (tooling and the XML parser,
  how extensions are discovered and ordered, Spring contexts and which bean wins, how the
  language server is put together, what `ant updatesystem` does with a changed type system).
- [docs/spikes/java-classpath.md](docs/spikes/java-classpath.md): whether Red Hat Java can load
  a SAP Commerce project from its Eclipse files.
- `docs/*.groovy`: three scripts for hAC's scripting console that print what a started server
  has (the interceptors of a type, the populators of a converter, what merge directives left in
  a list or map) in the form `npm run smoke` prints it from the files, to compare the two. They
  only read.
- [fixtures/README.md](fixtures/README.md): the synthetic projects the tests use, and the cases
  they cover.

## Development

Needs Node 22.13 or later.

```bash
npm install
```

| Command | What it does |
|---|---|
| `npm run build` | Bundle the extension, the language server, the command line (`hybris-check.js`) and the MCP server (`hybris-mcp.js`) into `packages/client/dist` |
| `npm run watch` | Rebuild on change |
| `npm run typecheck` | Type-check all packages |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:extension` | Extension tests in a downloaded VS Code, on `fixtures/shop` and `fixtures/custom-only`, and once more with Red Hat XML installed (from the Marketplace, into `.vscode-test/`) |
| `npm run test:smoke` | The same tests on a real project (see below) |
| `npm run smoke` | Reports on a real project: extensions and why they're loaded, the type system, startup and performance, and every parser and check (ImpEx, FlexibleSearch, queries in Java and Groovy, `items.xml`, `beans.xml`, Backoffice config and widgets) on all its files; `hybris-check` against what the server publishes; and the MCP server asked as an agent would (`HYBRIS_SMOKE_MCP_CONTEXT`, `HYBRIS_SMOKE_MCP_ALIAS`) |
| `npm run check` | Typecheck, lint, unit tests and extension tests (not the smoke runs) |
| `npm run package` | Build for production (whitespace and syntax minified, names kept so stack traces stay readable; no source maps) and package the extension as `vscode-hybris.vsix` |
| `npm run screenshots` | Take the README's screenshots again, of `fixtures/shop` only (macOS; a VS Code window opens for about a minute). Look at each one before committing |

To try the extension, press F5 in VS Code and pick **Run extension (fixture)**, which opens
`fixtures/shop`. The status bar shows **SAP Commerce** once the language server is up; click it
to see what the server found.

### Real project

`npm run smoke`, `npm run test:smoke` and the **Run extension (real project)** launch
configuration use a real SAP Commerce project (`npm run smoke` falls back to `fixtures/shop`
when none is set). Point `HYBRIS_SMOKE_PROJECT` at its folder (the one that contains `hybris/`):

```bash
export HYBRIS_SMOKE_PROJECT=/path/to/project
```

`npm run smoke` doesn't read VS Code's settings. For a project with an optional config folder,
set the variable the platform reads:

```bash
export HYBRIS_OPT_CONFIG_DIR=/path/to/project/core-customize/hybris/config/_local
```

To run one real test class through ant, write a `.code-workspace` file for the project with the
`hybris.tests` settings it needs (`hybris.tests.javaHome`, `hybris.tests.environment`; see the
user guide's Settings), outside the repo, then:

```bash
HYBRIS_SMOKE_ANT_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_TEST_CLASS=com.example.SomeTest npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-ant
```

To debug one real test class through ant (the debug profile, with Debugger for Java and Red Hat
Java already in `.vscode-test/extensions`; nothing is installed), write a `.code-workspace` with
the project's folder and `hybris.tests.javaHome`, outside the repo, and name a class and a line a
test method runs. It sets a breakpoint there, waits for the debug session to stop at it,
continues, and checks the result in the Test Explorer. Use a copy of a project you may run ant
in, and a test that needs only the database (an integration test needs the junit tenant:
`ant yunitinit`).

```bash
HYBRIS_SMOKE_DEBUG_WORKSPACE=/path/to/copy.code-workspace HYBRIS_SMOKE_DEBUG_TEST='{"className":"com.example.SomeIntegrationTest","kind":"integration","file":"/path/to/SomeIntegrationTest.java","line":42}' npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-debug
```

`HYBRIS_SMOKE_PROJECT=… npm run smoke` also shows what **Run Tests of Changed Classes** picks
on the project's branch (`packages/server/smoke/changedTests.smoke.ts`; `BASE=branch` names the
base).

To check Java navigation through Red Hat Java (installed into `.vscode-test` with Test Runner
for Java), write a `.code-workspace` for the project with only its folder and
`hybris.tests.javaHome`, then run twice: first the setup command, which writes its settings
into that file, then the checks on a fresh Java import. The variables are described in
`packages/client/test/javaNavigation.test.ts`.

```bash
HYBRIS_SMOKE_JAVA_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_JAVA_SETUP=1 npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-java
```

```bash
rm -rf .vscode-test/user-data/User/workspaceStorage/*/redhat.java
```

```bash
HYBRIS_SMOKE_JAVA_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_JAVA_PROBES='[{"file":"/path/to/Some.java","symbols":["FlexibleSearchService"]}]' npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-java
```

To check discovery against the server, also point `HYBRIS_SMOKE_SERVER_LOG` at a server console
log (`hybris/log/tomcat/console-*.log`) from a run of that project. `npm run smoke` then
compares the loaded extensions and their order with the list the server printed on startup.

To compare what Spring assembles with a started server, run a script of `docs/*.groovy` in its
hAC scripting console and the smoke test it names for the same types or beans, and diff the two.

Never commit SAP files, or names and paths of real projects.

## Layout

```
packages/core/     project discovery, parsers, indexes (no VS Code imports)
packages/server/   the language server; src/cli is hybris-check, src/mcp is hybris-mcp
packages/*/smoke/  the reports of `npm run smoke` on a real project
packages/client/   the VS Code extension (its package.json is the extension manifest,
                   its README.md the user guide)
fixtures/          synthetic SAP Commerce projects for tests
docs/              decisions, a spike, and the scripts for a started server
scripts/           build.mjs (esbuild bundling), window-id.js (for the screenshots)
```
