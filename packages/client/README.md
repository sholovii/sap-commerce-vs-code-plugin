# SAP Commerce (Hybris) for VS Code

**Find your way around an SAP Commerce project, and catch mistakes before the server does.**
Navigation, completion, checks and test running for `items.xml`, `beans.xml`, Spring XML, ImpEx,
FlexibleSearch, business processes, Backoffice config and the Java around them. Made for
finding your way around a project and for reviewing changes to it.

It reads the project from its files: which extensions load and in what order, the merged
type system, DTO beans, Spring contexts. It works offline and needs no running server. It
sends nothing anywhere, with one exception that asks first: **Download Library Sources**. hAC
and CCv2 features are out of scope on purpose.

## At a glance

- **Hovers that answer "where does this come from?"** for types, attributes, enum values, DTOs,
  Spring beans and extensions, with Go to Definition, Find References and the Type Hierarchy
  across extensions.
- **ImpEx and FlexibleSearch that know your type system:** completion, checks as you type with
  quick fixes, formatting and navigation, also for the queries in Java and Groovy strings.
- **Spring as SAP Commerce assembles it:** the right context for every name, the interceptors
  that run for a type, the populators a converter runs, in order, what merge directives add to a
  list or map, the fields of OCC's field-level mappings, and checks of your own Spring files
  (unknown beans, classes, properties, types, mapping fields, names defined twice, definitions
  only the load order decides).
- **Java:** Model classes to `items.xml`, the Spring beans a class is, and navigation into
  SAP's jars with Language Support for Java.
- **Configuration properties:** from `Config.getParameter("…")`, `@Value("${…}")`, `${…}` in
  Spring XML and `$config-` in ImpEx to the value that wins, with every file that sets the key.
- **Type localization files:** keys go to the type or attribute they name, complete and are
  checked; the hover in `items.xml` shows a type's names in each language.
- **Business processes:** navigation, checks, and a picture of the flow beside the file.
- **Backoffice config and widgets, `localextensions.xml`:** navigation and checks.
- **Reviews:** what a branch changes in the type system against its base, and whether
  `ant updatesystem` is enough.
- **Tests and ant:** JUnit 4 and 5 tests in the Test Explorer, run and debugged through ant; the
  tests of what the branch changed; from a class to its test; ant targets as tasks.
- **Without VS Code:** the checks on a command line (`hybris-check`), and the indexes as MCP
  tools for an agent (`hybris-mcp`).

![A hover on a type in items.xml: where it's created and extended, its supertypes, table and attributes](images/screenshots/items-xml-hover.png)

![Completion of a Warranty's attributes in an ImpEx header](images/screenshots/impex-completion.png)

![An unknown bean in Spring XML, with the closest bean name as the quick fix](images/screenshots/spring-quick-fix.png)

![A hover on ProductModel in Java code, showing the Product item type](images/screenshots/java-model-hover.png)

The screenshots are of the synthetic test project the extension's tests use.

## Contents

- [Requirements](#requirements)
- [Features](#features)
  - [Project](#project), [Configuration properties](#configuration-properties),
    [Type localization files](#type-localization-files)
  - [Type system](#type-system),
    [Type system changes against the base branch](#type-system-changes-against-the-base-branch)
  - [Spring](#spring), [Business processes](#business-processes)
  - [ImpEx](#impex), [FlexibleSearch and Polyglot Query](#flexiblesearch-and-polyglot-query)
  - [Backoffice](#backoffice)
  - [Java navigation into SAP's classes](#java-navigation-into-saps-classes),
    [Tests and debugging](#tests-and-debugging)
- [Settings](#settings), with the [checks](#checks) and [ImpEx formatting](#impex-formatting)
- [Commands](#commands)
- [Command line: hybris-check](#command-line-hybris-check)
- [MCP server: the project for an agent](#mcp-server-the-project-for-an-agent)
- [Known limitations](#known-limitations)

## Requirements

- VS Code 1.101 or later. Developed and tried on macOS; Linux and Windows haven't been tried
  yet.
- A workspace with an SAP Commerce installation: `hybris/bin/platform` with
  `hybris/config/localextensions.xml`, a CCv2 repository (`core-customize/hybris/...`), or
  only the custom extensions and the configuration. Without the platform on disk, checks
  that need SAP's types turn themselves down.
- Optional, and used when installed:
  - **XML** by Red Hat: schema validation and completion for `items.xml`, `beans.xml`,
    `extensioninfo.xml`, `localextensions.xml` and Backoffice widgets files, from the schemas
    of your own platform (so not while the platform isn't on disk).
  - **Language Support for Java** by Red Hat: Java navigation into SAP's classes in jars
    (after **SAP Commerce: Set Up Java Navigation**), and links in its Java hovers.
  - **Test Runner for Java**: runs unit tests on that classpath, from the editor.
  - **Debugger for Java**: for **Attach Debugger to Server** and the debug profiles of the
    Test Explorer.

## Features

**SAP Commerce: Get Started** opens a walkthrough on the Welcome page (it opens by itself the
first time): what was found, the extensions it works with, Java navigation, where things are,
checks and formatting, tests and ant. After an update, a note names what's new, with the
changelog a click away.

### Project

- **File icons** for items.xml, beans.xml, business processes (`*-process.xml`,
  `*Process.xml`, and any other when opened, by its content), ImpEx, FlexibleSearch and Polyglot
  Query, with VS Code's default icon theme and others that leave these files to their language.
  The XML files get languages of their own for it; XML by Red Hat still validates, completes and
  formats them (they're registered with it), and tags close as you type.
- **SAP Commerce Extensions** view in the Explorer: the loaded extensions by area (custom,
  modules, platform), why each one loads, its key files and dependencies. Extensions are
  found as SAP's build finds them, also through linked folders (a `bin/custom` that links to
  the extensions elsewhere).
- `localextensions.xml` and `extensioninfo.xml`: go to an extension, hover, completion of
  extension names, and configuration problems in the Problems panel.
- **Read-only SAP code**: `bin/platform`, `bin/modules`, the older `bin/ext-*` folders and the
  generated `gensrc` folders of your custom extensions can't be edited by accident. **File: Set
  Active Editor Writeable in Session** unlocks a file.
- Diff and PR views: navigation works there too.
- **Outlines** (and so breadcrumbs, sticky scroll and Go to Symbol in Editor) name what matters:
  types and attributes in items.xml, beans in beans.xml and Spring XML, nodes and their
  transitions in business processes, contexts in Backoffice config, extensions in
  localextensions.xml and extensioninfo.xml, macros, blocks with their columns and the document
  ids their rows define, and user rights in ImpEx.
- **Highlights** of a name's other places in the file (ImpEx macros and document ids, process
  nodes and action beans, Spring bean names), **links** on the files Spring XML names (`import`,
  `classpath:`
  values) and on the Spring files `project.properties` lists, and folding of ImpEx blocks,
  comments and user rights.
- **Quick fixes**: an unknown type, attribute, enum value, macro, process node or bean offers
  the closest known names; a `$START_USERRIGHTS` without its end gets one added. **Rename**
  (F2) renames an ImpEx macro, an ImpEx document id, a process node or a FlexibleSearch alias
  everywhere in its file or query.

### Configuration properties

- The properties files are read as the platform reads them, the last one winning: the build's
  `data/build.number`, the platform's `resources/advanced.properties` and `project.properties`,
  each loaded extension's `project.properties` in load order (and its `production.properties`
  when `development.mode` is set to something other than `true`), `config/local.properties`,
  then the
  `NN-local.properties` files of the optional config folder, by their number. That folder is
  `HYBRIS_OPT_CONFIG_DIR` in `hybris.tests.environment`, or else `hybris.optional.config.dir` in
  the files read before it; other files in it aren't read, as the platform doesn't read them.
- Where a key is read: `Config.getParameter("…")` and Config's typed getters,
  `getConfiguration().getString("…")` and the other getters of the configuration, and
  `@Value("${…}")` in Java; `${…}` in Spring XML; `$config-…` in ImpEx. A key given by a
  `static final String` constant of the same class is followed (also from the constant's
  declaration); other expressions aren't.
- **Go to Definition** goes to the definition that wins. The **hover** shows the value (and what
  `${…}` in it expands to) and every file that sets the key, in the order they're read.
- In the properties files: the same hover on a key, **Go to Definition** to the key's other
  definitions, **Find References** lists where Java, Spring XML and ImpEx read it, and in
  `local.properties` and the optional folder's files, completion offers the keys the other files
  set, with their value to change.
- Checks (kind `properties`):
  - a key set twice in one file of yours (`local.properties`, the optional folder, your own
    extensions): a warning on each line that a later one replaces;
  - a key that your own Java (not tests) or Spring XML reads without a default, and that no
    properties file sets: information only, as an environment variable or the cloud's
    configuration may set it. Not while the platform isn't on disk. Names the platform sets
    at startup (`tenantId`, the `HYBRIS_*_DIR` folders) count as set.

### Type localization files

- Each loaded extension's `resources/localization/<extension>-locales_<language>.properties`
  gives types, attributes and enum values their names in the platform's languages, as the
  platform reads them: extensions in load order, a later file's key winning, in UTF-8. Only files
  named exactly so are read, the extension's name in any case (`shopcore-extra-locales_en` isn't
  one of shopcore's); files in folders below aren't. Keys are read in lower case, so their case
  doesn't matter.
- The keys: `type.<Type>.name` and `.description` for any type, `type.<Type>.<attribute>.name`
  and `.description` for an attribute, inherited ones too, and `type.<Enum>.<value>.name` for an
  enum value (enum values have no description). An attribute without a key of its own takes its
  supertype's: `type.Product.code.name` names `code` in every subtype of Product too. Other keys
  can be in these files (messages other code reads); they're left alone.
- In a key: **Go to Definition** goes to the type, attribute or enum value in `items.xml` (on the
  type's part, to the type); the **hover** shows what the key names and its value in every
  language found; **Find References** lists the keys that name the same thing in every file (for
  an attribute, its supertypes' and subtypes' keys too); completion offers
  types after `type.`, then the type's attributes, enum values and `name` or `description`.
- In `items.xml`: **Find References** on a type, attribute or enum value lists its keys too, and
  the hover shows its names and descriptions in the languages found, or that it has none.
- Checks (kind `localization`), in your own extensions' files:
  - a key whose type no loaded extension declares, or whose attribute the type, its supertypes
    and subtypes don't have (nor the enum such a value): a warning, with the closest names as
    quick fixes. Not for variant types and dynamic enums, which get more at runtime, nor while
    the platform isn't on disk;
  - a key twice in one file, also in another case: a warning on each one a later one replaces;
  - a file with `type.` keys whose name doesn't start with `<extension>-locales_`: a warning, as
    the platform never reads it (and nothing else in it is checked);
  - a `.description` key of an enum value: information, as the platform reads only names for
    enum values;
  - an item type, enum or attribute of your own `items.xml` with no name in any language
    (`missingName`): off by default, as most projects leave many without one. Turn it on with
    `"hybris.checks.localization.missingName": "information"`. Relation types and redeclared
    attributes aren't checked; relation ends are, as attributes.

### Type system

- `items.xml`: go to definition, find references and hover for types, attributes, relation
  ends and enum values across all loaded extensions; the hover shows a type's attributes
  merged from every extension. An outline that names types, attributes, relations, indexes
  and enum values.
- Checks for your own extensions: unknown types, types from extensions that aren't required,
  types created twice or never, deployments (missing, reserved or shared typecodes and
  tables), attributes declared twice or changed without `redeclare`, mandatory attributes
  added to existing types without a default, naming case, deprecated persistence and
  dynamic attributes left to the Jalo class (no attribute handler), a `redeclare` on an
  attribute that isn't inherited, enum values declared twice, ordered or list relation ends.
  Typecodes up to 10000 are SAP's: they're fine in SAP's own extensions that ship as source for
  `bin/custom`, such as the Cloud Hot Folder ones.
- Model classes: links between types in `items.xml` and their generated classes, both ways.
  In any Java file, a Model class, generated enum or DTO used by name goes to its generated
  class, and its hover shows the item type or bean (with Red Hat Java set up, Red Hat Java
  answers and its hover carries the links). **SAP Commerce: Go to items.xml or beans.xml** in
  the editor's context menu opens the declaration of the class under the cursor. A Model class
  Red Hat Java opens from `models.jar` works like its generated source: lens, links and all.
- Type hierarchy: **Show Type Hierarchy** (or **Peek Type Hierarchy**) on a type's name in
  `items.xml`, an ImpEx header, a query file, a query in a Groovy string or Backoffice config
  opens VS Code's Type Hierarchy view with its supertypes and subtypes. A type is one item
  however many `items.xml` files declare it: its detail names the extension that creates it and
  the ones that extend it, and it goes to the declaration that creates it. Item types,
  relations (their link type, below `Link`) and enums (below `EnumerationValue`) have a
  hierarchy; collection, map and atomic types don't.
  In Java, Red Hat Java's Type Hierarchy stays the class's own: **SAP Commerce: Show Item Type
  Hierarchy** in the editor's context menu opens the view on the item type of the Model class
  under the cursor (or of the generated class you're in), or of a type in a query string.
- Interceptors: the hover of a type in `items.xml` and of its Model class lists the interceptors
  that run for it, by kind (init defaults, load, prepare, validate, remove), in the order they
  run; see Spring, What the platform makes out of beans. **Find References** on a type lists
  its interceptor mappings.
- Review against the base branch: see Type system changes against the base branch below.
- `beans.xml`: definition, references, hover and outline; links to the generated DTO; checks
  for duplicates, Java keywords, unescaped `<` and `>`, the `java.lang.` prefix and classes
  that exist nowhere.
- **SAP Commerce: Find Type** finds item types and DTO beans. **Ctrl+T** (workspace symbols)
  finds them too, and the beans of the core context's Spring files.

![The Type Hierarchy view with the subtypes of GenericItem, each with the extension that creates it](images/screenshots/type-hierarchy.png)

### Type system changes against the base branch

A review asks what a branch changes in the type system, and whether `ant updatesystem` will
apply it: the update adds tables, columns and type system rows, and changes indexes, but drops
nothing, alters no existing column and moves no data.

![The review page beside items.xml: types added in core, an attribute removed and one whose type changed in shopcore, with what an update doesn't apply](images/screenshots/type-system-review.png)

- **SAP Commerce: Review Type System Changes** opens a page (Markdown, read-only) that compares
  the `items.xml` files the branch changes with how they were where the branch left its base (the
  merge base), uncommitted and untracked changes included. Per extension, in load order: the
  types, relations, attributes, enum values and indexes added, changed (and what changed: type,
  column type, persistence, localized, mandatory, unique, other modifiers, default, deployment,
  `extends`, cardinality, qualifiers) and removed, each a link to the line. At the top: whether
  an update is enough. The page follows the branch while it's open.
- The same review in the Problems view, on the changed line (for something removed, on the type
  or the file's `<items>`), for your own extensions, under the `typeSystemChanges` checks:
  - warnings, where the database ends up other than the file says, or the update can fail: an
    attribute's type, `columntype` (by database) or persistence changed (a change from
    `property` or `jalo` to `dynamic` is taken, and one on a redeclared attribute isn't
    reported), `localized:` added or removed, a type stored in another table or
    typecode (its deployment, or through `extends`), a relation's cardinality or an end's
    qualifier changed, an existing attribute made `unique` (the update doesn't take it), a unique
    index added to an existing type (or an index made unique, or given keys that don't include
    its old ones), and an attribute removed and one of the same type added to
    the same type (probably a rename: the data stays in the old column);
  - information, where the update applies the change and leaves data behind: a type, relation,
    attribute or enum value removed (its table, column or value stays), an existing attribute
    made mandatory (existing items keep no value).
  An attribute moved up to a supertype is listed, not reported. So is a type removed together
  with its whole `items.xml` file: it has no line left to report on, nor a link. Each rule, and
  where it was
  confirmed in SAP's classes, is in `docs/decisions/0005-type-system-update-rules.md` of the
  repository.
- The base: the branch `hybris.review.baseBranch` names (tried locally, then on origin), else
  `origin/HEAD`, else `main`, `master` or `develop`. **SAP Commerce: Show Language Server Info**
  says which one, or why the review is off (no git, no repository, no base).
- It's read with git, in the background a moment after the start, and again after a commit, a
  switch of branch or a fetch (from the built-in Git extension's events, or when the window gets
  the focus back), a save or an edit of `items.xml` (an unsaved edit counts) and a change of the
  setting. git runs only in a trusted workspace: its configuration can name commands to run.

### Spring

#### Beans and contexts

- `class` goes to the Java source; `ref`, `parent`, aliases and `depends-on` go to the bean
  that wins in that file's context (global, core or a web context). The hover shows the
  alias chain, what a bean replaces, and when the winner isn't certain. A `-spring.xml` that
  none of these contexts reads (a test context, a Backoffice widget context) resolves in the
  core context and in the file itself.
- Component scanning: `<context:component-scan base-package="…">` registers the concrete
  classes of its packages that have a Spring stereotype (`@Component`, `@Service`,
  `@Repository`, `@Controller`, `@RestController`, `@Configuration`, `@ControllerAdvice`,
  `@RestControllerAdvice`), under the name in the annotation or the class name with a small
  first letter, as Spring does. Classes come from the source folders the context can see (a web
  context also its own `web/src` and the addon sources of its storefront), not from test
  sources. Annotation filters (for the stereotypes), regex filters and assignable filters (the
  class itself or a direct supertype) are followed; aspectj and custom filters aren't. The
  hover says when a bean is such a class.
- Java configuration: a configuration class that web.xml names instead of a file (SAP's OCC
  template sets up its v2 servlet so), one a scan finds, one an XML bean declares (a class
  whose name ends in `Config` or `Configuration`) and one another imports. Its `@Bean`
  methods register beans (the method name, or the names in the annotation), `@ImportResource`
  adds XML files to the context (in a web context, paths are from the web root),
  `@ComponentScan` scans its packages and `@Import` reads the imported classes.
- Compiled classes: where the project has no sources (`bin/*.jar` and `classes` of extensions
  without `src`, `web/webroot/WEB-INF/classes` of web modules without `web/src`), the same
  is read from the class files: SAP's own components and configuration classes in its jars.
  The hover names the jar; **Go to Definition** opens the class through Language Support for
  Java when it runs, after **Set Up Java Navigation**.
- Spring XML inside jars: a `classpath:` file that no extension's `resources` folder has is
  read from the project's jars (the Backoffice imports its cockpit beans so), once they're read
  in the background. Its beans open read-only from the jar, and the hover links to the file
  there.
- Backoffice modules: an extension with `<meta key="backoffice-module" value="true"/>` has its
  `<ext>-backoffice-spring.xml` read in the Backoffice's web context (and a copy of it), as the
  Backoffice loads it, so its references resolve to the Backoffice's and other modules' beans,
  and it's checked. Java code in `backoffice/src` resolves its names there too.
- `classpath*:` imports and imports with `*` in the path are followed (commercewebservices
  loads the web configs of OCC extensions so), and so are `<beans:import>`, `<beans:alias>` and
  `<beans:ref>` where Spring Security is the default namespace. Spring Security's
  `<authentication-manager alias="…">` registers its alias, and `<http>` the
  `springSecurityFilterChain`.
- In Java: a lens on classes used by Spring beans; `@Resource(name = …)` and `@Qualifier`
  go to the bean, in the context the class is a bean of: the web context for a web module's
  code, for an addon's web code (the context of the storefront it's installed in) and for a
  controller that only a web context scans or declares (an OCC extension's controllers). An
  abstract base class that's no bean resolves where the scanned classes extending it do.
- A lens `Spring bean: <id>` above each injected field and each injected setter with one
  parameter opens the bean Spring injects there by name, in that same context, aliases followed:
  - `@Resource`: the annotation's `name`, else the field's name, else the setter's property
    (`setWarrantyService` → `warrantyService`). The bean of that name is taken whatever its type.
  - `@Autowired` and `@Inject`: the `@Qualifier`'s value, else the field's name (or the setter's
    parameter's), unless the bean's class is known not to be of the field's type, or another
    bean of the type is primary (`primary="true"`, `@Primary`).

  Where no bean of the name is taken (and for a bare `@Resource` whose name no bean has), the lens
  goes by type, as Spring does: the beans of that context and its parents whose class is the
  field's type or extends or implements it. One: `Spring bean: <id>`; several: the primary one,
  else `Spring beans: N`, all of them in a peek. None, a `FactoryBean` or a bean a factory method
  makes (whose type its class doesn't tell), a list, map, `Optional` or provider, a type with type
  arguments, or a type the file's imports don't tell: no lens by type. The beans by type are read
  in the background the first time a lens needs them (about a second on a large project); until
  then the lenses go by name, and VS Code is asked for them again once they are read.
  `hybris.java.injectedBeanLens` turns these lenses off; the class's lens stays.

#### What the platform makes out of beans

The interceptors that run for a type, the populators a converter runs, and what merge
directives add to a list or a map. Each is worked out as the platform's own code does it (its
post processors and registries, read in its class files), in the context of the file you're in.

- **Web contexts.** The post processors are beans of the core context: a bean in a web
  context's file that changes a converter or a list does nothing there unless that context
  declares the post processor too (and a populator change never reaches a converter of the core
  context). The hover says so.
- **Load order.** Beans of different extensions are applied in load order. Where two extensions
  that don't require each other both change the same thing and their order matters, the hover
  says the order isn't certain.

What each hover shows:

- **Interceptors:** the beans of `InterceptorMapping` the core context has (the platform's
  interceptor registry gets those of the core and global contexts, not of the web contexts).
  The `typeCode` of a mapping (`<property name="typeCode" value="…">` or `p:typeCode`) goes to
  the type in `items.xml`, completes type codes, and its hover shows the type with its
  interceptors; **Find References** there lists the type's other mappings. A type's
  interceptors are the mappings of the type and of each supertype, `Item` first, those whose
  interceptor's class implements the kind's interface (one class can be several kinds),
  sorted by `order` (equal ones keep that order; without an `order` a mapping comes last), less
  every interceptor a mapping lists in `replacedInterceptors`, which the hover names as not
  run. A mapping bean that a later file replaces by name isn't a mapping any more;
  `T(….ProductModel)._TYPECODE` counts as `Product`, and `Ordered.HIGHEST_PRECEDENCE` or
  `LOWEST_PRECEDENCE` (with a number added or taken away) as an order. The kinds come from the
  interceptor classes' sources and, once the project's jars are read in the background, their
  class files.
- **Converters and populators:** the hover of a converter or a populator list (on its `id`, a
  `ref` to it, or a `@Resource` name in Java) lists its populators in the order they run, each
  linked to its bean: its own `populators` list, with the parent's in front where the list has
  `merge="true"` (one the list names twice runs once), then what list merge directives add to
  its `populators` (when the converter is made, so first; a directive that names the converter
  by an alias comes where its own bean is, among the next ones), then what the
  `modifyPopulatorList` beans add and take out, in the order the context makes them. A change
  made to a converter
  reaches the converters whose `parent` it is too, as the platform's post processor does it,
  and `add` doesn't check whether the populator is there already: the hover says when one runs
  twice. A configurable populator (`productConfiguredPopulator`) lists its populator per option,
  with what the `configurablePopulatorModification` beans set or take out; which options run,
  and in what order, the code that calls it decides. A populator's hover names the converters,
  populator lists and configurable populators it's in, and where. A web context's own
  converter of a name gets none of the core context's changes. A `modifyPopulatorList` bean in
  a web context's Spring file changes only that context's own converters, and only where the
  context declares `ModifyPopulatorListBeanPostProcessor`. It never changes a converter of the
  core context, and the hover says so: to change one, put the bean in your extension's core
  `*-spring.xml`. With the post processor declared in a web context, a converter there whose
  parent is a bean of the core context stops the web application from starting, which the hover
  says too (both seen on a started server). Merge directives are different: a web context's
  directive is applied
  where that context declares their post processor, as storefront and OCC contexts usually do,
  and one whose `depends-on` names a bean of the core context changes that bean.
- **Merge directives** (beans whose parent is `listMergeDirective` or `mapMergeDirective`): the
  hover of a list or map they change (on its `id`, a `ref` to it, or a name in Java) shows what
  it holds, in order, each item or entry with the extension it comes from or the directive that
  added it (and what a directive put in place of what). A directive's hover, on its `id` or, for
  one without, on the name in its `depends-on`, says what it adds to which bean and where that
  ends up. The bean is the one `depends-on` names; the list or map is that bean (a
  `<util:list>` or `<util:map>`), or its property in `listPropertyDescriptor` or
  `mapPropertyDescriptor`, or its field in `fieldName`. A list directive appends `add`, then
  moves it behind the last of its `afterBeanNames` (or `afterValues`, `afterClasses`) and in
  front of the first of its `beforeBeanNames` (or `beforeValues`, `beforeClasses`); when none of
  the before ones is in the list, the platform puts it first, and when the after and the before
  part both move it, the platform fails, which the hover says. A map directive whose `key` the
  map has adds `value` to that key's value when it's a collection, and replaces the value
  otherwise; when the map doesn't have the key, it puts the entries of its `sourceMap` if it
  has one, or else `key` and `value`. Directives that name the bean
  by its own name are applied when the bean is made; those that name it by an alias come
  after them, when the directive bean itself is made. OCC and storefront web contexts often
  declare the post processors: a directive there that names a core bean changes that bean
  when the web application starts, which the core bean's hover shows apart. Where what a list
  held before isn't in the XML (a property the class fills itself), the hover lists only what
  the directives add; for a `HashMap` it says the order shown isn't the map's.

![A hover on a converter in Spring XML: its populators in the order they run, with the extension that added or took out each](images/screenshots/spring-populators-hover.png)

#### OCC field-level mappings

These are beans of `FieldSetLevelMapping`, usually with `parent="fieldSetLevelMapping"`.

- **Fields:** in a `levelMapping` value, a field goes to its property in `beans.xml` (also one a
  superclass declares through `extends`, or another extension adds), and its hover shows its
  type, where it's declared and how often mappings name it. In parentheses
  (`entries(product(code))`) the fields are those of the field's type: the element type of a
  list or set, the component type of an array. Completion offers the fields of the DTO at that
  depth and its levels.
- **Levels:** a level name (`BASIC`, `DEFAULT`, `FULL`, or any other a mapping of that DTO
  defines) goes to the mappings that define it. Its hover lists them, as OCC joins the values of
  every mapping of one DTO per level, or says how OCC makes the level when no mapping defines it
  (BASIC and DEFAULT from the fields the DTO declares itself, FULL from all of them). A level
  belongs to one class: a subclass of a DTO has its own.
- **Find References** on a field, or on a property in `beans.xml`, lists the mappings that name
  it.
- A DTO that no `beans.xml` declares is read from its class file in a jar, once the jars are
  read in the background. A map's parentheses (the key's fields, then the value's), a type
  variable and a DTO that can't be found aren't followed.

#### Checks of your own Spring files

The Spring files of your own extensions are checked (SAP's aren't yours to fix): whole, again
as they change, once the project's jars are read in the background (about a second on a large
project), and not while the platform isn't on disk.

- a `ref`, `parent`, `depends-on`, `factory-bean`, alias, `<ref bean>`, `<idref bean>`,
  lookup method or `p:`/`c:` `…-ref` that names no bean or alias of the contexts that read
  the file (an error; a warning for an alias, which Spring takes until it's used), or one that
  only some of them have (a warning); the quick fixes offer the closest names of that
  context. Names every context has without a definition (`messageSource`, `environment`, …)
  count. A context that reads its XML through a placeholder isn't checked for names: what it
  holds can't be seen;
- an `<import>` of a file that is neither in an extension nor in a jar;
- a bean `class` that is in no source folder, jar or class folder, and isn't a Model, enum or
  DTO the build generates; the quick fixes offer classes of the same simple name;
- a name used twice in one `<beans>` element: an error for two `<bean>`s, where Spring stops;
  a warning for `util:` elements, where the later one replaces the earlier. Nested
  `<beans profile>` elements count on their own; across files, replacing a bean is how SAP's
  extensions are customized and isn't reported;
- a `<property>` or `p:` attribute that no setter of the bean's class (or its parent's) or its
  supertypes takes, a warning, when every class on the way up can be read: not through a JDK
  class, Lombok, or a bean a factory makes;
- an interceptor mapping's `typeCode` that no loaded extension declares, a warning: the
  platform only logs it when it starts, and the interceptor never runs. The quick fixes offer
  the closest type codes;
- a field of an OCC field-level mapping that its DTO doesn't have, nor its superclasses (nor a
  subclass a `SubclassMapping` registers), a warning: OCC reads the values only when a request
  asks for that level, and then fails it with `Incorrect field:'…'` (a 400 with OCC's default
  error settings). Checked only when the DTO and every class above it can be read
  (`beans.xml` or class files); the quick fixes offer the DTO's closest fields. The setting is
  `hybris.checks.springXml.unknownField`;
- a bean or alias of the core (or global) context that your file and an extension that isn't
  yours both define, where neither extension requires the other, a warning. The core context
  is one context of every loaded extension's files, in load order, and the later definition
  replaces the earlier; the load order follows `requires-extension` only (the platform's own
  extensions always load first, so replacing a bean of theirs isn't reported). So either yours
  replaces the
  other one only because your extension happens to load later, or the other one replaces
  yours and yours isn't used. Adding the other extension to your `extensioninfo.xml` makes
  yours load later and win. Two of your own extensions defining one name, and web contexts
  (where the web module's files come first and the addons' after them) aren't checked. The
  setting is `hybris.checks.springXml.missingDependency`.

### Business processes

- Process definitions (`order-process.xml`, `*EmailProcess.xml`: any XML file whose root is
  SAP's `<process>`): node names in `start`, `onError`, `transition to`, `then` and
  `targetNode` go to their node, and find references lists a node's uses; an action's `bean`
  goes to the Spring bean of the core context, where the process engine looks it up;
  `processClass` goes to the class. Hovers show a node's transitions and where it's reached
  from; completion of node ids and bean names.
- Find references on a bean (in Spring XML, or an action's `bean`) also lists the actions of
  the process files the core context loads that run it. A process name in a Java string
  (`createProcess(code, "order-process")`, or a constant) goes to its process file, one the core
  context loads, and the hover names its start node.
- Checks, while the file is open (and for your own extensions' loaded process files with
  `hybris.checks.scope`): a node name that doesn't exist (the process fails with
  `NoSuchNodeException` when it gets there) and two nodes with one id are errors; an unknown
  bean is a warning. A node that neither the start node nor the process's `onError` leads to is
  greyed out, unless it's an end: it runs only if the process is restarted at it. When no
  `ProcessDefinitionResource` bean of the core context loads the file, a note on the process's
  `name` says so and its beans aren't checked (a test context may load it, or the file is left
  over). Beans and loading are checked only with the platform on disk.
- **SAP Commerce: Show Process Flow** (also the preview button in the editor's title bar on a
  process file) opens a picture of the process beside the editor, one per file. It reads top to
  bottom from the start node, which has a dot and an arrow above it and a `START` label. Each
  box names its kind (`ACTION`, `SCRIPT ACTION`, `WAIT`, `SPLIT`, `JOIN`, `NOTIFY`, `END`) and
  has a shape of its own: waits have cut corners, splits a bar below and joins a bar above, ends
  are round. Under the id: an action's bean, a script action's language, a wait's event (or the
  event of its cases), an end's state, a notify's user groups. Transitions carry their name
  (`OK`, `NOK`), choices their
  id, timeouts their delay. Edges back up (a retry, a wait that returns) leave and enter at the
  right of the boxes. The process's `onError` is a dashed box with a dashed edge to its node. A
  name no node has is a dashed box of its own. Nodes that neither the start node nor `onError`
  leads to (ends too) are greyed, in rows of their own at the bottom. The colours are the
  theme's, with a green outline for an end that succeeded and a red one for one that failed.
- A click on a box (or Enter on it) selects the node's id in the file, opening the file if it was
  closed. The picture follows your edits, saved or not; while the XML doesn't parse it keeps the
  last picture with a note. The wheel zooms, dragging moves the picture, **Fit** fits it in the
  view, **100%** shows it at its size. The view loads nothing from the network, and doesn't come
  back after VS Code restarts.

![The flow of a business process beside its XML: actions, a wait, a split and its join, a script action, the ends and onError](images/screenshots/process-flow.png)

### ImpEx

- **Highlighting** of headers, values, macros and user rights, and snippets. Script lines (`#%`)
  are highlighted in their language with VS Code's own grammars, as ImpEx picks it: BeanShell
  without a prefix (or after `#%beanshell%` or `#%bsh%`), Groovy after `#%groovy%`, JavaScript
  after `#%javascript%` or `#%js%`, with
  the markers `beforeEach:`, `afterEach:`, `if:` and their ends (`beforeEach:end`,
  `afterEach:end`, `endif:`). A quoted script (`"#% …"`) may span lines and hold `;`, with `""`
  for a quote; an unquoted one ends at its first `;`, as any line's first cell does (the legacy
  reader below joins the line's cells again). Comments and brackets
  inside follow the script's language. Groovy, JavaScript and `afterEach:` run only with
  `impex.legacy.scripting=false`: with the default `true`, ImpEx runs every `#%` line as
  BeanShell and knows only `beforeEach:`, `if:` and their ends.
- **Format Document** lines up the columns of each block, with the options of the IntelliJ
  plugin's ImpEx code style (see Settings). Values are never changed, and a block whose header
  or a value spans lines is left as it is.
- **Checks**: unknown types, attributes, macros and modifiers, invalid modifier values, `lang` on
  an attribute that isn't localized, unknown `$config-` keys, rows with more values than
  columns, values that the enum of their column doesn't have (not for a dynamic enum or a column
  with a translator), UPDATE or REMOVE without a unique column (INSERT_UPDATE too, as
  information; not with a `processor`), a type or attribute written in another case and a macro
  never used (hints), and a `$START_USERRIGHTS` that is never ended (SAP then imports none of
  its rights and reads the rows below as rights too). As in SAP's ImpEx, a header column may
  name an attribute that only subtypes have, and a file of rows only (the data of another
  file's `impex.includeExternalData`) needs no header. The checks of document ids, classes and
  job beans are below.
- **Navigation**: Go to Definition, Find References and hover for types, attributes (also
  through references and macros), macros and `$config-` keys; Find References in `items.xml`
  lists ImpEx usages too.
- **The column of a value**: hovering a value names its column, which a wide table hides: the
  header cell, its number, and the attribute with its type (`Warranty.type`: `WarrantyType`),
  with `unique`, `lang`, `default`, `mode` and `translator`. On a document id, a job bean or a
  cron expression, the
  column comes first, then what the value is.
- **Document ids**: a `&name` column gives each row's item an id, and `&name` inside a reference
  (`product(&productRef)`) names an item by it. Go to Definition goes from a use to the row that
  defines the id, also one further down; Find References lists the uses, highlights show both,
  Rename (F2) renames an id (or a `&name` column) in the whole file (not an id that some row
  has in a quoted or continued value), and the outline lists the ids under their block. Ids are
  read as ImpEx reads them: by the name after `&` and the value,
  case-sensitive; a collection's value is split at its `collection-delimiter`, and a reference
  of several attributes at its `path-delimiter`. Checks: an id no row of the file defines (the
  row can't be imported; one defined further down is fine, ImpEx imports that row in a later
  pass; not checked in a file that includes data with a `#%` line), and one id given to two
  items (a type that is neither a subtype nor a supertype of the other, or other values in the
  unique columns; rows under different `#% if:` lines aren't compared). Ids live for one import:
  another file imported on its own doesn't see
  them.
- **Classes and job beans**: the class of a `translator`, `cellDecorator` or `processor` goes to
  its source, or, with Language Support for Java running, into its jar; a `ServicelayerJob`'s
  `springId` (also its subtypes', and a column's `default=`) goes to the bean of the core
  context, with the bean's hover. Both are checked once the platform is on disk (classes once
  the jars are read): a class that is in no source folder, jar or class folder, with the classes
  of the same simple name as quick fixes, and a `springId` no bean or alias of the core context
  has, which fails only when the job runs. A value given by a macro is checked too. A REMOVE
  block's `springId` isn't checked.
- **Cron expressions**: the hover of a Trigger's `cronExpression` reads it in words ("At 02:00,
  on Monday through Friday") with its fields named, in Quartz's syntax: seconds first, 6 or 7
  fields, `?`, `L`, `W`, `#`, names of days and months. Where it doesn't describe an expression
  for certain (`L` or `W` in a list, a name with a step), it shows the fields only; one Quartz
  doesn't accept says why.
- **Completion** of modes, types, attributes, modifiers and their values, macros, `$config-`
  keys and enum values.
- **Columns** (editor context menu, **ImpEx Column**, or the command palette): **Move ImpEx
  Column Left** and **Right**, **Insert ImpEx Column After** (on the mode and type: as the first
  column) and **Remove ImpEx Column**, for the column under the cursor, in the header or on any
  row of the block. Each value moves with its header: quoted values (with `;` inside, or over
  several lines) and macros stay as they're written, a row shorter than the header gets empty
  fields where a value moves past its end, and the empty fields a row ends with stay. A block
  that was formatted is formatted again with your options. The edited block is read back before
  it's changed; where a command can't be done safely (a line that can't be read, a header or
  value continued with `\` at the end of a line, a macro whose value has a `;`), nothing changes
  and a message says why. One undo step each; no default keybindings.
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
- **Queries in Groovy scripts and tests** (`.groovy` files): the same, in `'…'`, `"…"`,
  `'''…'''` and `"""…"""` strings, slashy `/…/` and `$/…/$` strings too, also over several lines
  and after `.stripMargin()`. A `$name` or `${…}` in a string is an unknown part, as a variable
  is in Java; `${ProductModel._TYPECODE}` stands for the type, as the constant does when joined
  with `+`. Comments and a `#!` first line are skipped. Groovy files are checked while open, and
  with `hybris.checks.scope` set to `customExtensions` every `.groovy` file of your own extensions
  (`resources`, `testsrc`, `web/testsrc` and the rest of the extension's folder, except build
  output, `gensrc` and `web/webroot`). The checks
  are the FlexibleSearch ones, with the same settings. Nothing else in a Groovy file is ours.
- **Rename** (F2) of a table alias (`p` in `{Product AS p}`): the declaration and every use that
  means it (`{p.code}`, `{p:name[en]}`), in its query and in the subqueries that see it. An inner
  query that declares the same name has an alias of its own, which stays. In a file with several
  queries, only the query at the cursor changes. In Java and Groovy strings the query must be
  known whole: all its parts literals, Model constants or constants of the same file, and every
  place of the alias written in a literal. A query with a variable, a method call, another
  class's constant or a `${…}` in it, a string appended to or joined into another, and an alias
  inside a constant's value are refused with the reason: a use of the alias may be in the part
  that isn't known. The new name
  must be letters, digits and `_`, not a keyword, and not one that would change what a column
  means (another alias of the query, or an outer alias the inner query uses). F2 elsewhere in a
  query says that only an alias can be renamed there. A type used without an alias
  (`{Product.code}`) isn't renamed, nor anything in Polyglot Query, which has no aliases. In
  Java, Red Hat Java's rename keeps working outside query strings.
- **A value where a `?parameter` belongs**, in queries in Java and Groovy strings (not in query
  files, where queries are tried out). A value joined into the query text
  (`"… WHERE {code} = '" + code + "'"`, `"… > " + years`, an IN list, a LIKE pattern, a Groovy
  `'${code}'`) is a hint (`joinedValue`): every value makes a new query text, which FlexibleSearch
  translates to SQL again and keeps in its cache of translations (`cache.flexiblesearchquery`,
  10,000 texts in the platform's `advanced.properties`), pushing others out; and a value that
  comes from outside can change the query. A `?parameter` keeps one text and can't. A joined
  part elsewhere (a type, a whole condition, an ORDER BY), a Model constant, a constant of the
  same file and a name that
  looks like another class's constant (`ShopConstants.DEFAULT_CODE`) aren't reported; for a
  PK (`product.getPk()`) the hint leaves out the part about changing the query. A string literal
  compared with an attribute (`{code} = 'abc'`, `IN ('A', 'B')`) is a hint too (`literalValue`),
  off by default: written in the source it doesn't change the query text, so it costs nothing in
  the caches, and most are fixed codes. Turn it on with
  `"hybris.checks.flexibleSearch.literalValue": "hint"` to find them; numbers, booleans, LIKE
  patterns and `''` aren't reported, and in Groovy scripts literals never are.

### Backoffice

- `*-backoffice-config.xml`: go to definition, hover and completion for type codes and
  attribute paths in contexts, list views, editor areas, searches, explorer trees and
  wizards. Checks for unknown types and attributes, `merge-by` values, and a `parent` that
  isn't a supertype (or a loaded extension, for module merges).
- Widgets files: a module's `<ext>-backoffice-widgets.xml`, the Backoffice's own
  `backoffice-widgets.xml` and the files they import (any XML file whose root is `<widgets>`).
  The ids of a `widget-connection` (`sourceWidgetId`, `targetWidgetId`), a `widget-extension`
  (`widgetId`) and its `remove` and `move` go to the widget in any widgets file the Backoffice
  reads, SAP's too; a `STUB_<id>` goes to that action or editor definition. `widgetDefinitionId`
  goes to the widget's `definition.xml`, on disk (`backoffice/resources/**`,
  `resources/cockpitng/**`)
  or in a jar (the Backoffice's cockpit jars, a module's `_bof.jar`), with the definitions that
  change it. `outputId` and `inputId` go to where the connection's widget declares that socket:
  its definition, one the definition extends, or its `virtual-sockets`. An `import` goes to its
  file. Hover on all of them (where a widget is declared, its definition and sockets); Find
  References on widget ids and `widgetDefinitionId`; completion on widget ids,
  `widgetDefinitionId`, `outputId` and `inputId`; an outline of the widgets as nested, the
  extensions with what they
  add and remove, the connections and the imports.
- Checks of your own widgets files that the Backoffice reads (a module's file and what it
  imports): a connection or an extension naming a widget id that no widgets file declares (the
  Backoffice drops such a connection without a message, and logs an error for the extension),
  with the closest ids as quick fixes. A widget that a module's file declares outside a
  `widget-extension` counts as undeclared, as the Backoffice doesn't take it; an id with `${…}`
  isn't checked. The other check: a widget id declared twice in one file (connections and
  extensions reach only the first). The first check stays silent until
  the Backoffice's own `backoffice-widgets.xml` can be read (no platform, or the `backoffice`
  extension not on disk), and about `STUB_` ids until the jars are read. Socket names aren't
  checked.
- With Red Hat XML, widgets files are validated and completed against the schema inside the
  Backoffice's cockpit jar (`cockpitcore-*.jar`, `schemas/widgets.xsd`), read from your platform.
  Files that name the schema by its URL (`http://www.hybris.com/schema/cockpitng/widgets.xsd`, as
  SAP's and generated ones do) get it through an XML catalog the extension writes into its storage
  folder, so Red Hat XML doesn't download it; files that name none get it by their name
  (`*-backoffice-widgets.xml`, `backoffice-widgets.xml`, and the XML files in folders of those
  names). No setting is needed.

### Java navigation into SAP's classes

**SAP Commerce: Set Up Java Navigation** gives Language Support for Java by Red Hat the
project's classpath, so go to definition, hover and find references in Java reach SAP's
classes in jars, with their sources where SAP ships them, also from a `class` in Spring XML:

- the source folders of your extensions (`src`, `testsrc`, `gensrc`, `web/src`,
  `backoffice/src`, …), and SAP's
  web code that ant compiles into each storefront (`commonweb/src`, addons'
  `acceleratoraddon/web/src`), which SAP ships as sources only;
- the jars of the platform and of the loaded extensions, one version per library (the first
  in load order, as in SAP's own class loader), and `models.jar` with the generated Model
  sources;
- the compiled classes of SAP's module extensions, packed into jars in this extension's
  storage (Red Hat Java takes only jars). The project isn't changed;
- jars that bundle another library's classes (a vendor's `-all.jar` with Jackson in it, SAP's
  `ybootstrap.jar` with Jaxen) as copies in the same storage without those classes. Red Hat
  Java doesn't keep the order of the classpath, so the bundle's copy could win, decompiled, over
  the library's own jar and its sources. A jar counts as a bundle when it has nearly all of
  another jar's classes and at least 10 of its own; two copies of one API are left as they are.

It asks first, then writes these workspace settings: `java.project.sourcePaths`,
`java.project.referencedLibraries`, `java.import.exclusions` (adds `**/hybris/**`, so SAP's
Eclipse projects in `hybris/bin` and `hybris/config` aren't imported), Gradle and Maven import
turned off, SAP's media store (`sys_<tenant>` folders) and `.log` files added to
`java.project.resourceFilters` (it matches names only, so `data` and `log` themselves can't be
listed: Java packages have those names), `java.server.launchMode` set to `Standard`, and at
least 4 GB in
`java.jdt.ls.vmargs` (2 GB runs out on a large project). If it finds a JDK of the Java version
the platform is built for (from `bin/platform/build.number`: 11 for 2011 and 2105, 17 for 2205
and 2211, 21 for `2211-jdk21`), it makes it
the default in `java.configuration.runtimes`: it looks at `hybris.tests.javaHome`, the runtimes
that setting already lists, and `JAVA_HOME`. Otherwise Red Hat Java compiles with the Java it
runs on, which is newer than SAP's libraries support (Mockito can't mock classes there). Then it
offers to restart Red Hat Java with a clean workspace (its **Java: Clean Java Language Server
Workspace**), so that it imports the classpath afresh.

The status bar item **SAP Java** shows whether Java navigation is set up, out of date or not
set up, and runs the setup or the update; the coffee button in the SAP Commerce Extensions
view does too, any time. The classpath is checked again when the loaded extensions change
(localextensions.xml, an extension added or removed), when the platform's `build.number`
changes (an upgrade), and on **Refresh Extensions**; when it's out of date, the update is
offered once per change.

In Git's read-only views of a Java file (a staged file opened from Source Control, `HEAD`, the
left side of a diff), Go to Definition and hover are answered from your working copy of the same
file: the same line where it's unchanged, else the nearest identical line. Red Hat Java doesn't
navigate in those views itself.

Until it's set up, Red Hat Java opens the project's Java files as "non-project files" and can't
follow their classes: the first Java file you open offers the setup, once per workspace, when
Red Hat Java is installed and the platform is on disk.

The settings hold paths of your machine. For a folder opened on its own they go into
`.vscode/settings.json`: when git doesn't ignore that file, the setup offers **Write and Keep
Out of Git**, which adds it to `.git/info/exclude` of your clone (the project's `.gitignore`
stays as it is); when the project has the file in git, the dialog says so. Opened through a
`.code-workspace` file, the settings go there instead.

With Test Runner for Java installed, it also adds a configuration named **SAP Commerce unit
tests** to `java.test.config`: unit tests run in the platform folder, as ant runs them, with
the `resources` folders of your extensions on the classpath. Your own configurations are
kept. Integration tests need a started platform with the junit tenant: run those from this
extension's tests in the Test Explorer (through ant).

On a project with 184 extensions: the settings take 1–3 s (packing 99 module jars the first
time), definitions into SAP's jars resolve within about a minute of a clean import, and the
Java server uses 1.5–3 GB of memory.

Red Hat Java shows a library's sources when it finds them: it downloads them from Maven Central
(into `~/.m2`) for jars that name their Maven artifact in a `pom.properties`. Jars built
without Maven, Spring's, Tomcat's and Groovy's among them, don't name it, and the search Red Hat
Java falls back on (search.maven.org) doesn't answer, so they open decompiled. **SAP Commerce:
Download Library Sources** finds those. After you agree (it's offered once, after the setup),
it looks each one up in `hybris.java.sourcesRepository` (Maven Central, or a mirror of it),
downloads the sources jars there into this extension's storage, which your workspaces share,
and adds them to `java.project.referencedLibraries`, where the setup keeps them. A library is
found from its file name and packages, and taken only when the repository's checksum is the
jar's own, so a patched build doesn't get another build's sources. Names go to the repository
only for the libraries SAP ships; those of your own extensions are looked up by checksum alone,
on Maven Central's search, a few per run (it allows about 100 lookups an hour), and not at all
when the repository is a mirror. SAP's own jars have no public sources and aren't looked up.
Each jar is asked about once (one that nothing was found for, again after 30 days), and Red Hat
Java
attaches the sources without a restart; a class it showed decompiled before may need
**Developer: Reload Window**. On a 2211 project with 586 jars, 204 needed a lookup: 124 got
sources the first time (about 90 MB, in a minute), 12 have none on Maven Central, and the rest
waited for the search, of which about 45 (Spring Integration's and ZK's builds for SAP) aren't
published there at all.

### Tests and debugging

- **Test Explorer**: the test classes of your own extensions (`@UnitTest`,
  `@IntegrationTest`, …) in `testsrc` and `web/testsrc`, grouped by extension, with run
  buttons in the editor. Runs go through ant (`ant unittests`, `ant integrationtests`, …),
  filtered to the classes you picked: running one method runs its class and shows that method's
  result. Results, failure messages and failing lines come from ant's JUnit report. Running tests
  is turned off until the workspace is trusted.
- **JUnit 5**: a class that imports `org.junit.jupiter` (`@Test`, `@ParameterizedTest`,
  `@RepeatedTest`) is listed and run like a JUnit 4 class, as long as it has one of SAP's
  test annotations. Since 2211 the platform runs tests through the JUnit 5 launcher, with the
  Jupiter and Vintage engines (`tests.runner.legacy=false`, the default). With
  `tests.runner.legacy=true` ant runs JUnit 4 and Spock only: a JUnit 5 class then gets no
  result, and the Test Explorer says why. A parameterized method's runs count as one result,
  the worst of them.
- **Debug profiles** (**Debug Test** in the Test Explorer and the editor), one per test kind,
  for unit and integration tests alike: ant runs as for a run, and the test JVM starts waiting
  for a debugger on a free port of `127.0.0.1`. When it says it listens, Debugger for Java
  attaches, and your breakpoints are hit; the results come in as for a run. The JDWP agent is
  added to `standalone.javaoptions`, the property the platform starts the test JVM with
  (the `jvmargs` of its `yunit` macro): the value that wins in your properties is passed again
  whole, with the agent at the end, so the heap and other options stay. A debug agent already
  in it is taken out. Needs Debugger for Java (and Red Hat Java, which it runs in), and
  `standalone.javaoptions` set in your properties, as the platform sets it. Stopping the run
  stops ant.
- **SAP Commerce: Run Tests of Changed Classes**: runs the tests of the Java files your branch
  changed against its base, uncommitted and untracked files included: a changed test class
  itself, and for a changed class `Foo` the tests `FooTest`, `FooUnitTest` and
  `FooIntegrationTest` in the same extension (those in `Foo`'s package, or elsewhere in the
  extension when its package has none). The base is the one of the review of type system
  changes (`hybris.review.baseBranch`, else `origin/HEAD`, `main`, `master` or `develop`);
  git is read when you run the command, and only in a trusted workspace. Unit and integration
  tests each get their ant run.
- **SAP Commerce: Go to Test or Class** (in a Java file, also in the editor's context menu): from
  a class to its test by the same names, or from a test to its class, in the same extension.
  With several, it asks which; with none, it says so.
- **SAP Commerce: Attach Debugger to Server** attaches Debugger for Java to
  `hybrisserver.sh debug`, on the port from the `tomcat.debugjavaoptions` that wins (see
  Configuration properties).
- **Ant targets as tasks** (**Tasks: Run Task** › SAP Commerce): `all`, `build`, `clean`,
  `updatesystem` and `initialize` (which asks first: it drops the database), run from the
  platform folder after setantenv with the JDK and environment of the `hybris.tests` settings.
  javac errors go to the Problems view. Other targets in `tasks.json`:
  `{"type": "hybris-ant", "target": "customize", "arguments": ["-Dx=y"]}`.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `hybris.tests.javaHome` | empty | JDK that runs ant (for example a JDK 21 for 2211-jdk21), also given to Red Hat Java by **Set Up Java Navigation** when it is of the platform's Java version. Empty uses `JAVA_HOME` from VS Code's environment. `${workspaceFolder}` is replaced. |
| `hybris.tests.environment` | `{}` | Extra environment variables for ant, for example `{"HYBRIS_OPT_CONFIG_DIR": "${workspaceFolder}/core-customize/hybris/config/_local"}`. `HYBRIS_OPT_CONFIG_DIR` is also the optional config folder the configuration properties read last. |
| `hybris.tests.antArguments` | `[]` | Extra arguments for every ant test run, for example `-Dtestclasses.suppress.junit.tenant=true`. |
| `hybris.tests.buildFirst` | `false` | Run `ant build` before the tests. Ant's test targets don't compile, so without it, build yourself after changing code. |
| `hybris.review.baseBranch` | empty | The branch the review of type system changes and **Run Tests of Changed Classes** compare with, from where this branch left it, for example `develop` or `origin/release/2026.1`. Empty: `origin/HEAD`, else `main`, `master` or `develop`. Used only in a trusted workspace. |
| `hybris.java.injectedBeanLens` | `true` | A code lens above each injected field and setter in Java (`@Resource`, `@Autowired`, `@Inject`) to the bean Spring injects there, by name or by type. Off: only the lenses on classes. |
| `hybris.java.sourcesRepository` | Maven Central | Maven repository that **Download Library Sources** looks libraries up in and downloads sources from: Maven Central, or a mirror of it in the same layout (Nexus, Artifactory). Maven Central's search, for your own extensions' libraries, is asked only with Maven Central. |
| `hybris.mcp.enabled` | `false` | Offer the project's MCP server to VS Code's agent mode (see [MCP server](#mcp-server-the-project-for-an-agent)). Off by default: it reads the whole project once more, in a process of its own. Not in an untrusted workspace. |

### Checks

There are 112 checks, in eleven kinds. `hybris-check --list-checks` prints each one with its
default severity and its setting.

| Kind | Checks | What it covers |
|---|---|---|
| `configuration` | 8 | `localextensions.xml` and `extensioninfo.xml` |
| `itemsXml` | 21 | Types, attributes, deployments and relations in `items.xml` |
| `beansXml` | 10 | Beans, enums and properties in `beans.xml` |
| `springXml` | 9 | The Spring files of your own extensions |
| `impex` | 17 | Headers, values, macros, document ids, classes and job beans in ImpEx |
| `flexibleSearch` | 13 | FlexibleSearch and Polyglot queries, in files and in Java and Groovy strings |
| `businessProcess` | 5 | Nodes and action beans of process definitions |
| `backoffice` | 7 | Backoffice config and widgets files |
| `properties` | 2 | Configuration properties |
| `localization` | 6 | Type localization files |
| `typeSystemChanges` | 14 | What the branch changes in `items.xml` against its base |

`hybris.checks.scope`: `openFiles` (default) checks ImpEx, query, business process and Groovy
files while they're open; `customExtensions` also checks every ImpEx, query, loaded process and
Groovy file of your own extensions in the background, so the Problems view lists them, and again
as they change. The queries in Java strings are checked while the file is open only. items.xml,
beans.xml, Spring XML, Backoffice config and widgets files, the configuration files, the
properties and localization checks (the keys your own Java reads among them) and the type system
changes against the base branch are always checked whole.

Every check has a setting, `hybris.checks.<kind>.<check>` (for example
`hybris.checks.impex.unknownType`), with these values: `default` (the check's own severity),
`error`, `warning`, `information`, `hint`, or `off`. A check that is off by default
(`hybris.checks.localization.missingName`, `hybris.checks.flexibleSearch.literalValue`) stays
off with `default` and is turned on by naming a severity. The Settings editor lists them by kind of
file under **SAP Commerce: … checks**; **SAP Commerce: Configure Checks** opens them. On a
problem, the quick fixes **Turn off this check** and **Change this check's severity…** write the
setting into the workspace settings (the user settings without a folder). Changes show in the
Problems view at once. Syntax errors of ImpEx and queries stay errors.

```json
{
  "hybris.checks.impex.unknownConfigProperty": "off",
  "hybris.checks.itemsXml.reservedTypecode": "error"
}
```

### ImpEx formatting

| Setting | Default | What it does |
|---|---|---|
| `hybris.impex.format.alignment` | `headerAndValues` | Line up the `;` columns with the header (a table), among the values only (`values`), or not at all (`none`) |
| `hybris.impex.format.spaceBeforeSemicolonInHeader` / `…InValues` | `false` / `false` | A space before each `;` of header lines, value lines |
| `hybris.impex.format.spaceAfterSemicolonInHeader` / `…InValues` | `true` / `true` | A space after each `;` |
| `hybris.impex.format.afterCommaInParameters` | `keep` | After `,` in `catalogVersion(catalog(id), version)`: `keep` as written, `space`, `none` |
| `hybris.impex.format.afterCommaInModifiers` | `keep` | After `,` in `[unique=true, lang=en]` |
| `hybris.impex.format.aroundEquals` | `keep` | Around `=` in modifiers |
| `hybris.impex.format.aroundPipe` | `keep` | Around `|` between alternatives |
| `hybris.impex.format.insideParentheses` / `insideSquareBrackets` | `keep` | Inside `( )` and `[ ]` of header cells |
| `hybris.impex.format.maxBlankLines` | `-1` | Blank lines kept in a row; `-1` keeps all (never inside a value) |
| `hybris.impex.format.formatterMarkers` | `true` | Leave the lines between `# @formatter:off` and `# @formatter:on` alone |

The defaults give what the formatter always did. The IntelliJ plugin's defaults are
`spaceBeforeSemicolonInValues: true`, `afterCommaInParameters`, `afterCommaInModifiers`,
`aroundEquals` and `aroundPipe`: `space`, `insideParentheses` and `insideSquareBrackets`:
`none`, `maxBlankLines: 2`, `formatterMarkers: false`. Its option for spaces after `,` inside
values has no equivalent
here: this formatter doesn't change values. The mode and the type always get one space between
them.

### Settings of other extensions

The extension also sets defaults for settings of others. Your own values of these add to
them; set a pattern to `false` to turn it off.

- `files.readonlyInclude`: the SAP and generated folders above.
- `search.exclude` and `files.watcherExclude`: `hybris/data`, `hybris/log` and `hybris/temp`,
  which hold the media store, databases, Solr indexes, logs and build output, never sources.
  On a used system the media store alone can hold millions of files.
- `xml.symbols.excluded`: `items.xml`, `beans.xml`, `-spring.xml`, `-backoffice-config.xml`,
  `-backoffice-widgets.xml`, `localextensions.xml`, `extensioninfo.xml` and the XML files in
  `process` and `processes`
  folders, so that Red Hat XML's element outline gives way to this extension's for those
  files. This one is a list: your own value replaces it, so copy these patterns into it. (A
  Spring or process file with another name gets both outlines.)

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
| SAP Commerce: Run Tests of Changed Classes | Run the tests of the Java files the branch changed against its base |
| SAP Commerce: Go to Test or Class | In Java: from a class to its test, or from a test to its class |
| SAP Commerce: Open Row as FlexibleSearch Query | In an ImpEx file: the query for the row under the cursor |
| SAP Commerce: Move ImpEx Column Left, Move ImpEx Column Right | In an ImpEx file: move the column under the cursor, its values with it |
| SAP Commerce: Insert ImpEx Column After | In an ImpEx file: an empty column after the one under the cursor |
| SAP Commerce: Remove ImpEx Column | In an ImpEx file: remove the column under the cursor and its values |
| SAP Commerce: Set Up Java Navigation | Give Red Hat Java the project's classpath, so SAP's classes in jars resolve |
| SAP Commerce: Download Library Sources | Sources for the libraries Red Hat Java opens decompiled, from Maven Central or a mirror |
| SAP Commerce: Go to items.xml or beans.xml | In Java: the declaration of the Model class, enum or DTO under the cursor |
| SAP Commerce: Show Item Type Hierarchy | In Java: the Type Hierarchy view of the item type of the Model class, or the query's type, under the cursor |
| SAP Commerce: Show Process Flow | In a business process file: a picture of its nodes and transitions beside the editor |
| SAP Commerce: Review Type System Changes | What the branch changes in items.xml against its base, and whether `ant updatesystem` is enough |
| SAP Commerce: Configure Checks | Open the settings of the checks |
| SAP Commerce: Get Started | Open the walkthrough |

Click **SAP Commerce** in the status bar to see what was found.

## Command line: hybris-check

`hybris-check` runs the extension's checks without VS Code, for a pipeline or a script. It
loads the project as the language server does and reports what the Problems view shows with
`hybris.checks.scope` set to `customExtensions`, with the check settings of the project's
`.vscode/settings.json`. It needs Node 22.13 or later, and nothing else.

It's one file, `dist/hybris-check.js`, inside the extension. Installed, it's in
`~/.vscode/extensions/local.vscode-hybris-<version>/dist/hybris-check.js`. A `.vsix` is a zip,
so a pipeline can take it out of the package:

```bash
unzip -p vscode-hybris.vsix extension/dist/hybris-check.js > hybris-check.js
node hybris-check.js path/to/repository
```

```text
core-customize/hybris/bin/custom/shop/shopcore/resources/impex/products.impex:12:15: error: Unknown type "Prodcut" [impex.unknown-type]
core-customize/hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-process.xml:9:38: warning: No Spring bean or alias "checkWarantyAction" in the core context [businessProcess.unknown-bean]
1 error, 1 warning, 0 infos in 2 files; 184 extensions, 5.1 s
```

`hybris-check [folder] [options]`. The folder is the current one by default. The installation
is found in it as the editor finds it in a workspace folder: the folder itself, `hybris/` or
`core-customize/hybris/` below it; if none is there, every `hybris` folder up to four levels
down. Several installations are all checked, in one report. With none, it stops with exit code 2.

| Option | What it does |
|---|---|
| `--format text\|json\|sarif` | The report's format. Default `text` |
| `--output <file>` | Write the report there instead of stdout |
| `--workspace <file>` | Also read the `settings` block of a `.code-workspace` file; `.vscode/settings.json` of the folder wins over it |
| `--scope customExtensions\|openFiles` | Which ImpEx, query, process and Groovy files are checked. Default: `hybris.checks.scope` if the settings set it, else `customExtensions` |
| `--check <kind.code>=<severity>` | One check's severity: `error`, `warning`, `info`, `hint`, `off` or `default`, over the settings, for example `--check impex.unknown-type=warning`. The setting's name works too (`impex.unknownType`). Can be given more than once |
| `--changed [<branch>]` | Only the problems of files the branch changes (see below) |
| `--min-severity error\|warning\|info\|hint` | Leave out problems below this. Default `info`: hints are left out, as the Problems view leaves them out |
| `--fail-on error\|warning\|info\|hint\|none` | Exit with 1 when a reported problem is at least this. Default `error` |
| `--no-java` | Skip the queries in the strings of your own Java files |
| `--cache-dir <folder>` | Keep the parsed files there between runs. Default: none |
| `--quiet` | Only errors on stderr, no progress |
| `--list-checks` | Every check with its default severity and its setting |
| `--help`, `--version` | |

The report goes to stdout (or `--output`), what the run does to stderr. Exit codes: 0 when no
reported problem is at or above `--fail-on`, 1 when one is, 2 for a usage error, a folder
without an installation, a settings file it can't read, or an installation that can't be
loaded.

What it reads from the settings: `hybris.checks.*` (each check's severity and the scope),
`hybris.tests.environment` (its `HYBRIS_OPT_CONFIG_DIR`, with `${workspaceFolder}` as the folder)
and `hybris.review.baseBranch`. `HYBRIS_OPT_CONFIG_DIR` in the process's environment wins over the
setting, as it does for the platform: in a pipeline, set it to the environment's config folder.
Your user settings aren't read: only the folder's `.vscode/settings.json` and a `--workspace`
file.

What it reports, and how that differs from the Problems view:

- The same problems as the Problems view with the scope `customExtensions`, with the same
  ranges, severities and messages: the configuration, items.xml, beans.xml, Spring XML,
  Backoffice, properties and localization checks of the whole project, and every ImpEx, query,
  loaded process and Groovy file of your own extensions.
- Also the queries in the strings of your own Java files (their source folders, not `gensrc`).
  The editor checks a Java file only while it's open; the command line checks them all, as if each
  were open. `--no-java` leaves them out, which saves little: a second thread checks them while
  the rest is read (0.2 s on a project with 5,500 own Java files).
- The review of type system changes against the base branch (the `typeSystemChanges` checks) only
  with `--changed`, since it needs git. The editor shows it in a trusted workspace.
- Syntax errors of ImpEx and queries are reported as `<kind>.syntax`, as errors.

`--changed`: only the problems of the files that differ between the merge base with the branch
and the working tree, uncommitted and untracked files included, and the review against the same
base. The branch is a branch name, tried as it is and then on `origin`: `--changed develop`,
`--changed=origin/release/2026.1`. Without one: `hybris.review.baseBranch`, else `origin/HEAD`,
else `main`, `master` or `develop`. `--changed` takes the next argument as the branch unless it
starts with `-`, so put the folder first (`hybris-check . --changed`) or write
`--changed=<branch>`. A problem in a file the branch doesn't change isn't shown, even when a
change causes it (a type removed in one file and still used in another). It runs git read-only,
with the same options as the editor's review; it's the only time git runs. With no base found it
stops with exit code 2.

The JSON report (`--format json`) has this shape; `version` changes when a field changes or
goes:

```json
{
  "version": 1,
  "tool": { "name": "hybris-check", "version": "0.18.0" },
  "projects": [{ "hybrisDir": "core-customize/hybris", "platform": true, "extensions": 184, "ownExtensions": 25 }],
  "scope": "customExtensions",
  "java": true,
  "changed": { "ref": "origin/main", "mergeBase": "4f1c…", "files": 12 },
  "minSeverity": "info",
  "counts": { "error": 1, "warning": 1, "info": 0, "hint": 0, "files": 2 },
  "problems": [
    {
      "path": "core-customize/hybris/bin/custom/shop/shopcore/resources/impex/products.impex",
      "range": { "start": { "line": 12, "column": 15 }, "end": { "line": 12, "column": 22 } },
      "severity": "error",
      "kind": "impex",
      "code": "unknown-type",
      "message": "Unknown type \"Prodcut\""
    }
  ]
}
```

Paths are relative to the folder, with `/` (a file outside the folder, such as one of an optional
config folder elsewhere, keeps its absolute path); a file inside a jar is `<jar>!/<entry>`.
Lines and
columns count from 1 (columns in UTF-16 code units, as the editor counts them); the end is just
after the last character. `changed` is `null` without `--changed`. Problems are sorted by path
and position.

The SARIF report (`--format sarif`) is SARIF 2.1.0 with one run: a rule for each check (`id`
`kind/code`, the check's description, its default level; checks that are off by default have
`enabled: false`), and a result for each problem with its level (`error`, `warning`, or `note`
for information and hints), its message and a location relative to the folder
(`uriBaseId: SRCROOT`). Run it from the repository's root so the paths are the repository's.
GitHub code scanning takes such a file through the `github/codeql-action/upload-sarif` action
(not tried here):

```yaml
- name: SAP Commerce checks
  run: |
    unzip -p vscode-hybris.vsix extension/dist/hybris-check.js > hybris-check.js
    node hybris-check.js . --format sarif --output hybris-check.sarif --fail-on none
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: hybris-check.sarif
```

And as a gate on a merge request, failing on errors in the files it changes:

```bash
node hybris-check.js . --changed origin/develop
```

Speed, measured on two real 2211 projects (the whole process, three runs each): 2.0 s on one
with 152 extensions, 5.1 s on one with 184 extensions and 5,500 own Java files (4.9 s with
`--no-java`). A `--cache-dir` saves 0.6–0.9 s on the next runs (11 and 16 MB). It waits for the
jars' classes and the other files the checks need, as the editor does in the background after it
starts, and reads nothing the checks don't need. Meanwhile (not with `--changed`) a second
thread checks the queries in
the Java files. It writes nothing into the project: `--output` and `--cache-dir` inside the
installation are refused.

## MCP server: the project for an agent

`hybris-mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server over stdio. It
gives an agent (Claude Code, VS Code's agent mode, any MCP client) the facts the extension's
hovers and Find References show, as tools, so it can ask instead of searching through every
extension: which extensions are loaded and why, a type as the extensions merge it, a DTO, the
Spring bean a name means in a context, where something is used, and whether a piece of ImpEx or
a query is right. It reads the project as the language server does and answers from the same
indexes. It needs Node 22.13 or later, and nothing else.

| Tool | What it answers |
|---|---|
| `extensions` | The loaded extensions in load order (your own by default, `area` for others), or with `name` one extension: whether and why it's loaded (the chain from `localextensions.xml`), its folder, what it requires and what requires it, its web module and Spring context |
| `item_type` | A type as the extensions merge their items.xml: where it's created and extended, supertypes, deployment, the Model class, attributes (own and inherited, type, modifiers that aren't the default, extension and line), relations, indexes, the interceptors that run for it, subtypes; an enum's values. `attribute` for one attribute in full, `detail` for relation ends, index keys and each interceptor |
| `dto` | A beans.xml bean, enum or event (full or simple class name): where it's declared and extended, superclasses, properties with type, extension and line, the generated class |
| `spring_contexts` | The global context, the core context and each web context, with the id `spring_bean` takes |
| `spring_bean` | The bean a name means in a context (`core`, `web:<extension>`, or a word of the web extension's name): each step of the alias chain, the definition it ends at with its class, what it replaces, whether the winner is certain or only decided by load order, a converter's populators in order, and the other contexts where the name means another bean |
| `references` | Where a type, an attribute (`Type.qualifier`), a bean, a DTO or a property is used, as Find References finds it, counted by kind of file and grouped by file, up to `limit` |
| `check_impex` | The problems of an ImpEx text given as a string, checked as the editor checks an `.impex` file, with lines and columns inside the text and the quick fixes the editor would offer |
| `check_query` | The same for a FlexibleSearch or Polyglot query |
| `project_problems` | What `hybris-check` reports with the scope `customExtensions` (whatever `hybris.checks.scope` says), errors first, filtered by path prefix, kind of check, code and severity, with the totals |
| `property` | A configuration property's value that wins, expanded, and every file that sets it in the order the platform reads them |
| `reload` | Reads the settings and the whole project again |

Paths in answers are relative to the project folder, with the line (`path:line`). A list of
attributes or properties gives each one's line in its extension's items.xml or beans.xml, named
once in `itemsFiles` or `beansFiles`. Answers are small by default: a `limit` (and in `item_type`
a `detail` flag) gives more, and `notes` says what was left out. A name that doesn't exist is an
error that lists the closest names (`property` answers `defined: false` with `similar` keys
instead).

### Adding it to Claude Code

The server is `dist/hybris-mcp.js` inside the extension: installed, it's
`~/.vscode/extensions/local.vscode-hybris-<version>/dist/hybris-mcp.js`; from a `.vsix`:

```bash
unzip -p vscode-hybris.vsix extension/dist/hybris-mcp.js > ~/bin/hybris-mcp.js
```

Then, in the project's folder (the one with `hybris/` or `core-customize/`):

```bash
claude mcp add --transport stdio --scope project hybris -- node ~/bin/hybris-mcp.js .
```

which writes `.mcp.json` in the folder, or write it yourself:

```json
{
  "mcpServers": {
    "hybris": {
      "command": "node",
      "args": ["/Users/you/bin/hybris-mcp.js", "."],
      "env": { "HYBRIS_OPT_CONFIG_DIR": "hybris/config/optional" }
    }
  }
}
```

`--scope local` (the default) keeps it to you instead of the project's `.mcp.json`. The folder is
the server's first argument; `.` is the folder Claude Code starts it in. The `env` line is only
for an optional config folder that `.vscode/settings.json` doesn't name in
`hybris.tests.environment`.

### In VS Code

With **`hybris.mcp.enabled`** on, the extension offers the server to VS Code's agent mode itself
(as **SAP Commerce project** in VS Code's list of MCP servers, or **SAP Commerce: <folder>** with
several), one per workspace folder that holds
an installation, started with VS Code's own Node and the workspace's settings. It's off by
default: the server reads the whole project once more, in a process of its own, with about the
memory of the language server (0.4 GB on a project with 152 extensions, 1.2 GB on one with 184).
It's not offered in an untrusted workspace. Its parsed files are kept in the workspace's storage
folder.

### How it reads the project

- **Which project:** `hybris-mcp [folder]` (default: the current folder) finds the installation as
  `hybris-check` does, and reads the same settings from `.vscode/settings.json` (and
  `--workspace <file>`): the checks' severities and `hybris.tests.environment`'s
  `HYBRIS_OPT_CONFIG_DIR`; that variable in the server's environment wins. With several
  installations below the folder, the tools answer for the first, say so in `notes`, and take a
  `project` argument (the hybris folder, relative to the folder). With no installation in the
  folder the server keeps running, and each tool says so.
- **Loading:** it answers the client at once and reads the project in the background from the
  start; a tool call waits for what it needs. On the two projects above, the first answer of
  `extensions` comes 0.8 s and 1.2 s after the server starts, the first that needs the jars
  (`spring_contexts`, `spring_bean`, `check_impex`) 2.1 s and 3.9 s after; later calls take a few
  milliseconds. The first `project_problems` checks every file (a few seconds on a large
  project); later ones reuse that until a file changes.
- **Changes:** it watches the installation's files (`fs.watch`, recursive) and takes in what
  changed before each call, as the language server takes in what VS Code's watcher reports:
  an items.xml in under 10 ms, a Spring file in 40–110 ms, a changed `extensioninfo.xml` reads the
  project again. A change written less than a few tens of milliseconds before a call may be
  missed by that call. On Linux only `bin/custom` and `config` are watched (a recursive watch there
  puts a watch on every folder), with an optional config folder elsewhere; call `reload` after
  changing a settings file or the jars, and on Linux SAP's files. When the watcher can't run,
  every answer says so in `notes`.
- **Options:** `--workspace <file>`, `--cache-dir <folder>` (parsed files kept between runs; not
  inside an installation), `--no-watch`, `--help`, `--version`.

### What it does and doesn't do

It reads the project's files and writes nothing into the project; with `--cache-dir` it writes
its cache there, outside the installation. It runs no other program (no git, no ant), opens no
network connection and sends nothing anywhere: the client talks to it over stdin and stdout,
and its log goes to stderr. The ImpEx and query texts it checks stay in memory. A
`pathPrefix` outside the project folder is refused. It doesn't give out file contents (the
agent has its own tools for that). Values of property keys whose names look like secrets are left
out: names with `passw`, `pwd`, `secret`, `token` or `credential`, and an API, access or private
key (`api.key`, `accessKey`, `private_key`). They're left out of another key's expanded value
too, where a `${…}` refers to one. A secret written into the value of a key with another name
isn't recognised. What a client does with the answers, such as
send them to a language model, is up to the client.

It speaks the protocol revision 2026-07-28 (each request names its version; `server/discover`)
and, after an `initialize`, 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05. It has tools only:
no resources, prompts or logging.

## Known limitations

- items.xml, beans.xml and business process files have languages of their own (for their
  icons), so `[xml]` settings and other extensions that work on `xml` only don't apply to them.
  To keep one as plain XML: `"files.associations": { "*-items.xml": "xml" }` (or
  `*-beans.xml`, `*-process.xml`, `*Process.xml`).
- Tried on macOS only. On Windows, paths, drive letters and the ant command (`setantenv.bat`,
  `ant.bat`) are handled, but haven't been run there; Linux hasn't been tried either.
- Ant's test targets don't compile; build first, or turn on `hybris.tests.buildFirst`.
- Tests in `backoffice/testsrc` and `acceleratoraddon/web/testsrc` aren't listed in the Test
  Explorer (it reads `testsrc` and `web/testsrc`), so Run Tests of Changed Classes doesn't pick
  them. Abstract test classes aren't listed either. `@TestFactory` and `@TestTemplate` methods
  aren't listed (the class still runs whole).
- A debug run was tried on a copy of a 2211 project, not on every layout. Debugger for Java
  stops at breakpoints by class and line; without **Set Up Java Navigation** the stack shows no
  source for the test's frames.
- Queries built in Java from variables are checked only where they're known, and their aliases
  aren't renamed. Neither is a SQL alias outside braces (`… FROM ({{ … }}) x`, then `x.pk`).
- Beans that Java declares are read as Spring reads them in the common cases, not all of them:
  your own stereotype annotations (an annotation that carries `@Component`), the filters of
  `@ComponentScan`, nested classes, `**` in a `classpath*:` import, and bean names given by a
  constant (`@Component(Names.X)`) aren't followed. An XML bean is read as a configuration
  class only when its class name ends in `Config` or `Configuration`, and its source is looked
  for in the same extension. Jars in `WEB-INF/lib` (third-party libraries) aren't read.
- Spring XML checks don't see beans registered in code (a bean factory post processor's), or
  check constructor arguments.
- Configuration properties come from the files only: `y_` environment variables,
  `HYBRIS_RUNTIME_PROPERTIES`, the runtime property files, the cloud's configuration
  (`manifest.json` and the Cloud Portal) and the tenants' own files aren't read. An optional
  config folder outside the workspace isn't watched: a change there shows after
  **Developer: Reload Window**. A key built from a variable or a method call, a constant
  of another class, and Spring XML files that no context reads (test contexts) aren't followed.
- Java navigation covers one SAP Commerce installation per workspace, and source folders
  inside the workspace folder only. The settings hold absolute paths (the packed jars are in
  this extension's storage), so they belong to your machine: don't commit them.
- What the hovers say the platform makes out of beans (interceptors, the order of populators,
  merge directives), the rules of type localization files, of OCC field-level mappings and of
  Backoffice widgets were read in SAP's classes and compared with the files of real projects,
  not with a started server. Only the web-context rule of populator modifications was tried on
  one.
- The review against the base branch compares items.xml files, not a database: what an update
  does was read from SAP's classes, not tried on a started server. It doesn't see a database
  that differs from the base branch (an update never run, a column altered by hand), types other
  extensions change in SAP's files, or `ordered` (listed, not reported). Only `items.xml` files of
  extensions on disk are compared; a file renamed or moved counts as removed and added. In an
  untrusted workspace it's off.
- The MCP server was tried with its own test client on two real projects, and with Claude Code
  on the test project (it answered two questions through the tools), not with VS Code's agent
  mode. VS Code asks the extension for the server; starting it from VS Code's MCP list wasn't
  tried. It answers for one installation per call.
- On the first start (no cache yet), the components and configuration classes in SAP's jars
  are read after the project loads; beans from them resolve a moment later.
