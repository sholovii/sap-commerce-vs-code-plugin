# Test fixtures

Synthetic SAP Commerce projects used by the tests. Everything here is written by us.
The files under `bin/platform` and `bin/modules` imitate the shape of SAP's files but
are tiny stubs. Never copy SAP files, or code from real projects, into this folder.

When a chunk needs a new case, add it here and list it below.

## `shop/`

A standard layout: `hybris/bin/{platform,modules,custom}` and `hybris/config`.

| Area | Extensions |
|---|---|
| Platform (`bin/platform/ext`, always loaded) | `core`, `catalog` |
| Modules (`bin/modules/commerce-services`, `bin/modules/backoffice-framework`) | `commerceservices`, `commercefacades`, `unusedservices`, `backoffice` |
| Custom (`bin/custom`) | `shopcore`, `shopfacades`, `shopocc`, `shopextras`, `shopbackoffice` |

Cases it covers:

- **`localextensions.xml` forms.** A path with `autoload="false"` (extensions found by
  name), a path with `autoload="true"` (`custom/autoloaded`, which loads `shopextras`),
  extensions listed by `name`, and one listed by `dir` (`shopocc`).
- **Dependencies.** `commerceservices` isn't listed in `localextensions.xml`; it's loaded
  because `shopcore` requires it. `unusedservices` is on disk but nothing loads it.
- **Type system.** Item hierarchy `Item → ExtensibleItem → LocalizableItem → GenericItem`.
  `Product` is declared in `core` and gets attributes from `catalog` (`catalogVersion`),
  `commerceservices` (`summary`) and `shopcore` (`warrantyYears`). `Warranty` is declared
  in `shopcore` and extended by `shopextras`. Also: atomic, collection and map types, a
  localized attribute, an enum declared in `core` and extended in `shopcore`, a one-to-many
  and a many-to-many relation, a subtype (`ShopProduct`), deployments and an index.
- **Beans.** `ProductData` declared in `commercefacades` and extended in `shopfacades`;
  a new bean (`WarrantyData`) and an enum (`WarrantyBadge`).
- **Spring.** Aliases overridden by load order (`commercePriceService`: `commerceservices`
  then `shopcore`), `parent` beans, `modifyPopulatorList`, `@Resource(name=…)` in Java,
  and a web context (`shopocc/web/webroot/WEB-INF/web.xml`) that overrides
  `warrantyFacade` only for the web. `shopoccWarrantyMapper` points to a class that
  doesn't exist, on purpose.
  `shopextras` defines `productReviewPopulator`, a bean of `commercefacades`, which it doesn't
  require: the Spring check of definitions the load order decides reports it.
- **Java-declared beans.** Component scans in `shopcore-spring.xml` (process actions, an
  abstract class that isn't registered) and in the web context (`WarrantyPageController`).
  `web.xml` names a configuration class for its v2 servlet (`WebConfig`: `@ImportResource` of
  `shopocc-v2-servlet.xml`, `@Bean` methods, `@Import` of `ApiDocsConfig`, which scans
  `occ.v2`); `BaseShopController` is an abstract base in no scanned package.
  `WarrantyConfig` is a configuration class declared as an XML bean. A `classpath*:` import
  with a pattern loads `shopextras`' OCC-style web config.
- **Injected beans.** `WarrantyReminderJob` (shopcore) has a bare `@Resource` field named as an
  alias (`warrantyService`), an `@Autowired` field whose bean is of its type
  (`warrantyNotifier`), an `@Autowired` field with a `@Qualifier`, a `@Resource` field no bean
  is named after (`extendedWarrantyService`: by type, `defaultWarrantyService`), an `@Autowired`
  field named after a bean of another class (`warrantyReminderSettings` of type
  `WarrantyNotifier`: by type, `warrantyNotifier`), an `@Autowired` setter whose parameter is
  named as an alias of a `util:list` and a `@Resource` setter of a `util:map`'s property.
  `WarrantyClaimService` (no bean) injects by type: `WarrantyClaimHandler`, which one bean of
  another name implements; `WarrantyExporter`, which two beans implement (`Spring beans: 2`);
  `WarrantyLabeler`, of which `shopWarrantyLabeler` is `primary="true"`, also for a field named
  after the other bean of the type (`plainWarrantyLabeler`); a `List<WarrantyExporter>` (no lens).
  `WarrantyPageController` (shopocc's web code) has a bare `@Resource` field, `warrantyFacade`,
  which the web context gives another bean, and an `@Autowired` `WarrantyController`, whose only
  bean is in the web context.
- **Compiled classes.** `commercefacades/bin/commercefacadesserver.jar` and
  `commerceservices/classes` hold components and a configuration class without sources,
  compiled from `fixtures/compiled` by its `build.sh` (stand-in Spring annotations, our own
  classes). The modules' Spring files scan their packages. `AbstractSampleHelper` has a
  setter (`setPriority`) and two methods that aren't ones (static, two parameters), for the
  Spring property check.
- **Interceptors.** `core-spring.xml` maps a validator to `Item` (so every type has it) and
  defaults to `Product` under `productDefaultsMapping`, a bean `shopcore-spring.xml` replaces by
  name with its own interceptor. `shopcore-spring.xml` maps one class of two kinds (prepare and
  validate) to `Warranty` with `order` 10, a prepare interceptor by its superclass to `Product`
  with `order` 1, one to `ShopProduct` with `Ordered.HIGHEST_PRECEDENCE` (it runs before its
  supertype's), a validator to `ShopProduct` with `p:` attributes whose `replacedInterceptors`
  takes out the platform's validator, and a mapping without a name whose interceptor is an inner
  bean and whose `typeCode` is `ProductModel._TYPECODE`. Stubs of SAP's interceptor interfaces,
  `InterceptorMapping` and the platform's two interceptors are in `bin/platform/ext/core/src`.
- **Converters and populators.** `core-spring.xml` has the platform's two post processors and
  abstract beans (`modifyPopulatorList` is in `commerceservices`), with stubs of their classes in
  `bin/platform/ext/core/src/de/hybris/platform/converters`. `commercefacades` declares
  `productSearchConverter` (an alias) with a populator listed twice, a populator list and a
  configurable populator (`productConfiguredPopulator`, options `BASIC` and `PRICE`).
  `shopfacades` has a child converter (`merge="true"`, one populator an inner bean), a
  `modifyPopulatorList` that takes one populator out of commercefacades' converter and adds
  another (its child gets both), one with `p:` attributes on the populator list, and two
  `configurablePopulatorModification` beans (one replaces `PRICE`, one adds `WARRANTY`).
  `shopextras` (its own `project.properties` and `shopextras-spring.xml`) changes the same
  converter; it doesn't require `shopfacades`, so the order of the two isn't certain. shopocc's
  web context has its own `productSearchConverter`, and a `modifyPopulatorList` that changes
  nothing there (no post processor in the web context).
- **Merge directives.** `core-spring.xml` has the platform's list and map merge post processors
  and the abstract `listMergeDirective` and `mapMergeDirective`, with stubs of their classes in
  `bin/platform/ext/core/src/de/hybris/platform/spring/config`. `shopcore` has a `<util:list>`
  under an alias (`warrantyChecks`), a `<util:map>` with a list as one value, and
  `WarrantyNotifier` with a list property; its directives add by the list's own name with
  `beforeBeanNames`, replace one map value, add to the list value, and add to the property. The
  directives of `shopfacades` and `shopextras` name the list by its alias (applied after the one
  by name; the two don't require each other, so their order isn't certain); `shopfacades` adds to
  `defaultProductConverter`'s `populators` (before its `modifyPopulatorList`) and has one without
  `depends-on`. shopocc's web context declares only the list post processor: its list directive
  changes the core context's list, its map directive changes nothing.
- **OCC field-level mappings.** `commercefacades-spring.xml` has the abstract
  `fieldSetLevelMapping` (with a stub of `FieldSetLevelMapping` in `bin/platform/ext/core/src`)
  and a mapping of `ProductWsDTO` in the core context. `commercefacades-beans.xml` declares
  `ProductWsDTO` and `OrderEntryWsDTO`; the price, `PriceWsDTO` with its superclass
  `AbstractPriceWsDTO`, is only in `commercefacadesserver.jar` (compiled from `fixtures/compiled`).
  `shopocc/resources/shopocc-beans.xml` declares `WarrantyWsDTO`, `WarrantyListWsDTO` (a list
  and a map) and `ShopProductWsDTO` (extends `ProductWsDTO`), and adds `warrantyYears` to
  `ProductWsDTO`. shopocc's web context imports `WEB-INF/config/v2/dto-level-mappings-v2-spring.xml`:
  mappings by `parent` and by `class`, nesting, a map's parentheses, a value over several lines,
  levels used inside a value and in parentheses, a mapping that adds to the core context's one of
  `ProductWsDTO` and defines a level of its own (`EXTENDED`), used from `OrderEntryWsDTO`. Every
  field exists; the tests make the unknown ones in the editor.
- **Spring XML checks.** The Spring files have no problems; the tests rely on that, and make
  their problems in the editor without saving. The classes the Spring files name exist: stubs
  of `WarrantyMapper` and `WarrantyCodeValidator` in `shopocc/web/src` (shopextras' web file is
  read in shopocc's web context), and SAP's `ProcessDefinitionResource` in
  `bin/platform/ext/core/src`.
- **Business process.** `shopcore/resources/shopcore/processes/warranty-process.xml`, loaded by
  a `ProcessDefinitionResource` in `shopcore-spring.xml`, with actions from component scans.
  It has no problems; the tests rely on that. `warranty-claim-process.xml`, loaded by a second
  `ProcessDefinitionResource` at the end of `shopcore-spring.xml`, has every node kind for the
  flow preview: a loop back from a wait with cases and a timeout, a split and its join, a notify,
  a script action, `onError`, and an action nothing leads to (its one hint).
- **Generated code.** Model classes, an enum and DTOs in
  `bin/platform/bootstrap/gensrc`, and generated constants in `shopcore/gensrc`.
- **Configuration properties.** `shop.warranty.default.years` is set in `shopcore`'s
  `project.properties` and again in `config/local.properties` (which wins), and once more in
  `config/optional/10-local.properties`, read when the tests name `config/optional` as
  `HYBRIS_OPT_CONFIG_DIR`; `config/optional/readme.properties` isn't a `NN-local.properties`
  file, so the platform doesn't read it. `bin/platform/resources/advanced.properties` sets
  `shop.warranty.reminder.days`, which `shopcore` replaces. `WarrantyReminderSettings` in
  `shopcore` reads keys through `Config`, `getConfiguration()` with a constant of the class,
  and `@Value`, and one with a default that no file sets; a bean of `shopcore-spring.xml` reads
  a `${…}` placeholder. Every key read without a default is set: the property checks find
  nothing, and the tests make their problems in the editor.
- **Type localization files.** `shopcore/resources/localization/shopcore-locales_en.properties`
  and `_de` name shopcore's types, attributes, enum values and relation (keys in mixed case,
  `type.Product.warrantyYears` for an attribute shopcore adds to core's type, a description of an
  attribute, and one key that isn't a type's); `core/resources/localization` names `Product`,
  its `code` (which `ShopProduct` inherits) and an enum value in both languages. Several of
  shopcore's attributes and both relation ends have no name, for the check that's off by default;
  otherwise the files have no problems, and the tests make theirs in the editor.
- **ImpEx.** Macros, `$config-` macros backed by `project.properties` and
  `config/local.properties`, nested references, modifiers, quoted and multi-line values,
  a BeanShell line, `UPDATE` and `REMOVE` blocks, and a user rights section.
  `essentialdata-jobs.impex` has a `ServicelayerJob` whose `springId` is a row's value and the
  column's default (`warrantyReminderJob`, a bean of `shopcore-spring.xml`), a `Trigger` with a
  cron expression, products with a `&productRef` column that warranties use (one defined further
  down), a translator given by a macro (`WarrantyYearsTranslator`, a source of `shopcore`) and a
  cell decorator in `commercefacadesserver.jar`. `core-items.xml` has stubs of the cron job types
  (`Job`, `ServicelayerJob`, `CronJob`, `Trigger`), at its end. `sampledata-scripts.impex` has
  script lines in BeanShell, Groovy and JavaScript, a quoted one over several lines, and the
  `beforeEach:`, `afterEach:` and `if:` markers with their ends. All four files validate without
  problems; the ImpEx tests rely on that, and on the line numbers of the declarations in
  `shopcore-items.xml` and `core-items.xml`.
- **FlexibleSearch.** A `.fxs` file (a join, a localized attribute, a parameter), a `.pgq`
  Polyglot query, and a query built from `WarrantyModel` constants in
  `DefaultWarrantyService`. A Groovy script, `shopcore/resources/scripts/warrantyCleanup.groovy`
  (a `#!` line, comments with quotes, a constant in single quotes, and a triple-quoted query over
  several lines with `${WarrantyModel._TYPECODE}`, a `\` that joins two lines and a `${prefix}`
  part). Both query files and the script validate without problems; `lang.packs` in
  `bin/platform/project.properties` gives the languages (`en`, `de`). `Item` declares `pk`,
  as the platform does.
- **Backoffice config.** `shopcore/resources/shopcore-backoffice-config.xml`: an explorer
  tree, a list view (a path column and a renderer column), an editor area, an advanced search
  and a create wizard for `Warranty`, merged by type and by module. It has no problems; the
  tests rely on that.
- **Backoffice widgets.** `backoffice` (a stub of the Backoffice's extension, required by
  `shopbackoffice`) has the main widget tree in `resources/backoffice-widgets.xml` (`mainSlot` with
  `explorerTree` and `editorArea`, which has a virtual output socket and a child `editorToolbar`,
  and a `STUB_` connection), importing `backoffice-widgets/backoffice-notification-widgets.xml`
  (an extension adding `notificationArea`). `web/webroot/WEB-INF/lib/cockpitcore-fixture.jar`,
  packed by `fixtures/compiled/build.sh` from `fixtures/compiled/backoffice-resources`, holds a tiny
  `schemas/widgets.xsd` of our own (for the Red Hat XML test) and five definitions (four widgets and
  the action `cockpit.actions.sync`, whose sockets give it a stub). `shopbackoffice` (meta
  `backoffice-module`) has `resources/shopbackoffice-backoffice-widgets.xml`: extensions of
  `mainSlot` (adding `warrantyPanel` with a virtual socket) and of `editorArea` (a `remove`),
  connections to SAP's widgets, to a stub and to a virtual socket, and an import of
  `shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml`; the panel's definition is
  on disk in `backoffice/resources/widgets/warrantypanel/definition.xml` and extends a definition in
  the jar. Every id and socket resolves and the files have no problems; the tests rely on that and
  make their problems in the editor.
- **Tests.** One `@UnitTest` and one `@IntegrationTest` class in `shopcore/testsrc`, and a
  JUnit 5 `@UnitTest` class (`DefaultWarrantyFacadeTest`, with a `@ParameterizedTest`) in
  `shopfacades/testsrc`. Each tests a class of its name (`DefaultWarrantyService`,
  `DefaultWarrantyFacade`), for Go to Test or Class and the tests of changed classes.
  `bin/platform/setantenv.sh` and `bin/platform/apache-ant/bin/ant` are fakes: the "ant"
  writes a JUnit report into `hybris/log/junit` (ignored by git) for the classes named in
  `-Dtestclasses.packages` (`DefaultWarrantyServiceTest` when none is), the JUnit 5 class with
  the names the platform's JUnit 5 launcher writes (`name()`, `name(String)[1]`) and left out
  when `HYBRIS_FAKE_NO_JUNIT5` is set, failing when `HYBRIS_FAKE_RESULT=fail`; prints the JDWP
  agent's "Listening" line when `-Dstandalone.javaoptions` has one; and prints a javac error the
  way ant does when `HYBRIS_FAKE_JAVAC` is set (for the ant tasks' problem matcher).
  `advanced.properties` sets `standalone.javaoptions` with a `${…}` reference, which the test
  list gives expanded.
- **Schema.** `bin/platform/resources/schemas/items.xsd` is a tiny schema of our own that
  knows only what the fixture uses, for the Red Hat XML tests (and `schemas/widgets.xsd` in the
  Backoffice stub's jar, above, for widgets files). Keep the fixture's
  `items.xml` files valid against SAP's element order (atomic, collection, enum, map,
  relation, item types).

## `custom-only/`

A CCv2-style repository: `core-customize/hybris/config` and one custom extension, with
no platform and no modules. `shopcore` extends `Product` and `GenericItem`, which aren't
on disk, and `localextensions.xml` lists `commercefacades`, which isn't either.

## `review/`

`shopcore-items.base.xml` is `shop`'s `shopcore-items.xml` as it was "on the base branch", for
the review of type system changes: the core tests compare it with the fixture's file, and the
server test commits it to `main` of a temporary git repository and puts the fixture's file on a
branch. Against it the fixture's file does each thing a rule reports once: removes a type
(`WarrantyClaim`), an attribute (`Warranty.registeredOn`) and an enum value
(`WarrantyType.LIFETIME`); changes an attribute's type (`years`), column type (`aliases`),
persistence (`terms`, from dynamic) and `localized:` (`name`); changes `Warranty`'s table and
`ShopProduct`'s `extends` (from genericitems to Products); makes `ShopProduct.refurbished`
mandatory and `Warranty.code` unique; adds a unique index (`warrantyCodeIdx`); makes
`Product2WarrantyRelation` one-to-many and renames both its ends; and renames
`Product.guaranteeYears` to `warrantyYears`.

## `compiled/`

The sources of what `shop/` has only compiled, all our own: the classes of
`commercefacadesserver.jar` and of `commerceservices/classes`, stand-ins for Spring's
annotations (`stubs`, which don't go into the output), the Spring XML that goes into the jar
(`commercefacades-resources`), and the widgets schema and widget definitions of the Backoffice
stub's jar (`backoffice-resources`). `build.sh` compiles and packs them into `shop/` (it needs a
JDK). Run it after changing them, and commit what it writes.
