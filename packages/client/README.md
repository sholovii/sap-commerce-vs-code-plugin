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
  - **Language Support for Java** by Red Hat: classes in jars, and links in its Java hovers.
  - **Debugger for Java**: for **Attach Debugger to Server**.

## Features

### Project

- **SAP Commerce Extensions** view in the Explorer: the loaded extensions by area (custom,
  modules, platform), why each one loads, its key files and dependencies.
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
  added to existing types without a default, naming case, deprecated persistence, ordered
  or list relation ends.
- Model classes: links between types in `items.xml` and their generated classes, both ways.
- `beans.xml`: definition, references, hover and outline; links to the generated DTO; checks
  for duplicates, Java keywords, unescaped `<` and `>`, the `java.lang.` prefix and classes
  that exist nowhere.
- **Ctrl+T** (workspace symbols) and **SAP Commerce: Find Type** find item types and DTO beans.

### Spring

- `class` goes to the Java source; `ref`, `parent`, aliases and `depends-on` go to the bean
  that wins in that file's context (global, core or a web context). The hover shows the
  alias chain, what a bean replaces, and when the winner isn't certain.
- In Java: a lens on classes used by Spring beans; `@Resource(name = …)` and `@Qualifier`
  go to the bean.

### ImpEx

- Highlighting, snippets, and **Format Document** to line up the columns of each block.
- Checks: unknown types, attributes, macros and modifiers, invalid modifier values, `lang` on
  an attribute that isn't localized, unknown `$config-` keys, rows with more values than
  columns, values that the enum of their column doesn't have, and UPDATE or REMOVE without
  a unique column.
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
| `hybris.tests.javaHome` | empty | JDK that runs ant (for example a JDK 21 for 2211-jdk21). Empty uses `JAVA_HOME` from VS Code's environment. `${workspaceFolder}` is replaced. |
| `hybris.tests.environment` | `{}` | Extra environment variables for ant, for example `{"HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/core-customize/hybris/config/_local"}`. |
| `hybris.tests.antArguments` | `[]` | Extra arguments for every ant test run, for example `-Dtestclasses.suppress.junit.tenant=true`. |
| `hybris.tests.buildFirst` | `false` | Run `ant build` before the tests. Ant's test targets don't compile, so without it, build yourself after changing code. |

The extension also sets defaults for two settings of others:

- `files.readonlyInclude`: the SAP and generated folders above. VS Code replaces an object
  setting rather than merging it, so if you set your own value, the extension offers to add
  its folders to it.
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

Click **SAP Commerce** in the status bar to see what was found.

## Known limitations

- Not tried on Windows yet. Paths, drive letters and the ant command (`setantenv.bat`,
  `ant.bat`) are handled, but haven't been run there.
- Ant's test targets don't compile; build first, or turn on `hybris.tests.buildFirst`.
- Queries built in Java from variables are checked only where they're known.
- The parts that work through Red Hat's Java extension (classes in jars, links in its
  hovers) are less tested than the rest.
