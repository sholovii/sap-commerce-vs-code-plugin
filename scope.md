# VS Code extension for SAP Commerce: scope

Status: agreed scope, all of it built: the first plan (phases 0–18 in plan.md) and the second
round agreed on 2026-11-27 (phase 19; see "Second round" below). What wasn't tried is in
plan.md's status line. Last updated 2026-11-29.

## Goal

Make SAP Commerce (Hybris) projects easy to navigate and review in VS Code, with
language support for ImpEx and FlexibleSearch, and a good way to run tests.

The reference is EPAM's IntelliJ plugin
([epam/sap-commerce-intellij-idea-plugin](https://github.com/epam/sap-commerce-intellij-idea-plugin),
about 237K lines of Kotlin/Java). We take a focused subset, not feature parity.

Three pillars:

1. **Navigation**: go to definition, Model and DTO classes, Spring beans to classes and back.
2. **Language support and validation**: ImpEx, FlexibleSearch, Polyglot Query, XML config files.
3. **Test running**: unit and integration tests from VS Code.

The second round added a fourth: the same checks and indexes **without VS Code**, as a command
line for pipelines and as MCP tools for agents.

Guiding rule: everything except test running works from files on disk. No build,
no running server, and no Java language server is required. That keeps the
extension useful for quick code reviews.

SAP's own code (the platform and every out-of-the-box extension) is read-only in the
editor, so it can be browsed but not changed by accident.

## Out of scope

- Anything that talks to a running server through hAC: running ImpEx, FlexibleSearch
  or Groovy, the loggers panel, Solr console, bind parameter prompts, generated SQL
  and restriction views.
- CCv2 Cloud Portal: builds, deployments, endpoints, backups, `manifest.json` checks.
- Project import that replaces the Java extension's own project model.
- Diagrams of the type system and of extension dependencies. (A flow preview of business
  processes was taken back in on 2026-11-27: plan chunk 19.10.)
- IntelliJ-only integrations: JRebel, Kotlin, Ant, Copyright, Angular, JSP, welcome screen.
  JSP and tag files were asked about again on 2026-11-27 and stay out for now, though one
  reference project has about 1,560 of them.
- Publishing to the Marketplace. Releases are local VSIX files. (The repository was local only
  at first; it has a remote on GitHub since the second round.)

## Other extensions we build on

| Extension | Dependency | What we use it for |
|---|---|---|
| Red Hat XML (`redhat.vscode-xml`) | Optional | Schema checks, completion and hover from the platform XSDs for `items.xml`, `beans.xml`, `extensioninfo.xml` and `localextensions.xml`, and for Backoffice widgets files from the schema in the cockpit jar (Backoffice config isn't hooked up) |
| Red Hat Java (`redhat.java`) | Optional | Java navigation, opening classes from jars, classpath, test detection, extra links in Java hovers (through its extension API) |
| Test Runner for Java (`vscjava.vscode-java-test`) | Optional | Test Explorer UI, run and debug single methods. We supply `java.test.config` (`vmArgs`, `classPaths`, `workingDirectory`, `env`) |
| Debugger for Java (`vscjava.vscode-java-debug`) | Optional, comes with Test Runner | Debugging tests and attaching to a running server |

Not used: Spring Boot Tools (`vmware.vscode-spring-boot`). Its Spring XML support is
off by default, only scans `src/main`, and doesn't know Hybris alias overriding by
extension load order or the separate core and web contexts.

Java-related features have a text-based fallback (naming conventions and file
lookups), so they work without the Java extension. When the Java extension is
installed and ready, they use it for better results.

## Features and estimates

Estimates are focused dev-days for one developer who knows TypeScript and SAP
Commerce, with no buffer. Plan 20–30% extra overall.

### 0. Foundation: 19–24 days

| Feature | What's included | Days |
|---|---|---|
| Extension skeleton | VS Code extension plus a language server, build, CI, tests against a small synthetic Hybris project | 3–4 |
| Project discovery | `localextensions.xml` (including path autoload and `${HYBRIS_BIN_DIR}`), each `extensioninfo.xml`, dependency graph, load order | 3–4 |
| Type index | Every `*-items.xml`: types, attributes, inheritance, relations, enums, collections, maps. Updates on change, cached on disk | 6–8 |
| Bean index | Every `*-beans.xml`: beans, enums, properties, `extends` | 2 |
| Spring bean index | Every `*-spring.xml`: beans, aliases, `parent`, `class`. Works out which bean an alias points to by extension load order. Core and web contexts kept separate | 3–4 |
| Java file finder | Fully qualified name → file across `src`, `testsrc`, `web/src`, `bootstrap/gensrc` | 1 |
| Schema hookup | Platform XSDs connected to Red Hat XML | 1 |

### 1. Navigation: 23–33 days

| Feature | What's included | Days |
|---|---|---|
| Search | Types, DTO beans and Spring beans, from a search picker and workspace symbols | 1–2 |
| `items.xml` navigation and hover | `extends`, attribute types, relation ends, enums. Hover shows a type's attributes merged from every extension | 3–4 |
| `items.xml` ↔ Model class | Type → `ProductModel`, attribute → getter and back, with "Go to Model" links in the editor | 3–4 |
| `beans.xml` ↔ generated DTO | Bean → generated class and back, plus navigation inside `beans.xml` | 2–3 |
| Spring navigation | `class` → Java file (including classes in jars when the Java extension is running); `ref`, `parent`, alias → declaration; which bean wins for an alias; Java class → where it's declared as a bean; `@Resource(name=…)` → bean | 4–6 |
| Links in Java hovers | "Open in items.xml" on Model classes, "Show bean declarations" on classes. Needs the Java extension | 1 |
| ImpEx go to definition, find usages | Types and attributes → `items.xml`, macros → declaration, usages across all ImpEx files | 4–5 |
| `localextensions.xml` and `extensioninfo.xml` | Navigation, extension name completion, unknown and duplicate extension checks | 2–3 |
| Extensions tree view | Custom vs platform extensions, dependencies, quick open of key files | 2–3 |
| Diff and PR views | All of the above also works in diff editors and GitHub PR views, using the local checkout's index | 1–2 |

Jumps to Model and DTO classes need `ant all` or `ant build` to have run once, because
those classes are generated into `bootstrap/gensrc`.

### 1a. Read-only SAP code: 1–2 days

| Feature | What's included | Days |
|---|---|---|
| Standard locations | The extension sets a default for VS Code's built-in `files.readonlyInclude` covering `hybris/bin/platform` and `hybris/bin/modules` (and the older `hybris/bin/ext-*` folders). Nothing is written to the project's settings. Editors show these files as read-only, they can't be saved, and the Explorer shows a lock | 0.5–1 |
| Generated code | `gensrc` folders in custom extensions are read-only too, through the same default, since every build overwrites them. (Out-of-the-box extensions in other locations were dropped: nothing tells them apart from project code.) | 0.5–1 |

- To change one file anyway, use VS Code's own **File: Set Active Editor Writeable in
  Session** command. To turn the protection off for a folder, add it to
  `files.readonlyExclude`.
- When a project or user sets `files.readonlyInclude` itself, VS Code merges that value
  with the default, so the SAP folders stay read-only unless a pattern is set to `false`.

### 2. Language support and validation: 54–71 days

| Feature | What's included | Days |
|---|---|---|
| ImpEx highlighting and snippets | Syntax colouring and snippets | 2 |
| ImpEx parser | Header modes, nested references like `catalogVersion(catalog(id),version)`, modifiers, macros including `$config-`, quoted and multi-line values, Groovy/BeanShell lines, user rights sections | 6–8 |
| ImpEx formatter | Column alignment per block | 3–4 |
| ImpEx completion | Modes, types, attributes (inherited and from relations), modifiers and their values, macros, enum values | 4–5 |
| ImpEx validation | About 20 of the IntelliJ plugin's 34 checks: unknown type, attribute, macro or modifier; invalid modifier values; unused macro; `lang` on a non-localized attribute; unknown config property; wrong column count; missing unique key; case mismatch | 6–8 |
| ImpEx row to FlexibleSearch | Builds a query from the current data row | 1–2 |
| FlexibleSearch parser | Clauses, joins, `{{subqueries}}`, `?params` | 4–5 |
| FlexibleSearch highlighting and formatter | Syntax colouring and formatting | 2–3 |
| FlexibleSearch completion and validation | Unknown type, attribute or alias; localized marker on a non-localized attribute; unsupported language; colon separator | 4–5 |
| Polyglot Query | Parser, highlighting, completion, validation, reusing the FlexibleSearch parts | 3–4 |
| Queries in Java strings | Completion and errors inside Java string literals, including ones joined with `ProductModel._TYPECODE` | 6–8 |
| `items.xml` checks | About 15 of the IntelliJ plugin's ~40: missing deployment table, duplicate typecode, mandatory without initial or default value, naming case, `jalo`/`cmp` persistence, ordered or list "many" side, unknown type references | 5–7 |
| `beans.xml` checks | The IntelliJ plugin's 10 checks | 2 |
| Backoffice (Cockpit NG) config, partial | Type and attribute references, `merge-by` and `parent` checks. Full widget and editor validation (20+ days) is out of scope | 6–8 |

### 3. Test running: 18–25 days

Tests show in VS Code's Test Explorer and as run buttons in the editor.

| Feature | What's included | Days |
|---|---|---|
| Spike | Can the Java extension load the project from the Eclipse project files SAP Commerce extensions usually ship, fast enough on a real codebase, without its compile output clashing with ant's? | 2–3 |
| Fast route: Test Runner for Java | Make the Java extension load the right extensions with a correct classpath. Test settings for unit and integration tests (platform VM arguments, working directory, junit tenant). Fast runs, single methods, debugging | 8–12 |
| Fallback route: ant | Our own test discovery grouped by extension and SAP test annotations (`@UnitTest`, `@IntegrationTest`, …). Runs through `ant unittests` / `ant integrationtests` filtered by extension and package; results from the JUnit XML reports. Always works, but slow (each run starts ant), whole classes only, no debugging | 7–9 |
| Attach to running server | Ready-made debug configuration for a server started in debug mode | 0.5–1 |

If the spike succeeds, ordinary Java go to definition and find references also start
working across the project, which helps navigation as much as tests. If it fails, the
fast route is dropped and the ant route stays.

**Result (2026-11-25):** the Eclipse project files can't be used as they are (see
[docs/spikes/java-classpath.md](docs/spikes/java-classpath.md)), so the ant route was built.
Most projects build with ant anyway; Gradle is optional. The fast route stays possible with a
classpath generated by the extension instead (plan chunk 6.8).

### 4. Hardening and release: 5–8 days

Speed on a project with hundreds of extensions, Windows paths, docs, local VSIX packaging.

### 5. Second round (agreed 2026-11-27): 35–52 days

What was added between the first agreement and this round (business processes, more of Spring,
checks for Spring XML, settings, VS Code's own features) is in plan.md, phases 8–18. This round
is plan phase 19, and it is built: each chunk's Outcome in plan.md says what was delivered and
what wasn't tried. The guiding rule held: everything works from the files on disk. (The review
of type system changes and the tests of changed classes also read git, locally.)

| Feature | What's included | Days |
|---|---|---|
| Configuration properties | Go to definition from `Config.getParameter`, `@Value` and `${…}` in Spring XML; the value that wins and the files that define it; find references; completion in `local.properties` | 3–5 |
| What Spring assembles | A type's interceptors; a converter's populators in the order they run, with what other extensions add; merged lists and maps | 4–6 |
| Review of type system changes | `items.xml` against the base branch: what `ant updatesystem` won't apply, or what leaves data behind; a summary of the branch | 4–6 |
| ImpEx, deeper | Document ids (`&name`); translator and decorator classes and `springId` bean names; highlighted script lines; a hover on values and column commands | 4–6 |
| Type localization files | `*-locales_*.properties`: navigation, completion, unknown keys | 2–3 |
| Without VS Code | The checks on a command line for pipelines; the indexes as read-only MCP tools for agents. Both read files only: no hAC | 5–7 |
| OCC field-level mappings | Fields of `FieldSetLevelMapping` beans against the DTO in `beans.xml` | 2–3 |
| Tests | JUnit 5 through ant, a debug profile for ant runs, the tests of changed classes, class to test and back | 2–4 |
| Small additions | Type Hierarchy for item types, queries in Groovy scripts, rename of FlexibleSearch aliases, a hint for a literal where a parameter belongs, Spring references to extensions that aren't required | 5–6.5 |
| Business process flow preview | A view of a process's nodes and transitions beside its XML (was out of scope as a diagram) | 1.5–2 |
| Backoffice `widgets.xml` | Widget ids in connections and extensions, the schema, one check (the "partial" Backoffice support, one file further) | 2–3 |

## Totals and releases

| Release | Contents | Dev-days |
|---|---|---|
| 1. Navigation and tests | Foundation, navigation except the ImpEx parts, read-only SAP code, test spike plus one runner, ImpEx and FlexibleSearch highlighting | 51–72 |
| 2. ImpEx and FlexibleSearch | Parsers, formatters, completion, validation, ImpEx go to definition and find usages, Polyglot Query, row to FlexibleSearch | 36–48 |
| 3. Deeper checks and hardening | `items.xml` and `beans.xml` checks, Backoffice config, queries in Java strings, the second test runner if still wanted, final hardening | 31–45 |
| **Everything** | | **about 120–160 (6–8 months for one person)** |

These are the first plan's totals. The second round adds 35–52 days; plan.md's status table has
the running total with the phases added in between.

First to cut if time runs short: Backoffice config validation (6–8 days) and queries in
Java strings (6–8 days). They matter least for navigation and reviews.

## Risks

- **Java classpath.** None of the official Java extensions understand an SAP Commerce
  project. The spike decides whether fast tests and real Java navigation work.
- **Java language server weight.** Loading hundreds of extensions can take minutes and
  several GB of memory, so the Java extension stays optional.
- **Text-based Java features are approximate.** They don't understand imports or real
  types. Jumps into SAP's own classes need sources on disk unless the Java extension is
  running.
- **ImpEx parser edge cases** only show up on real projects.
- **Testing needs a real SAP Commerce installation** on the developer's machine. SAP's
  code can't be committed, so automated tests use a synthetic fixture project.

## Existing VS Code extensions (checked 2026-11-25)

- `ghlabs.sap-commerce-tools`: ImpEx and FlexibleSearch completion, validation,
  formatter, go to definition, queries in Java strings, running FlexibleSearch through
  hAC. Free and Pro editions.
- `Devista.hybris-vscode`: type and bean search, hover, go to definition, extensions
  tree. Needs a bundled Java indexing service and JDK 21.
- `mojo2012.vscode-hybris-tools`, `simplyRoba.impex-support`: hAC script running and
  ImpEx highlighting, unmaintained since 2018–2020.

Their Marketplace pages don't mention Spring alias resolution by extension load order,
Model and DTO class jumps, or test running, which are this extension's main focus.
`Devista.hybris-vscode` does mention bean navigation and hover, so check how far it goes
before building Spring navigation.
