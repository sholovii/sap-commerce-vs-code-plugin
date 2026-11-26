# vscode-hybris

Navigation, language support, checks and test running for SAP Commerce (Hybris) projects in
VS Code. Made for finding your way around a project and for reviewing changes to it.

It reads the project from its files: which extensions load and in what order, the merged
type system, DTO beans, Spring contexts. It works offline, sends nothing anywhere, and needs
no running server. hAC and CCv2 features are out of scope on purpose.

## Requirements

- VS Code 1.101 or later.
- A workspace with an SAP Commerce installation: `hybris/bin/platform` with
  `hybris/config/localextensions.xml`, a CCv2 repository (`core-customize/hybris/...`), or
  only the custom extensions and the configuration. Without the platform on disk, checks
  that need SAP's types turn themselves down.
- Optional, and used when installed:
  - **XML** by Red Hat: schema validation and completion for `items.xml`, `beans.xml`,
    `extensioninfo.xml` and `localextensions.xml`.
  - **Language Support for Java** by Red Hat: Java navigation into SAP's classes in jars
    (after **SAP Commerce: Set Up Java Navigation**), and links in its Java hovers.
  - **Test Runner for Java**: runs unit tests on that classpath, from the editor.
  - **Debugger for Java**: for **Attach Debugger to Server**.

## Features

### Project

- **SAP Commerce Extensions** view in the Explorer: the loaded extensions by area (custom,
  modules, platform), why each one loads, its key files and dependencies. Extensions are
  found as SAP's build finds them, also through linked folders (a `bin/custom` that links to
  the extensions elsewhere).
- `localextensions.xml` and `extensioninfo.xml`: go to an extension, hover, completion of
  extension names, and configuration problems in the Problems panel.
- **Read-only SAP code**: `bin/platform`, `bin/modules` and generated `gensrc` folders can't
  be edited by accident. **File: Set Active Editor Writeable in Session** unlocks a file.
- Diff and PR views: navigation works there too.

### Type system

- `items.xml`: go to definition, find references and hover for types, attributes, relation
  ends and enum values across all loaded extensions; the hover shows a type's attributes
  merged from every extension. An outline that names types, attributes, relations, indexes
  and enum values.
- Checks for your own extensions: unknown types, types from extensions that aren't required,
  types created twice or never, deployments (missing, reserved or shared typecodes and
  tables), attributes declared twice or changed without `redeclare`, mandatory attributes
  added to existing types without a default, naming case, deprecated persistence and
  dynamic attributes left to the Jalo class (no attribute handler), ordered or list
  relation ends. Typecodes below 10000 are fine in SAP's own extensions that ship as source
  for `bin/custom`, such as the Cloud Hot Folder ones.
- Model classes: links between types in `items.xml` and their generated classes, both ways.
- `beans.xml`: definition, references, hover and outline; links to the generated DTO; checks
  for duplicates, Java keywords, unescaped `<` and `>`, the `java.lang.` prefix and classes
  that exist nowhere.
- **Ctrl+T** (workspace symbols) and **SAP Commerce: Find Type** find item types and DTO beans.

### Spring

- `class` goes to the Java source; `ref`, `parent`, aliases and `depends-on` go to the bean
  that wins in that file's context (global, core or a web context). The hover shows the
  alias chain, what a bean replaces, and when the winner isn't certain. A `-spring.xml` that
  none of these contexts reads (a test context, a Backoffice widget context) resolves in the
  core context and in the file itself.
- In Java: a lens on classes used by Spring beans; `@Resource(name = …)` and `@Qualifier`
  go to the bean, in the web context for a web module's code and for an addon's web code
  (the context of the storefront it's installed in).

### ImpEx

- Highlighting, snippets, and **Format Document** to line up the columns of each block.
- Checks: unknown types, attributes, macros and modifiers, invalid modifier values, `lang` on
  an attribute that isn't localized, unknown `$config-` keys, rows with more values than
  columns, values that the enum of their column doesn't have, UPDATE or REMOVE without a
  unique column, and a `$START_USERRIGHTS` that is never ended (SAP then imports none of
  its rights and reads the rows below as rights too). As in SAP's ImpEx, a header column may
  name an attribute that only subtypes have, and a file of rows only (the data of another
  file's `impex.includeExternalData`) needs no header.
- Go to definition, find references and hover for types, attributes (also through
  references and macros), macros and `$config-` keys; find references in `items.xml` lists
  ImpEx usages too.
- Completion of modes, types, attributes, modifiers and their values, macros, `$config-`
  keys and enum values.
- **SAP Commerce: Open Row as FlexibleSearch Query** (editor context menu): the query that
  finds the item of the data row under the cursor.

### FlexibleSearch and Polyglot Query

- `.fxs`, `.flexsearch` and `.pgq` files, saved or not: highlighting, snippets, formatting,
  checks (unknown types, aliases and attributes, `[lang]` on attributes that aren't
  localized, languages not in `lang.packs`, what Polyglot Query doesn't support), go to
  definition, find references, hover and completion.
- **Queries in Java code**: string literals, text blocks and StringBuilders, also joined with
  Model constants (`"SELECT {" + ProductModel.PK + "} FROM {" + ProductModel._TYPECODE + "}"`),
  get the same checks, navigation and completion. Parts that can't be resolved, such as
  variables, turn off the checks that would depend on them.

### Backoffice

- `*-backoffice-config.xml`: go to definition, hover and completion for type codes and
  attribute paths in contexts, list views, editor areas, searches, explorer trees and
  wizards. Checks for unknown types and attributes, `merge-by` values, and a `parent` that
  isn't a supertype (or a loaded extension, for module merges).

### Java navigation into SAP's classes

**SAP Commerce: Set Up Java Navigation** gives Language Support for Java by Red Hat the
project's classpath, so go to definition, hover and find references in Java reach SAP's
classes in jars, with their sources where SAP ships them, also from a `class` in Spring XML:

- the source folders of your extensions (`src`, `testsrc`, `gensrc`, `web/src`, …), and SAP's
  web code that ant compiles into each storefront (`commonweb/src`, addons'
  `acceleratoraddon/web/src`), which SAP ships as sources only;
- the jars of the platform and of the loaded extensions, one version per library (the first
  in load order, as in SAP's own class loader), and `models.jar` with the generated Model
  sources;
- the compiled classes of SAP's module extensions, packed into jars in this extension's
  storage (Red Hat Java takes only jars). The project isn't changed.

It asks first, then writes these workspace settings: `java.project.sourcePaths`,
`java.project.referencedLibraries`, `java.import.exclusions` (adds `**/hybris/**`, so SAP's
Eclipse projects in `hybris/bin` and `hybris/config` aren't imported), Gradle and Maven import
turned off, SAP's media store (`sys_<tenant>` folders) and `.log` files added to
`java.project.resourceFilters` (it matches names only, so `data` and `log` themselves can't be
listed: Java packages have those names), `java.server.launchMode` set to `Standard`, and at least 4 GB in
`java.jdt.ls.vmargs` (2 GB runs out on a large project). If it finds a JDK of the Java version
the platform is built for (from `bin/platform/build.number`: 11 for 2011 and 2105, 17 for 2205
and 2211, 21 for `2211-jdk21`), it makes it
the default in `java.configuration.runtimes`: it looks at `hybris.tests.javaHome`, the runtimes
Red Hat Java already has, and `JAVA_HOME`. Otherwise Red Hat Java compiles with the Java it runs
on, which is newer than SAP's libraries support (Mockito can't mock classes there). Then it
offers to restart Red Hat Java. When the loaded extensions or SAP's classes change, it offers to update the settings.

With Test Runner for Java installed, it also adds a configuration named **SAP Commerce unit
tests** to `java.test.config`: unit tests run in the platform folder, as ant runs them, with
the `resources` folders of your extensions on the classpath. Your own configurations are
kept. Integration tests need a started platform with the junit tenant: run those from this
extension's tests in the Test Explorer (through ant).

On a project with 184 extensions: the settings take 1–3 s (packing 99 module jars the first
time), definitions into SAP's jars resolve within about a minute of a clean import, and the
Java server uses 1.5–3 GB of memory.

### Tests and debugging

- **Test Explorer**: the test classes of your own extensions (`@UnitTest`,
  `@IntegrationTest`, …), grouped by extension, with run buttons in the editor. Runs go
  through ant (`ant unittests`, `ant integrationtests`, …), filtered to what you picked;
  results, failure messages and failing lines come from ant's JUnit report. Running tests
  is turned off until the workspace is trusted.
- **SAP Commerce: Attach Debugger to Server** attaches Debugger for Java to
  `hybrisserver.sh debug`, on the port from `tomcat.debugjavaoptions`.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `hybris.tests.javaHome` | empty | JDK that runs ant (for example a JDK 21 for 2211-jdk21), also given to Red Hat Java by **Set Up Java Navigation**. Empty uses `JAVA_HOME` from VS Code's environment. `${workspaceFolder}` is replaced. |
| `hybris.tests.environment` | `{}` | Extra environment variables for ant, for example `{"HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/core-customize/hybris/config/_local"}`. |
| `hybris.tests.antArguments` | `[]` | Extra arguments for every ant test run, for example `-Dtestclasses.suppress.junit.tenant=true`. |
| `hybris.tests.buildFirst` | `false` | Run `ant build` before the tests. Ant's test targets don't compile, so without it, build yourself after changing code. |

The extension also sets defaults for settings of others. Your own values of these add to
them; set a pattern to `false` to turn it off.

- `files.readonlyInclude`: the SAP and generated folders above.
- `search.exclude` and `files.watcherExclude`: `hybris/data`, `hybris/log` and `hybris/temp`,
  which hold the media store, databases, Solr indexes, logs and build output, never sources.
  On a used system the media store alone can hold millions of files.
- `xml.symbols.excluded`: `**/*-items.xml` and `**/*-beans.xml`, so that Red Hat XML's
  element outline gives way to this extension's for those files.

A CCv2 project with a local configuration folder, for example:

```json
{
  "hybris.tests.javaHome": "/path/to/jdk-21",
  "hybris.tests.environment": {
    "HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/core-customize/hybris/config/_local"
  }
}
```

## Commands

| Command | What it does |
|---|---|
| SAP Commerce: Find Type | Pick an item type or DTO bean and open its declaration |
| SAP Commerce: Refresh Extensions | Read the extension list again |
| SAP Commerce: Show Language Server Info | What the language server found |
| SAP Commerce: Attach Debugger to Server | Attach to a server started in debug mode |
| SAP Commerce: Open Row as FlexibleSearch Query | In an ImpEx file: the query for the row under the cursor |
| SAP Commerce: Set Up Java Navigation | Give Red Hat Java the project's classpath, so SAP's classes in jars resolve |

Click **SAP Commerce** in the status bar to see what was found.

## Known limitations

- Not tried on Windows yet. Paths, drive letters and the ant command (`setantenv.bat`,
  `ant.bat`) are handled, but haven't been run there.
- Ant's test targets don't compile; build first, or turn on `hybris.tests.buildFirst`.
- Queries built in Java from variables are checked only where they're known.
- Spring beans that only component scanning declares (`@Component("name")` on a class) aren't
  known, so `@Resource` names of those don't resolve.
- Java navigation covers one SAP Commerce installation per workspace, and source folders
  inside the workspace folder only. The settings hold absolute paths (the packed jars are in
  this extension's storage), so they belong to your machine: don't commit them.
