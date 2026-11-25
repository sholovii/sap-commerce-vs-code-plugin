# vscode-hybris

A VS Code extension for SAP Commerce (Hybris) projects: navigation, ImpEx and
FlexibleSearch support, validation and test running. Work in progress.

- [scope.md](scope.md): what we build and why
- [plan.md](plan.md): how we build it, chunk by chunk
- [docs/decisions](docs/decisions): decisions and their reasons

## What works so far

### Phase 1

- **`items.xml`**: go to definition, find references and hover for types, attributes,
  relation ends and enum values, across every loaded extension. The hover shows a type's
  attributes merged from all extensions.
- **Type search**: Ctrl+T, or **SAP Commerce: Find Type**.
- **SAP Commerce Extensions** view in the Explorer: loaded extensions by area, why each is
  loaded, key files and dependencies.
- **`localextensions.xml` and `extensioninfo.xml`**: go to an extension, completion of
  extension names, hover, and configuration problems in the Problems panel.
- **ImpEx and FlexibleSearch** (`.impex`, `.fxs`): syntax highlighting and snippets.
- **Schema validation and completion** for `items.xml`, `beans.xml`, `extensioninfo.xml`
  and `localextensions.xml`, when Red Hat XML is installed.
- **Read-only SAP code**: `bin/platform`, `bin/modules` and custom `gensrc` folders can't
  be edited by accident. **File: Set Active Editor Writeable in Session** unlocks a file.

### Phase 2

- **Model classes**: links between item and enum types in `items.xml` and their generated
  classes, both ways; getters and attribute constants go to the attribute.
- **`beans.xml`**: definition, references and hover; links to the generated DTO and back;
  DTO beans in Ctrl+T and **Find Type**.
- **Spring XML**: `class` goes to the Java source; `ref`, `parent`, alias and `depends-on`
  go to the bean that wins in that file's context (global, core or a web context); the
  hover shows the alias chain, what it replaces, and a warning when the winner isn't certain.
  References and completion of bean names; Spring beans in Ctrl+T.
- **Java**: a lens on classes used by Spring beans; `@Resource(name=…)` and `@Qualifier`
  go to the bean.
- **Diff and PR views**: all of the above also works there.
- **With Red Hat Java installed** (not tested yet): classes in jars through its symbols,
  and our links in its Java hovers.

### Phase 3

- **Tests in Test Explorer**: classes with SAP's test annotations in the `testsrc` folders
  of your own extensions, grouped by extension, with run buttons in the editor. Runs go
  through ant (`ant unittests`, `ant integrationtests`, …) filtered to what you picked; the
  results, failure messages and failing lines come from ant's JUnit report.
- **Attach Debugger to Server**: attaches Debugger for Java to `hybrisserver.sh debug`, on
  the port from `tomcat.debugjavaoptions`.

Ant's test targets don't compile, so build first (`ant all`), or turn on
`hybris.tests.buildFirst`. Set the JDK and anything else ant needs in the settings, for
example for a CCv2 project with a local configuration folder:

```json
{
  "hybris.tests.javaHome": "/path/to/jdk-21",
  "hybris.tests.environment": {
    "HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/core-customize/hybris/config/_local"
  }
}
```

Running tests is turned off until the workspace is trusted.

### Phase 4

- **ImpEx validation** in open files, saved or not: unknown types, attributes, macros and
  modifiers, invalid modifier values, `lang` on an attribute that isn't localized, unknown
  `$config-` keys, rows with more values than columns, values that the enum of their column
  doesn't have, and UPDATE or REMOVE without a unique column. Name case mismatches and unused macros show as hints.
- **Navigation**: header types, attributes (also inside references and macros) and
  `Type.` qualifiers go to `items.xml`; macros go to their definition, `$config-` keys to
  the properties file. Find references works on all of those and lists usages in the
  ImpEx files of your own extensions; find references in `items.xml` lists them too.
  Hovers for modes, types, attributes, modifiers, macros and `$config-` values.
- **Completion**: modes, types, attributes of the type in scope (inherited ones and
  relation ends included), modifiers and their values, macros, `$config-` keys, and enum
  values in data rows.
- **Format Document** aligns the `;` of each block.
- **SAP Commerce: Open Row as FlexibleSearch Query** (editor context menu): the query that
  finds the item of the data row under the cursor.

### Phase 5

- **FlexibleSearch** (`.fxs`, `.flexsearch`) and **Polyglot Query** (`.pgq`), saved or not:
  checks for unknown types, aliases and attributes, `[lang]` on an attribute that isn't
  localized, languages that aren't in `lang.packs`, and what Polyglot Query doesn't support.
- Go to definition, find references and hover for types, aliases, attributes and
  parameters; completion of types, aliases, attributes, languages and keywords.
- **Format Document** puts clauses on their own lines, lines up joins and indents
  subqueries.

### Phase 6 (so far)

- **items.xml checks** for your own extensions, in the Problems panel: unknown types, types
  from extensions that aren't required, types created twice or never, deployments (missing,
  reserved or shared typecodes and tables), attributes declared twice or changed without
  `redeclare`, mandatory attributes added to existing types without a default, naming case,
  deprecated persistence, and ordered or list relation ends.
- **beans.xml checks** for your own extensions: beans, properties and enum values declared
  twice, Java keywords as property names, unescaped `<` and `>`, the `java.lang.` prefix,
  and classes that exist nowhere.
- **Backoffice config** (`*-backoffice-config.xml`): go to definition, hover and completion
  for types and attribute paths in contexts, list views, editor areas, searches, explorer
  trees and wizards; unknown types and attributes, `merge-by` values, and a `parent` that
  isn't a supertype (or a loaded extension, for module merges) in the Problems panel.
- **Outline** of `items.xml` and `beans.xml` with type codes (and what they extend, their
  table), attributes and their types, relation ends, indexes, enum values, bean classes
  and properties. With Red Hat XML installed, its element-name outline steps aside for
  these files (the `xml.symbols.excluded` default).

- **Queries in Java code**: FlexibleSearch and Polyglot queries in string literals, text
  blocks and StringBuilders, also when joined with Model constants
  (`"SELECT {" + ProductModel.PK + "} FROM {" + ProductModel._TYPECODE + "}"`), are checked
  like `.fxs` files, with the same go to definition, find references, hover and completion
  inside the strings. Parts that can't be resolved, such as variables, turn off the checks
  that would depend on them.

## Development

Needs Node 22.13 or later.

```bash
npm install
```

| Command | What it does |
|---|---|
| `npm run build` | Bundle the extension and language server into `packages/client/dist` |
| `npm run watch` | Rebuild on change |
| `npm run typecheck` | Type-check all packages |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:extension` | Extension tests in a downloaded VS Code, on `fixtures/shop` and `fixtures/custom-only`, and once more with Red Hat XML installed (from the Marketplace, into `.vscode-test/`) |
| `npm run test:smoke` | The same tests on a real project (see below) |
| `npm run smoke` | Reports on a real project: extensions and why they're loaded, the type system, server startup with and without the cache, the ImpEx grammar, parser, formatter and checks on every `.impex` file, the ImpEx usage index, the FlexibleSearch parser, formatter and checks on the queries in Java and XML, and the queries rebuilt from Java code with Model constants |
| `npm run check` | Typecheck, lint, unit tests and extension tests (not the smoke runs) |

To try the extension, press F5 in VS Code and pick **Run extension (fixture)**, which
opens `fixtures/shop`. The
status bar shows **SAP Commerce** once the language server is up; click it to see what
the server found.

### Real project

`npm run smoke`, `npm run test:smoke` and the **Run extension (real project)** launch
configuration use a real SAP Commerce project (`npm run smoke` falls back to
`fixtures/shop` when none is set). Point `HYBRIS_SMOKE_PROJECT` at its folder (the one that contains
`hybris/`):

```bash
export HYBRIS_SMOKE_PROJECT=/path/to/project
```

To run one real test class through ant, write a `.code-workspace` file for the project
with the `hybris.tests` settings above (keep it outside the repo), then:

```bash
HYBRIS_SMOKE_ANT_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_TEST_CLASS=com.example.SomeTest npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-ant
```

To check discovery against the server, also point `HYBRIS_SMOKE_SERVER_LOG` at a
server console log (`hybris/log/tomcat/console-*.log`) from a run of that project.
`npm run smoke` then compares the loaded extensions and their order with the list the
server printed on startup.

Never commit SAP files or paths to real projects.

## Layout

```
packages/core/     project discovery, parsers, indexes (no VS Code imports)
packages/server/   language server
packages/client/   the VS Code extension (its package.json is the extension manifest)
fixtures/          synthetic SAP Commerce projects for tests
scripts/build.mjs  esbuild bundling
```
