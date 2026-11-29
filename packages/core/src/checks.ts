// Every check this extension reports, with its kind of file, code and what it finds: the source
// of the `hybris.checks.*` settings (one per check, generated into the client's package.json)
// and of the quick fixes that turn a check off or change its severity. Parser syntax errors
// aren't here: they stay errors.

export type CheckKind = 'configuration' | 'itemsXml' | 'beansXml' | 'backoffice' | 'impex' | 'flexibleSearch' | 'businessProcess' | 'springXml' | 'properties' | 'localization' | 'typeSystemChanges';

export type CheckSeverity = 'error' | 'warning' | 'info' | 'hint';

/** A setting's value: `default` keeps the check's own severity, `off` hides it. */
export type CheckSetting = 'default' | 'error' | 'warning' | 'information' | 'hint' | 'off';

export interface CheckInfo {
  kind: CheckKind;
  code: string;
  /** The check's usual severity (some depend on what they find). */
  severity: CheckSeverity;
  description: string;
  /** Off unless its setting names a severity (`default` leaves it off). */
  offByDefault?: boolean;
}

export const CHECK_KINDS: Record<CheckKind, string> = {
  configuration: 'Configuration (localextensions.xml, extensioninfo.xml)',
  itemsXml: 'items.xml',
  beansXml: 'beans.xml',
  backoffice: 'Backoffice config and widgets',
  impex: 'ImpEx',
  flexibleSearch: 'FlexibleSearch and Polyglot Query (files and Java strings)',
  businessProcess: 'Business process',
  springXml: 'Spring XML',
  properties: 'Configuration properties',
  localization: 'Type localization files',
  typeSystemChanges: 'Type system changes against the base branch',
};

const check = (kind: CheckKind, code: string, severity: CheckSeverity, description: string, offByDefault?: 'off by default'): CheckInfo => ({
  kind,
  code,
  severity,
  description,
  ...(offByDefault ? { offByDefault: true } : {}),
});

export const CHECKS: readonly CheckInfo[] = [
  check('configuration', 'invalid-file', 'error', 'localextensions.xml or extensioninfo.xml without its root element.'),
  check('configuration', 'unknown-variable', 'warning', 'A `${…}` in a path of localextensions.xml that no property defines.'),
  check('configuration', 'missing-localextensions', 'info', 'No localextensions.xml in the config folder.'),
  check('configuration', 'missing-extension', 'error', 'An extension localextensions.xml lists that isn\'t on disk.'),
  check('configuration', 'missing-required-extension', 'error', 'An extension another one requires that isn\'t on disk.'),
  check('configuration', 'duplicate-extension', 'warning', 'Two extensions on disk with the same name.'),
  check('configuration', 'duplicate-requirement', 'warning', 'An extension required twice in one extensioninfo.xml.'),
  check('configuration', 'dependency-cycle', 'error', 'Extensions that require each other.'),

  check('itemsXml', 'unknown-type', 'error', 'A type no loaded extension declares.'),
  check('itemsXml', 'missing-dependency', 'warning', 'A type from an extension this one doesn\'t require.'),
  check('itemsXml', 'not-created', 'error', 'A type extended (autocreate="false") that no extension creates.'),
  check('itemsXml', 'created-twice', 'error', 'A type created (autocreate="true") by two extensions.'),
  check('itemsXml', 'missing-deployment', 'warning', 'A new item type without a deployment of its own.'),
  check('itemsXml', 'missing-relation-deployment', 'warning', 'A many-to-many relation without a deployment.'),
  check('itemsXml', 'invalid-typecode', 'error', 'A typecode that isn\'t a number from 1 to 32767.'),
  check('itemsXml', 'reserved-typecode', 'warning', 'A typecode up to 10000, which SAP keeps for itself.'),
  check('itemsXml', 'duplicate-typecode', 'error', 'Two deployments with the same typecode.'),
  check('itemsXml', 'duplicate-table', 'error', 'Two deployments with the same table.'),
  check('itemsXml', 'duplicate-attribute', 'error', 'An attribute declared twice for a type.'),
  check('itemsXml', 'missing-redeclare', 'error', 'An inherited attribute changed without redeclare="true".'),
  check('itemsXml', 'needless-redeclare', 'warning', 'redeclare="true" on an attribute that isn\'t inherited.'),
  check('itemsXml', 'duplicate-enum-value', 'warning', 'An enum value declared twice.'),
  check('itemsXml', 'mandatory-without-default', 'warning', 'A mandatory attribute added to an existing type without a default.'),
  check('itemsXml', 'type-name-case', 'warning', 'A type code that doesn\'t start with a capital letter.'),
  check('itemsXml', 'attribute-name-case', 'warning', 'An attribute qualifier that doesn\'t start with a small letter.'),
  check('itemsXml', 'deprecated-persistence', 'warning', 'Persistence type `jalo` or `cmp`, which SAP deprecates.'),
  check('itemsXml', 'dynamic-without-handler', 'warning', 'A dynamic attribute without an attributeHandler (left to the Jalo class).'),
  check('itemsXml', 'ordered-relation', 'info', 'An ordered relation end, which costs a column update on every change.'),
  check('itemsXml', 'list-relation', 'info', 'A relation end of collection type list, which keeps an order.'),

  check('beansXml', 'unknown-class', 'warning', 'A class in a property type that exists nowhere.'),
  check('beansXml', 'duplicate-bean', 'error', 'A bean declared twice in one file with different templates or extends.'),
  check('beansXml', 'duplicate-enum', 'error', 'An enum declared twice in one file.'),
  check('beansXml', 'duplicate-property', 'warning', 'A property declared twice.'),
  check('beansXml', 'duplicate-enum-value', 'error', 'An enum value declared twice.'),
  check('beansXml', 'keyword-property', 'error', 'A property named with a Java keyword.'),
  check('beansXml', 'unescaped-less-than', 'error', 'A `<` in a type that should be `&lt;`.'),
  check('beansXml', 'unescaped-greater-than', 'hint', 'A `>` in a type, which `&gt;` makes clearer.'),
  check('beansXml', 'unescaped-class', 'warning', 'A generic class in a class attribute.'),
  check('beansXml', 'java-lang-prefix', 'hint', 'A `java.lang.` prefix the generator doesn\'t need.'),

  check('backoffice', 'unknown-type', 'warning', 'A type no loaded extension declares.'),
  check('backoffice', 'unknown-attribute', 'warning', 'An attribute the type and its supertypes don\'t have.'),
  check('backoffice', 'unknown-merge-by', 'warning', 'A merge-by value SAP\'s config doesn\'t use.'),
  check('backoffice', 'parent-not-supertype', 'warning', 'A parent that isn\'t a supertype of the context\'s type.'),
  check('backoffice', 'unknown-parent-module', 'warning', 'A parent module that isn\'t a loaded extension.'),
  check('backoffice', 'unknown-widget', 'warning', 'A widget id of a `widget-connection` (source or target) or a `widget-extension` that no Backoffice widgets file declares, nor a `STUB_` of an action or editor definition: the Backoffice drops the connection without a message, and logs an error for the extension (checked once the Backoffice\'s own `backoffice-widgets.xml` can be read).'),
  check('backoffice', 'duplicate-widget', 'warning', 'A widget id declared twice in one widgets file: the Backoffice looks widgets up by id, so connections and extensions reach only the first.'),

  check('impex', 'unknown-type', 'error', 'A type no loaded extension declares.'),
  check('impex', 'type-case', 'hint', 'A type written in another case than it\'s declared.'),
  check('impex', 'unknown-attribute', 'error', 'An attribute the type and its supertypes (or subtypes, in a header) don\'t have.'),
  check('impex', 'attribute-case', 'hint', 'An attribute written in another case than it\'s declared.'),
  check('impex', 'unknown-macro', 'warning', 'A macro used before any definition.'),
  check('impex', 'unused-macro', 'hint', 'A macro defined and never used.'),
  check('impex', 'unknown-modifier', 'warning', 'A modifier ImpEx doesn\'t know.'),
  check('impex', 'invalid-modifier-value', 'warning', 'A modifier value of the wrong kind.'),
  check('impex', 'lang-not-localized', 'warning', '`lang` on an attribute that isn\'t localized.'),
  check('impex', 'unknown-config-property', 'info', 'A `$config-` key no properties file defines.'),
  check('impex', 'too-many-values', 'warning', 'A row with more values than the header has columns.'),
  check('impex', 'missing-unique', 'warning', 'UPDATE or REMOVE without a unique column (INSERT_UPDATE: information).'),
  check('impex', 'unknown-enum-value', 'error', 'A value the enum of its column doesn\'t have.'),
  check('impex', 'unknown-document-id', 'warning', 'A document id (`&name` in a reference) that no row of the file defines: the row can\'t be imported. One defined further down isn\'t reported (ImpEx imports the row in a later pass); not checked in a file that includes data with a `#%` line.'),
  check('impex', 'duplicate-document-id', 'warning', 'A document id given to a second item in the file (another type, or other values in the unique columns): ImpEx fails that row. Rows under different `#% if:` lines aren\'t compared.'),
  check('impex', 'unknown-class', 'error', 'A `translator`, `cellDecorator` or `processor` class that is in no source folder, jar or class folder (checked once the jars are read, with the platform on disk).'),
  check('impex', 'unknown-bean', 'error', 'A ServicelayerJob\'s `springId` that no bean or alias of the core context has: the job fails when it runs (checked with the platform on disk).'),

  check('flexibleSearch', 'unknown-type', 'error', 'A type no loaded extension declares.'),
  check('flexibleSearch', 'type-case', 'hint', 'A type written in another case than it\'s declared.'),
  check('flexibleSearch', 'unknown-alias', 'error', 'An alias the query doesn\'t define.'),
  check('flexibleSearch', 'duplicate-alias', 'warning', 'An alias defined twice.'),
  check('flexibleSearch', 'unknown-attribute', 'error', 'An attribute the type and its supertypes don\'t have.'),
  check('flexibleSearch', 'not-localized', 'warning', '`[lang]` on an attribute that isn\'t localized.'),
  check('flexibleSearch', 'unknown-language', 'warning', 'A language that isn\'t in lang.packs.'),
  check('flexibleSearch', 'mixed-separators', 'hint', 'Both `.` and `:` used between alias and attribute.'),
  check('flexibleSearch', 'polyglot-alias', 'error', 'An alias, which Polyglot Query doesn\'t support.'),
  check('flexibleSearch', 'polyglot-unsupported', 'warning', 'Something else Polyglot Query doesn\'t support.'),
  check('flexibleSearch', 'wrong-language', 'error', 'FlexibleSearch syntax in a Polyglot query, or the other way round.'),
  check('flexibleSearch', 'joined-value', 'hint', 'A value joined into a query in a Java or Groovy string (`"… {code} = \'" + code + "\'"`, `${code}`): each value makes a new query text for FlexibleSearch to translate and cache, and a value from outside can change the query. A `?parameter` keeps one text. Not in query files.'),
  check('flexibleSearch', 'literal-value', 'hint', 'A string literal compared with an attribute in a query in a Java string (`{code} = \'abc\'`, `IN (\'A\', \'B\')`; not numbers, booleans, LIKE patterns or `\'\'`), for teams that pass every value as a `?parameter`. Not in Groovy scripts or query files.', 'off by default'),

  check('businessProcess', 'unknown-node', 'error', 'A node name that doesn\'t exist in the process (it fails with NoSuchNodeException there).'),
  check('businessProcess', 'duplicate-node', 'error', 'Two nodes with one id.'),
  check('businessProcess', 'unknown-bean', 'warning', 'An action bean the core context doesn\'t have.'),
  check('businessProcess', 'unreachable-node', 'hint', 'A node nothing leads to from the start node.'),
  check('businessProcess', 'not-loaded', 'info', 'A process file no ProcessDefinitionResource of the core context loads.'),
  check('springXml', 'unknown-bean', 'error', 'A `ref`, `parent`, `depends-on`, alias or other reference to a name no bean or alias of the file\'s contexts has (a warning for an alias).'),
  check('springXml', 'bean-not-in-every-context', 'warning', 'A name some of the contexts that read the file have, and others don\'t.'),
  check('springXml', 'missing-import', 'error', 'An `<import>` of a file that is neither in an extension nor in one of the project\'s jars.'),
  check('springXml', 'duplicate-bean', 'error', 'A name used twice in one `<beans>` element: two `<bean>`s stop Spring (a warning for `util:` elements, where the later one replaces the earlier).'),
  check('springXml', 'unknown-property', 'warning', 'A `<property>` or `p:` attribute with no setter in the bean\'s class or its supertypes (checked when every class on the way up is known).'),
  check('springXml', 'unknown-class', 'error', 'A bean `class` that is in no source folder, jar or class folder, and isn\'t a Model, enum or DTO the build generates.'),
  check('springXml', 'unknown-type', 'warning', 'An interceptor mapping\'s `typeCode` that no loaded extension declares: the interceptor never runs.'),
  check('springXml', 'unknown-field', 'warning', 'A field of an OCC field-level mapping (`levelMapping`) that its DTO doesn\'t have: a request whose fields reach that level fails. Checked when the DTO and its superclasses are known (beans.xml or class files).'),
  check('springXml', 'missing-dependency', 'warning', 'A bean or alias of the core context that replaces one of an extension that isn\'t yours, or is replaced by it, where neither extension requires the other: which definition is used depends on a load order nothing guarantees. Requiring the other extension (in extensioninfo.xml) makes this one win.'),

  check('properties', 'duplicate-key', 'warning', 'A key defined twice in one properties file: the later one wins.'),
  check('properties', 'unknown-key', 'info', 'A key Java or Spring XML reads without a default that no properties file defines (it may come from the environment or the cloud\'s configuration; not checked while the platform isn\'t on disk).'),
  check('localization', 'unknown-type', 'warning', 'A key `type.<code>.name` or `.description` whose type no loaded extension declares: it names nothing (not checked while the platform isn\'t on disk).'),
  check('localization', 'unknown-attribute', 'warning', 'A key `type.<code>.<qualifier>.name` or `.description` whose type, its supertypes and subtypes have no such attribute (nor the enum such a value): it names nothing. Not checked for variant types and dynamic enums, which get more at runtime.'),
  check('localization', 'enum-value-description', 'info', 'A `.description` key of an enum value: the platform reads only a name for enum values.'),
  check('localization', 'duplicate-key', 'warning', 'A key twice in one localization file, in any case: the later one wins.'),
  check('localization', 'file-not-read', 'warning', 'A localization file whose name doesn\'t start with its extension\'s name: the platform doesn\'t read it.'),
  check('localization', 'missing-name', 'info', 'An item type, enum or attribute of an own items.xml that no localization file names in any language (relations aren\'t checked).', 'off by default'),
  check('typeSystemChanges', 'type-removed', 'info', 'A type or relation removed: `ant updatesystem` deletes nothing, its table, items and type stay.'),
  check('typeSystemChanges', 'attribute-removed', 'info', 'An attribute removed: its column and values stay in the database.'),
  check('typeSystemChanges', 'attribute-type-changed', 'warning', 'An attribute\'s type changed: the existing column isn\'t altered.'),
  check('typeSystemChanges', 'column-type-changed', 'warning', 'An attribute\'s `columntype` changed: the existing column isn\'t altered.'),
  check('typeSystemChanges', 'persistence-changed', 'warning', 'An attribute\'s persistence changed: the database keeps the old one (only a change to dynamic is taken).'),
  check('typeSystemChanges', 'localized-changed', 'warning', '`localized:` added or removed: the existing values aren\'t moved to the other table.'),
  check('typeSystemChanges', 'deployment-changed', 'warning', 'A type stored in another table or typecode (its deployment, or through `extends`): no rows are moved.'),
  check('typeSystemChanges', 'made-mandatory', 'info', 'An existing attribute made mandatory: existing items keep no value.'),
  check('typeSystemChanges', 'made-unique', 'warning', 'An existing attribute made unique: `ant updatesystem` keeps it as not unique.'),
  check('typeSystemChanges', 'unique-index-added', 'warning', 'A unique index added to an existing type: creating it fails when items share the values.'),
  check('typeSystemChanges', 'enum-value-removed', 'info', 'An enum value removed: it stays in the database, and items keep it.'),
  check('typeSystemChanges', 'cardinality-changed', 'warning', 'A relation\'s cardinality changed: the stored links aren\'t moved.'),
  check('typeSystemChanges', 'qualifier-renamed', 'warning', 'A relation end\'s qualifier renamed: a new attribute, the links stay under the old one.'),
  check('typeSystemChanges', 'probable-rename', 'warning', 'An attribute removed and one of the same type added to the type: probably a rename, and the data stays in the old column.'),
];

/** `unknown-type` → `unknownType`. */
const camel = (code: string) => code.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());

/** The setting of a check: `hybris.checks.impex.unknownType`. */
export function checkSettingKey(kind: CheckKind, code: string): string {
  return `hybris.checks.${kind}.${camel(code)}`;
}

export function findCheck(kind: CheckKind, code: string): CheckInfo | undefined {
  return CHECKS.find((c) => c.kind === kind && c.code === code);
}

/**
 * The severity a problem gets with the settings: its own for `default` (or no setting), none
 * for `off` (and for `default` when the check is off by default). `settings` maps setting keys
 * to values.
 */
export function configuredSeverity(kind: CheckKind, code: string, own: CheckSeverity, settings: ReadonlyMap<string, string>): CheckSeverity | undefined {
  const info = findCheck(kind, code);
  if (!info) return own;
  const value = settings.get(checkSettingKey(kind, code)) as CheckSetting | undefined;
  switch (value) {
    case 'off':
      return undefined;
    case 'error':
    case 'warning':
    case 'hint':
      return value;
    case 'information':
      return 'info';
    default:
      return info.offByDefault ? undefined : own;
  }
}

/**
 * What a problem carries beside its message for its quick fix, set where the check finds it.
 * The server sends it with the diagnostic (`data`) and gets it back with a request for code
 * actions, so it stays small plain JSON. The fix itself is found by the check's kind and code.
 */
export interface ProblemData {
  /** An unknown attribute: the type it was looked up in, with its supertypes. */
  owner?: string;
  /** A value that isn't one of an enum's: the enum. */
  enumType?: string;
  /** An unknown Spring bean name: the context it was looked up in. */
  context?: string;
  /** An unknown class: classes of the same simple name. */
  replacements?: string[];
  /** A block that isn't closed: the line that closes it. */
  missing?: '$END_USERRIGHTS';
  /** The hybris.checks setting of the problem's check (added by the server with the settings). */
  check?: string;
}

/** A diagnostic's `data` as it comes back from the editor: the ProblemData in it, fields of the wrong type left out. */
export function problemData(data: unknown): ProblemData {
  if (!data || typeof data !== 'object') return {};
  const raw = data as Record<string, unknown>;
  const result: ProblemData = {};
  for (const key of ['owner', 'enumType', 'context', 'check'] as const) {
    const value = raw[key];
    if (typeof value === 'string') result[key] = value;
  }
  if (Array.isArray(raw.replacements)) result.replacements = raw.replacements.filter((r): r is string => typeof r === 'string');
  if (raw.missing === '$END_USERRIGHTS') result.missing = raw.missing;
  return result;
}
