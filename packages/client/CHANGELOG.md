# Changelog

One minor version per phase of the plan.

## 0.19.0

- Injected beans in Java: a code lens `Spring bean: <id>` above each field and setter with
  `@Resource`, `@Autowired` or `@Inject` opens the bean Spring injects by name, in the context
  the class runs in (a web module's web context, an addon's storefront, the Backoffice), aliases
  followed. `@Resource` takes its `name`, the field's name or the setter's property; `@Autowired`
  and `@Inject` the `@Qualifier`, or the field's or parameter's name when that bean may be of the
  field's type. The setting `hybris.java.injectedBeanLens` turns them off.
- Where no bean of the name is taken (and for a bare `@Resource` whose name no bean has), the lens
  goes by type: the one bean of the field's type in the context and its parents, the primary one
  of several, or `Spring beans: N` to peek at them all. For `@Autowired`, a primary bean of the
  type now beats the bean named as the field. Spring XML's `primary="true"` and
  `autowire-candidate="false"` and `@Primary` on components and `@Bean` methods are read. The
  beans by type are read in the background when a lens first needs them; the lenses go by name
  until then. The caches are written anew once.

## 0.18.0

- Configuration properties, what Spring assembles from your beans, a review of a branch's type
  system changes, a process flow view, and the checks without VS Code. The rest is below, by
  area.

### Type system

- Review of type system changes against the base branch: **SAP Commerce: Review Type System
  Changes** lists per extension what the branch changes in items.xml (types, attributes,
  relations, enum values and indexes added, changed and removed, each a link), uncommitted
  changes included, and says whether `ant updatesystem` is enough. What it doesn't apply is in
  the Problems view as the `typeSystemChanges` checks: a column it doesn't alter (type, column
  type, persistence, localized), rows it doesn't move (deployment, cardinality), a probable
  rename, a unique modifier it doesn't take, a unique index on existing rows, and, as information,
  what removals leave in the database and an attribute made mandatory. The base comes from
  `origin/HEAD` (else main, master, develop) or `hybris.review.baseBranch`; git runs only in a
  trusted workspace.
- Type hierarchy: VS Code's Type Hierarchy view for item types, relations and enums, from a
  type's name in `items.xml`, ImpEx, a query file or Backoffice config: supertypes and subtypes
  as the extensions merge them, one item per type with the extension that creates it and the
  ones that extend it. In Java, where Red Hat Java keeps its own Type Hierarchy, **SAP
  Commerce: Show Item Type Hierarchy** opens the view on the item type of a Model class or of a
  type in a query string.

### Configuration properties

- Configuration properties: Go to Definition from `Config.getParameter("…")`,
  `getConfiguration().getString("…")`, `@Value("${…}")`, `${…}` in Spring XML and `$config-` in
  ImpEx to the value that wins, and a hover with every file that sets the key, in the order the
  platform reads them: `advanced.properties`, the extensions' `project.properties`,
  `local.properties`, and the optional config folder of `HYBRIS_OPT_CONFIG_DIR` (or
  `hybris.optional.config.dir`). In the properties files: the same hover, Find References, and
  in `local.properties` completion of the keys the other files set.
- Checks of properties: a key set twice in one of your files, and a key your code reads without
  a default that no file sets (information).
- **Attach Debugger to Server** reads its port from the same properties, the extensions' and
  the optional folder's too; the optional folder's files are read only when named
  `NN-local.properties`, as the platform reads them.
- Links in properties files work with Language Support for Java installed too (it gives them a
  language of its own).

### Spring

- Interceptors: the hover of a type in items.xml and of its Model class lists the interceptors
  that run for it, by kind and in the order they run, with those of its supertypes and what a
  mapping's `replacedInterceptors` takes out. An `InterceptorMapping`'s `typeCode` goes to the
  type, completes and is checked (a type no extension declares, with the closest types as quick
  fixes); Find References on a type lists its mappings.
- Converters and populators: the hover of a converter or populator list lists its populators in
  the order they run: its own list (with its parent's where `merge="true"`), then what other
  extensions' `modifyPopulatorList` beans add and take out, in load order, each linked to its
  bean, and says when a populator runs twice, when the order of two extensions isn't certain,
  and when a change in a web context's file does nothing there. A configurable populator's hover
  lists its populator per option, with what `configurablePopulatorModification` beans change. A
  populator's hover names the converters it's in. A web context's `modifyPopulatorList` bean
  never changes a converter of the core context, and the hover says so; when a web context
  declares the post processor and one of its converters has a parent of the core context, the
  hover says the web application doesn't start (both checked on a started server).
- Merge directives: the hover of a list or map that `listMergeDirective` and
  `mapMergeDirective` beans change shows what it holds, in order, with the extension each item
  comes from or the directive that added it, `afterBeanNames` and `beforeBeanNames` applied as
  the platform applies them; a directive's hover (on its `id`, or on the name in its
  `depends-on`) says what it adds to which bean and where that ends up. Directives of a web
  context that declares the post processors change a core bean when the web application starts;
  the hover shows that apart, and says when a directive changes nothing. What a directive adds
  to a converter's `populators` is in the converter's populators too.
- OCC field-level mappings (`FieldSetLevelMapping` beans): in a `levelMapping` value, a field goes
  to its property in beans.xml (through `extends`; in parentheses, to the property type's DTO,
  also a list's element type), has a hover and completes with the fields and levels of the DTO
  at that depth; a level name goes to the mappings that define it, and its hover lists them.
  Find References on a property in beans.xml lists the mappings that name it. A DTO only a jar
  has is read from its class file.
- Check `springXml.unknownField`: a mapping field the DTO and its superclasses don't have, which
  makes OCC fail every request that reaches that level (`Incorrect field:'…'`), with the closest
  fields as quick fixes.
- A Spring check of definitions the load order decides (`springXml.missingDependency`, a
  warning): a bean or alias of the core context that your file and an extension that isn't
  yours both define, where neither requires the other. Yours wins only because your extension
  happens to load later, or the other one wins and yours isn't used; requiring the other
  extension makes yours win.

### ImpEx

- ImpEx document ids: Go to Definition from a `&name` use to the row that defines the id (also
  one further down), Find References, highlights, Rename (F2) of an id or a `&name` column in
  the file, and the ids in the outline. Checks: an id no row of the file defines, and one id
  given to two items.
- ImpEx classes and jobs: the class of a `translator`, `cellDecorator` or `processor` goes to its
  source (or into its jar), a `ServicelayerJob`'s `springId` to its bean in the core context;
  both are checked with the platform on disk (a class in no source folder or jar, a bean the
  core context doesn't have). A Trigger's `cronExpression` gets a hover that reads it in words.
- ImpEx script lines: `#%` lines are highlighted in their language with VS Code's own grammars
  (BeanShell without a prefix, `#%groovy%`, `#%javascript%` or `#%js%`), with the markers
  `beforeEach:`, `afterEach:`, `if:` and their ends; a quoted script may span lines. Comments and
  brackets inside follow the script's language. The user guide says what runs with ImpEx's
  default `impex.legacy.scripting=true` (BeanShell only, no `afterEach:`).
- ImpEx values: the hover of a value names its column (the header cell, its number, the attribute
  and its type), before what a document id, job bean or cron expression says.
- ImpEx columns: **Move ImpEx Column Left**, **Move ImpEx Column Right**, **Insert ImpEx Column
  After** and **Remove ImpEx Column**, in the editor context menu (**ImpEx Column**) and the
  command palette. Values move with their header, quoted and multi-line values whole; a
  formatted block stays formatted; a block where it can't be done safely isn't changed, and a
  message says why.

### FlexibleSearch

- Queries in Groovy scripts and tests: the checks, Go to Definition, Find References, hover,
  completion and the Type Hierarchy of queries in Java strings, in `.groovy` files: in single,
  double and triple-quoted strings and slashy ones, joined with `+` or appended to a
  StringBuilder. A `${…}` part is an unknown part. With `hybris.checks.scope` set to
  `customExtensions`, the Groovy files of your own extensions are checked in the background too.
- Rename (F2) of a FlexibleSearch table alias: its declaration and the uses that mean it, in its
  query and the subqueries that see it (an inner query's alias of the same name stays). In
  `.fxs` and `.flexsearch` files, and in Java and Groovy strings that hold the whole query, also
  joined from several literals around Model constants. A query with a part that isn't known (a
  variable, a method call, a `${…}`), a string that is only a piece of a query, and an alias
  written in a constant's value are refused, with the reason. The new name is checked: a name,
  not a keyword, and none that would change what a column of the query means. In Java, Red Hat
  Java's rename stays everywhere else.
- Hints on values where a `?parameter` belongs, in queries in Java and Groovy strings: a value
  joined into the query text (`joinedValue`), which makes a new text for FlexibleSearch to
  translate and cache for every value and, from outside, can change the query; and, off by
  default, a string literal compared with an attribute in Java (`literalValue`). Not in query
  files.

### Type localization files

- Type localization files (`resources/localization/<extension>-locales_<language>.properties`):
  in a key, Go to Definition to the type, attribute or enum value in items.xml, a hover with what
  it names and its value in each language, Find References to the same key in the other files,
  and completion of types, attributes, enum values and `name`/`description`. In items.xml, Find
  References on a type, attribute or enum value lists its keys, and the hover shows its names.
  Keys are matched in any case, and an attribute takes its supertype's key, as the platform reads
  them.
- Checks of localization files (kind `localization`): a key whose type or attribute (or enum
  value) doesn't exist, a key twice in one file, a file whose name doesn't start with its
  extension's name (never read), and an enum value's `.description` (information). Item types,
  enums and attributes of your own items.xml without a name in any language (`missingName`):
  off by default.
- A check can be off by default: `default` leaves it off, a severity turns it on.

### Business processes

- **SAP Commerce: Show Process Flow**, also a button in the editor's title bar of a business
  process file: a picture of the process beside the editor, top to bottom from the start node.
  Boxes name their kind and have shapes of their own; actions show their bean, waits their
  event, ends their state; transitions carry their name, `onError` is dashed, and nodes nothing
  leads to are greyed in rows of their own. A click on a box selects the node in the file. The
  picture follows edits (it keeps the last one while the XML doesn't parse), zooms with the
  wheel and moves by dragging. Laid out by the extension itself; nothing is loaded from the
  network.

### Backoffice

- Backoffice widgets files (`<ext>-backoffice-widgets.xml`, the Backoffice's own
  `backoffice-widgets.xml` and the files they import): Go to Definition, Find References, hover and
  completion on the widget ids of connections, extensions, removes and moves (into SAP's files
  too), on `STUB_` ids (to the action or editor definition), on `widgetDefinitionId` (to the
  `definition.xml`, also inside jars) and on socket names; an outline; and, with Red Hat XML, the
  schema from the Backoffice's cockpit jar (through an XML catalog for files that name it by URL,
  so it isn't downloaded).
- Checks `backoffice.unknownWidget` (a connection or extension naming a widget no widgets file
  declares, with quick fixes) and `backoffice.duplicateWidget` (an id twice in one file). The
  settings section is now **SAP Commerce: Backoffice config and widgets checks**.

### Tests

- Tests: JUnit 5 classes get their results (the platform's JUnit 5 launcher names methods
  `name()`, which were missed), `@ParameterizedTest` and `@RepeatedTest` methods are listed, and a
  JUnit 5 class without results says that `tests.runner.legacy=true` leaves it out. A method the
  report doesn't have is an error with a message, not a test with no result.
- Debug profiles for ant runs, one per test kind: the test JVM waits for a debugger on a free
  port (a JDWP agent added to `standalone.javaoptions`, kept as the properties set it), and
  Debugger for Java attaches when it listens. Integration tests can be debugged now.
- **SAP Commerce: Run Tests of Changed Classes**: the tests of the Java files the branch changed
  against its base (`hybris.review.baseBranch`, as the review uses it), uncommitted files
  included: a changed test, and `FooTest`, `FooUnitTest` or `FooIntegrationTest` for a changed
  `Foo` in its extension.
- **SAP Commerce: Go to Test or Class**: from a class to its test by those names, and back.

### Without VS Code

- The checks on a command line: `hybris-check` (`dist/hybris-check.js` in the extension, run with
  `node`) loads the project as the language server does and reports what the Problems view shows
  with `hybris.checks.scope: customExtensions`, with the check settings of `.vscode/settings.json`
  (and of a `.code-workspace` file with `--workspace`), plus the queries in your own Java files.
  As text (`path:line:column: severity: message [kind.code]`), JSON or SARIF 2.1.0; `--changed`
  keeps the problems of the files the branch changes and adds the review against its base;
  `--check` and `--scope` override the settings; the exit code is 1 when a problem at
  `--fail-on` (default `error`) is found, 2 when the run can't be made.
- `hybris-check` takes about half the time it took at first: 5.1 s instead of 9.5 s on a project
  with 184 extensions, 2.0 s instead of 3.5 s on one with 152. It reads only what its checks
  need, checks the queries in Java files in a second thread, and with `--changed` checks only the
  changed files.
- The project for an agent: `hybris-mcp` (`dist/hybris-mcp.js`, run with `node`) is an MCP server
  over stdio with read-only tools that answer from the extension's indexes: `extensions` (and why
  one is loaded), `item_type`, `dto`, `spring_contexts`, `spring_bean` (the bean a name means in a
  context, its alias chain, what it replaces and whether load order decides it), `references`,
  `check_impex` and `check_query` (a text given as a string, with positions in it and the quick
  fixes), `project_problems` (what `hybris-check` reports), `property` and `reload`. It reads the
  project in the background from the start, takes in changed files before each call, writes
  nothing into the project, runs no other program and opens no network connection. Protocol
  revisions 2026-07-28 and, after `initialize`, 2025-11-25 back to 2024-11-05. Setting it up for
  Claude Code is in the user guide. With `hybris.mcp.enabled` (off by default), VS Code's agent
  mode gets it from the extension without setup.

## 0.17.0

- A project that fails to load no longer keeps the extension starting forever (you're told once),
  and an error in background work no longer stops the language server; both errors are in the
  server's output.
- After a branch switch or a pull, the language server takes in the changed files at once and
  keeps answering, instead of going quiet for seconds; typing in Spring XML is lighter.
- The caches the extension keeps for a workspace take about a third of the space they did (36 MB
  down to 11 MB on a standard 2211 project) and start a little faster; SAP's files are cached
  apart from yours, so a change in your extensions rewrites only a small file. The old cache
  files are removed.
- VS Code no longer freezes while Set Up Java Navigation packs SAP's classes into jars (about a
  second on a standard 2211 project), nor while it checks whether the Java classpath is current:
  the language server does that work and keeps answering, and the progress shows how many class
  folders are packed.
- A business process file named with `.XML` gets navigation, hovers and quick fixes when open,
  as one named `.xml` does.

## 0.16.1

- Go to Definition and hover work in Git's read-only views of a Java file (a staged file, `HEAD`,
  a diff), answered from your working copy.

## 0.16.0

- Spring XML inside jars is read (the Backoffice's cockpit beans), and opens read-only.
- Backoffice modules' Spring files are read in the Backoffice's web context, and checked.
- Backoffice code (`backoffice/src`, SAP's `_bof.jar`) is in the indexes and the Java setup.

## 0.15.0

- Checks for Spring XML: references to beans no context has, imports of files that aren't
  there, bean classes that are nowhere, a name used twice in one `<beans>` element, and
  properties no setter takes; quick fixes offer the closest names and classes.
- Own extensions that ship compiled (no `src`) give their jars to the Java setup too.

## 0.14.0

- **SAP Commerce: Download Library Sources**: sources for the libraries Red Hat Java opens
  decompiled, Spring's among them, from Maven Central or a mirror of it. Offered once after the
  Java setup, which keeps them attached.
- Jars that bundle another library's classes (Jackson in a vendor's `-all.jar`) no longer hide
  that library: the Java setup lists copies of them without those classes.

## 0.13.0

- File icons for items.xml, beans.xml, business processes, ImpEx, FlexibleSearch and Polyglot
  Query. The XML files get languages of their own for that; XML by Red Hat still validates and
  completes them, and tags close as you type. `files.associations` puts a file back to plain XML.
- A walkthrough on the Welcome page: **SAP Commerce: Get Started**.
- This changelog, and a note after each update.

## 0.12.0

- Outlines (and breadcrumbs) for business processes, Spring XML, Backoffice config,
  localextensions.xml, extensioninfo.xml and ImpEx.
- Folding in ImpEx, highlights of a name's other places, links on the files Spring XML and
  project.properties name.
- Quick fixes with the closest known names; rename of ImpEx macros and process nodes.
- `hybris.checks.scope`: problems of every ImpEx, query and process file of your extensions.
- Ant targets as VS Code tasks, with javac errors in the Problems view.

## 0.11.0

- Every check can be turned off or given another severity, in the settings or by a quick fix.
- ImpEx formatting options after the IntelliJ plugin's code style.

## 0.10.0

- Model classes, enums and DTOs used in your own Java code go to their generated class;
  **Go to items.xml or beans.xml**.
- The **SAP Java** status bar item; the Java classpath checked again when extensions or the
  platform change.

## 0.9.0

- Java navigation offered once per workspace; its settings kept out of git.
- Find references on a bean lists the business process actions that run it; process names in
  Java go to the process file.
- On the first start, SAP's jars are read after the project loads.

## 0.8.0

- Business process files: navigation, hover, completion and checks.
- Beans declared by component scanning, Java configuration, `@Bean` methods and compiled
  classes in jars.

## 0.7.0

- Java navigation into SAP's classes through Red Hat Java: **Set Up Java Navigation**.
- A disk cache for a fast start, Windows paths, and tests on twelve real projects.

## 0.6.0

- Checks and outlines for items.xml and beans.xml; Backoffice config navigation and checks;
  FlexibleSearch and Polyglot queries in Java strings.

## 0.5.0

- FlexibleSearch and Polyglot Query files: highlighting, formatting, checks, navigation and
  completion.

## 0.4.0

- ImpEx: checks, navigation, completion, formatting, and **Open Row as FlexibleSearch Query**.

## 0.3.0

- Test Explorer runs your extensions' tests through ant; **Attach Debugger to Server**.

## 0.2.0

- Generated Model classes and DTOs linked to items.xml and beans.xml; Spring navigation to the
  bean that wins in each context.

## 0.1.0

- The SAP Commerce Extensions view, items.xml navigation and hover, **Find Type**,
  localextensions.xml and extensioninfo.xml support, read-only SAP code, and ImpEx and
  FlexibleSearch highlighting.
