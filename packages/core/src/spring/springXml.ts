// Reads one Spring XML file: bean definitions, aliases, references to bean names and imports.
import { LineIndex, type Location } from '../text';
import { attribute, findAttribute, parseXml, type XmlAttribute, type XmlElement } from '../xml';

export interface SpringBean {
  /** `id`, or the first `name`. */
  id?: string;
  /** All names the bean is registered under (`id` and every `name`). */
  names: string[];
  className?: string;
  parent?: string;
  abstract: boolean;
  /** Direct child of <beans>; inner beans are never registered. */
  topLevel: boolean;
  /** Registered by a namespace element under a name it doesn't spell out (Spring Security's `<http>`). */
  implicit?: boolean;
  /** For a top-level bean: which `<beans>` element of the file it's in (0 for the root), where Spring checks names for uniqueness. */
  block?: number;
  /** A `<bean>`'s properties: its `<property>` elements and `p:` attributes. */
  properties?: SpringProperty[];
  /** Made by a `factory-method` or `factory-bean`: its properties belong to what that returns. */
  factory?: boolean;
  /** Element name, for example `bean` or `util:list`. */
  element: string;
  file: string;
  extension: string;
  /** The id/name value, or the start tag for anonymous beans. */
  location: Location;
  classLocation?: Location;
  /** For a ProcessDefinitionResource: its `resource` property, a business process file. */
  resource?: string;
  /** For a `<util:list>` or `<util:set>`: its items, in order. */
  items?: SpringValue[];
  /** For a `<util:map>`: its entries, in order. */
  entries?: SpringEntry[];
  /** For a `<util:map>` or `<util:list>`: its `map-class` or `list-class`. */
  collectionClass?: string;
  /** Its `depends-on` names, as written. */
  dependsOn?: string[];
  /** Registered by component scanning: `element` is the stereotype, such as `@Controller`. */
  scanned?: boolean;
  /** Registered by a @Bean method (`element` is `@Bean`): `WebConfig.jmsTemplate`. */
  beanMethod?: string;
  /** For a @Bean method: the configuration class it's in. */
  declaringClass?: string;
  /** Declared by a compiled class without source: the jar or class folder it's in (`location` is no place in it). */
  compiled?: string;
  /** For a class a scan found: its direct supertypes. */
  supertypes?: string[];
  /** `primary="true"`, or `@Primary` on a component or a @Bean method: preferred among the beans of a type. */
  primary?: boolean;
  /** `autowire-candidate="false"`: never injected by type. */
  autowireCandidate?: false;
}

export interface SpringProperty {
  name: string;
  location: Location;
  /**
   * For the properties in PROPERTIES_WITH_VALUES, and every property set to a `<list>`, `<set>`,
   * `<array>` or `<map>`: what it's set to, in order. One value for a `value`, `ref` or inner
   * bean; each item for a `<list>`, `<set>` or `<array>`.
   */
  values?: SpringValue[];
  /** The values are the items of a `<list>`, `<set>` or `<array>` (not one `value` or `ref`). */
  collection?: boolean;
  /** For the properties in PROPERTIES_WITH_VALUES set to a `<map>`: its entries, in order. */
  entries?: SpringEntry[];
  /** merge="true" on its list, set or map: the items are added to the parent bean's. */
  merge?: boolean;
}

/** An entry of a `<map>`: its key as written, and its value. */
export interface SpringEntry {
  key: string;
  value: SpringValue;
  /** The key value. */
  location: Location;
}

/**
 * A value of a property: text, a bean name, an inner bean (its index in the file's `beans`, which
 * survives the cache), a `<list>`, `<set>` or `<array>` inside a list or a map's entry, or a
 * constant.
 */
export type SpringValue =
  /**
   * `location` covers the value as written (a `<value>` element's text without the whitespace
   * around it); `decoded` when that differs from `value` (entities, CDATA), so offsets in `value`
   * aren't offsets in the file.
   */
  | { kind: 'value'; value: string; location: Location; decoded?: true }
  | { kind: 'ref'; name: string; location: Location }
  | { kind: 'bean'; bean: number }
  | { kind: 'list'; items: SpringValue[]; location: Location }
  /** A `<util:constant static-field>`. */
  | { kind: 'constant'; field: string; location: Location };

/**
 * The properties whose values the parse keeps however they're set (of the others it keeps only
 * the names, unless they're set to a collection, to stay small): those of the platform's
 * interceptor mappings, of its converters, populator lists, configurable populators and the beans
 * that change them, of its list and map merge directives, and of OCC's field-level and subclass
 * mappings. Whatever reads more of what Spring assembles adds its properties here.
 */
export const PROPERTIES_WITH_VALUES: ReadonlySet<string> = new Set([
  'typeCode',
  'interceptor',
  'order',
  'replacedInterceptors',
  'populators',
  'list',
  'add',
  'remove',
  'target',
  'key',
  'keyType',
  'value',
  'listPropertyDescriptor',
  'mapPropertyDescriptor',
  'fieldName',
  'sourceMap',
  'afterBeanNames',
  'beforeBeanNames',
  'afterValues',
  'beforeValues',
  'afterClasses',
  'beforeClasses',
  'targetMapClass',
  'dtoClass',
  'levelMapping',
  'parentClass',
  'subclassesSet',
]);

const COLLECTIONS = new Set(['list', 'set', 'array', 'map']);

export interface SpringAlias {
  /** The bean name the alias points to. */
  name: string;
  alias: string;
  file: string;
  extension: string;
  /** The `alias` value. */
  location: Location;
  nameLocation: Location;
}

export type SpringReferenceRole = 'ref' | 'parent' | 'alias' | 'depends-on' | 'factory-bean';

export interface SpringReference {
  name: string;
  role: SpringReferenceRole;
  location: Location;
}

export interface SpringImport {
  resource: string;
  location: Location;
}

/** A filter of a component scan: `type` is annotation, regex, assignable, aspectj or custom. */
export interface SpringScanFilter {
  type: string;
  expression: string;
}

/** `<context:component-scan>`: registers the annotated classes of its packages where it stands. */
export interface SpringScan {
  packages: string[];
  /** use-default-filters="false": only classes the include filters match are registered. */
  useDefaultFilters: boolean;
  includes: SpringScanFilter[];
  excludes: SpringScanFilter[];
  /** The base-package value. */
  location: Location;
}

export interface SpringFile {
  file: string;
  extension: string;
  beans: SpringBean[];
  aliases: SpringAlias[];
  references: SpringReference[];
  imports: SpringImport[];
  scans: SpringScan[];
}

/** Attributes whose value is a bean name, by element (`*` for any element). */
const REFERENCE_ATTRIBUTES: Record<string, SpringReferenceRole> = {
  ref: 'ref',
  'key-ref': 'ref',
  'value-ref': 'ref',
  'factory-bean': 'factory-bean',
  parent: 'parent',
  'depends-on': 'depends-on',
  // Spring Security's <http authentication-manager-ref="…">.
  'authentication-manager-ref': 'ref',
};
const ELEMENTS_WITH_BEAN_ATTRIBUTE = new Set(['ref', 'idref', 'lookup-method', 'replaced-method']);
const SECURITY_NAMESPACE = 'http://www.springframework.org/schema/security';
/** The bean Spring Security's `<http>` elements make: the filter chain web.xml's filter delegates to. */
export const SECURITY_FILTER_CHAIN = 'springSecurityFilterChain';

/** An element's name without its prefix: `beans:import` → `import`. */
function localName(element: XmlElement): string {
  return element.name.slice(element.name.indexOf(':') + 1);
}

export function parseSpringXml(text: string, file: string, extension: string): SpringFile {
  const result: SpringFile = { file, extension, beans: [], aliases: [], references: [], imports: [], scans: [] };
  const root = parseXml(text).root;
  if (!root) return result;
  const lines = new LineIndex(text);
  const locate = (start: number, end: number): Location => ({ file, range: lines.range({ start, end }) });
  const valueLocation = (element: XmlElement, name: string) => {
    const a = findAttribute(element, name);
    return a ? locate(a.valueRange.start, a.valueRange.end) : undefined;
  };

  // An element's namespace, declared on it or on an element around it.
  const namespaceOf = (element: XmlElement) => {
    const at = element.name.indexOf(':');
    const declaration = at < 0 ? 'xmlns' : `xmlns:${element.name.slice(0, at)}`;
    for (let e: XmlElement | undefined = element; e; e = e.parent) {
      const found = e.attributes.find((a) => a.name === declaration);
      if (found) return found.value;
    }
    return undefined;
  };
  /** An attribute's value as a SpringValue: `decoded` when entities make it differ from the text. */
  const attributeValue = (a: XmlAttribute): SpringValue => {
    const location = locate(a.valueRange.start, a.valueRange.end);
    return { kind: 'value', value: a.value, location, ...(text.slice(a.valueRange.start, a.valueRange.end) !== a.value ? { decoded: true as const } : {}) };
  };
  let filterChain = false;
  /** Each bean element's index in `result.beans`, and the property values waiting for an inner bean's. */
  const beanIndex = new Map<XmlElement, number>();
  const pending: (() => void)[] = [];

  let blocks = 0;
  let block = 0;
  const visit = (element: XmlElement, topLevel: boolean) => {
    const local = localName(element);
    if (local === 'beans') {
      // A nested <beans> (a profile) is a block of its own.
      const outer = block;
      block = blocks++;
      for (const child of element.children) visit(child, true);
      block = outer;
      return;
    }
    collectReferences(element);
    if (local === 'alias') {
      const name = attribute(element, 'name');
      const alias = attribute(element, 'alias');
      const location = valueLocation(element, 'alias');
      const nameLocation = valueLocation(element, 'name');
      if (name && alias && location && nameLocation) result.aliases.push({ name, alias, file, extension, location, nameLocation });
    } else if (local === 'import') {
      const resource = attribute(element, 'resource');
      const location = valueLocation(element, 'resource');
      if (resource && location) result.imports.push({ resource, location });
    } else if (local === 'component-scan') {
      readScan(element);
    } else if (local === 'http' && namespaceOf(element) === SECURITY_NAMESPACE) {
      // Every <http> joins one filter chain, which Spring Security registers under this name.
      if (!filterChain) {
        filterChain = true;
        result.beans.push({
          names: [SECURITY_FILTER_CHAIN],
          id: SECURITY_FILTER_CHAIN,
          className: 'org.springframework.security.web.FilterChainProxy',
          abstract: false,
          topLevel,
          implicit: true,
          element: element.name,
          file,
          extension,
          location: locate(element.startTagRange.start, element.startTagRange.end),
        });
      }
    } else if (local === 'authentication-manager') {
      // Spring Security registers it under its id, and under alias as an alias.
      readBean(element, topLevel, 'alias', 'org.springframework.security.authentication.ProviderManager');
    } else if (local === 'bean' || (topLevel && attribute(element, 'id'))) {
      readBean(element, topLevel);
    }
    for (const child of element.children) visit(child, false);
  };

  const readBean = (element: XmlElement, topLevel: boolean, namesAttribute = 'name', impliedClass?: string) => {
    const id = attribute(element, 'id');
    const extraNames = (attribute(element, namesAttribute) ?? '').split(/[\s,;]+/).filter(Boolean);
    const names = [...(id ? [id] : []), ...extraNames.filter((n) => n !== id)];
    const location = valueLocation(element, id ? 'id' : namesAttribute) ?? locate(element.startTagRange.start, element.startTagRange.end);
    const bean: SpringBean = {
      names,
      abstract: attribute(element, 'abstract') === 'true',
      topLevel,
      element: element.name,
      file,
      extension,
      location,
    };
    if (names[0]) bean.id = names[0];
    const className = attribute(element, 'class');
    const classLocation = valueLocation(element, 'class');
    if (className && classLocation) {
      bean.className = className.trim();
      bean.classLocation = classLocation;
    } else if (impliedClass) {
      bean.className = impliedClass;
    }
    const parent = attribute(element, 'parent');
    if (parent) bean.parent = parent;
    // Each definition's own: a child bean doesn't take its parent's (AbstractBeanDefinition.overrideFrom).
    if (attribute(element, 'primary') === 'true') bean.primary = true;
    if (attribute(element, 'autowire-candidate') === 'false') bean.autowireCandidate = false;
    const dependsOn = attribute(element, 'depends-on');
    if (dependsOn && !dependsOn.includes('${')) bean.dependsOn = dependsOn.split(/[\s,;]+/).filter(Boolean);
    if (bean.className?.endsWith('.ProcessDefinitionResource')) {
      const property = element.children.find((c) => localName(c) === 'property' && attribute(c, 'name') === 'resource');
      const resource = property && (attribute(property, 'value') ?? property.children.find((c) => localName(c) === 'value')?.text);
      if (resource?.trim()) bean.resource = resource.trim();
    }
    if (topLevel) bean.block = block;
    if (localName(element) === 'bean') {
      const properties: SpringProperty[] = [];
      for (const child of element.children) {
        if (localName(child) !== 'property') continue;
        const name = findAttribute(child, 'name');
        if (!name?.value) continue;
        const property: SpringProperty = { name: name.value, location: locate(name.valueRange.start, name.valueRange.end) };
        if (PROPERTIES_WITH_VALUES.has(name.value) || child.children.some((c) => COLLECTIONS.has(localName(c)))) readValues(child, property);
        properties.push(property);
      }
      for (const a of element.attributes) {
        if (!a.name.startsWith('p:')) continue;
        const name = a.name.slice(2).replace(/-ref$/, '');
        if (!name) continue;
        // Its name is in the attribute's name: the location covers that.
        const property: SpringProperty = { name, location: locate(a.range.start + 2, a.range.start + 2 + name.length) };
        if (PROPERTIES_WITH_VALUES.has(name)) {
          const location = locate(a.valueRange.start, a.valueRange.end);
          property.values = [a.name.endsWith('-ref') ? { kind: 'ref', name: a.value.trim(), location } : attributeValue(a)];
        }
        properties.push(property);
      }
      if (properties.length) bean.properties = properties;
      if (attribute(element, 'factory-method') || attribute(element, 'factory-bean')) bean.factory = true;
    } else if ((localName(element) === 'list' || localName(element) === 'set') && element.name.includes(':')) {
      // <util:list id="…">: a bean that is a list, which a property can name by ref.
      const items: SpringValue[] = [];
      for (const child of element.children) readItem(child, items);
      if (items.length) bean.items = items;
    } else if (localName(element) === 'map' && element.name.includes(':')) {
      const entries = readEntries(element);
      if (entries.length) bean.entries = entries;
    }
    const collectionClass = attribute(element, 'map-class') ?? attribute(element, 'list-class');
    if (collectionClass && element.name.includes(':')) bean.collectionClass = collectionClass.trim();
    beanIndex.set(element, result.beans.length);
    result.beans.push(bean);
  };

  /** One item of a list, set or array (or a property's one element) into `values`: a value, a bean name or an inner bean. */
  const readItem = (element: XmlElement, values: SpringValue[]) => {
    const local = localName(element);
    if (local === 'value') {
      // Between the tags (the end tag is `</name>`), without the whitespace around the text.
      let start = element.startTagRange.end;
      let end = Math.max(start, element.range.end > start ? element.range.end - element.name.length - 3 : start);
      while (start < end && text.charCodeAt(start) <= 32) start++;
      while (end > start && text.charCodeAt(end - 1) <= 32) end--;
      const value = element.text.trim();
      values.push({ kind: 'value', value, location: locate(start, end), ...(text.slice(start, end) !== value ? { decoded: true as const } : {}) });
    } else if (local === 'ref' || local === 'idref') {
      const bean = findAttribute(element, 'bean') ?? findAttribute(element, 'local');
      if (bean) values.push({ kind: 'ref', name: bean.value.trim(), location: locate(bean.valueRange.start, bean.valueRange.end) });
    } else if (local === 'constant' && element.name.includes(':')) {
      const field = findAttribute(element, 'static-field');
      if (field?.value.trim()) values.push({ kind: 'constant', field: field.value.trim(), location: locate(field.valueRange.start, field.valueRange.end) });
    } else if (local === 'list' || local === 'set' || local === 'array') {
      const items: SpringValue[] = [];
      for (const child of element.children) readItem(child, items);
      values.push({ kind: 'list', items, location: locate(element.startTagRange.start, element.startTagRange.end) });
    } else if (local === 'bean') {
      // Read after the property's bean: its inner beans come later in `beans`.
      const placeholder: SpringValue = { kind: 'bean', bean: -1 };
      values.push(placeholder);
      pending.push(() => {
        const at = values.indexOf(placeholder);
        const index = beanIndex.get(element);
        if (at < 0) return;
        if (index !== undefined) values[at] = { kind: 'bean', bean: index };
        else values.splice(at, 1);
      });
    }
  };

  /** A `<map>`'s entries: the key as an attribute or a `<key>` element, the value as an attribute or the element in it. */
  const readEntries = (map: XmlElement): SpringEntry[] => {
    const entries: SpringEntry[] = [];
    for (const entry of map.children) {
      if (localName(entry) !== 'entry') continue;
      const keyAttribute = findAttribute(entry, 'key');
      let key: string | undefined;
      let keyLocation: Location | undefined;
      if (keyAttribute) {
        key = keyAttribute.value.trim();
        keyLocation = locate(keyAttribute.valueRange.start, keyAttribute.valueRange.end);
      } else {
        const keyElement = entry.children.find((c) => localName(c) === 'key');
        const keyValues: SpringValue[] = [];
        for (const c of keyElement?.children ?? []) readItem(c, keyValues);
        const first = keyValues[0];
        if (first?.kind === 'value') [key, keyLocation] = [first.value, first.location];
      }
      if (key === undefined || !keyLocation) continue;
      const values: SpringValue[] = [];
      const value = findAttribute(entry, 'value');
      const ref = findAttribute(entry, 'value-ref');
      if (value) values.push(attributeValue(value));
      else if (ref) values.push({ kind: 'ref', name: ref.value.trim(), location: locate(ref.valueRange.start, ref.valueRange.end) });
      else for (const c of entry.children) if (localName(c) !== 'key') readItem(c, values);
      const entryKey = key;
      const at = entries.length;
      if (values.length !== 1) continue;
      entries.push({ key: entryKey, value: values[0]!, location: keyLocation });
      // An inner bean's index is set later: take the value again then.
      if (values[0]!.kind === 'bean') pending.push(() => {
        if (values[0]) entries[at] = { key: entryKey, value: values[0], location: keyLocation };
      });
    }
    return entries;
  };

  /** A property's value: its `value` or `ref` attribute, or the element in it (a list's items each, a map's entries). */
  const readValues = (property: XmlElement, into: SpringProperty) => {
    const values: SpringValue[] = [];
    const valueAttribute = findAttribute(property, 'value');
    const ref = findAttribute(property, 'ref');
    if (valueAttribute) values.push(attributeValue(valueAttribute));
    else if (ref) values.push({ kind: 'ref', name: ref.value.trim(), location: locate(ref.valueRange.start, ref.valueRange.end) });
    for (const child of property.children) {
      const local = localName(child);
      if (local === 'list' || local === 'set' || local === 'array') {
        into.collection = true;
        if (attribute(child, 'merge') === 'true') into.merge = true;
        for (const element of child.children) readItem(element, values);
      } else if (local === 'map') {
        if (attribute(child, 'merge') === 'true') into.merge = true;
        into.entries = readEntries(child);
      } else readItem(child, values);
    }
    if (values.length) into.values = values;
  };

  const readScan = (element: XmlElement) => {
    const base = findAttribute(element, 'base-package');
    if (!base) return;
    // Spring splits on ,; and whitespace; ${...} placeholders and ant patterns aren't resolved.
    const packages = base.value.split(/[,;\s]+/).filter((p) => p && !p.includes('${') && !p.includes('*'));
    const filters = (kind: string) =>
      element.children
        .filter((c) => c.name.slice(c.name.indexOf(':') + 1) === kind)
        .map((c) => ({ type: attribute(c, 'type') ?? 'annotation', expression: (attribute(c, 'expression') ?? '').trim() }))
        .filter((f) => f.expression);
    result.scans.push({
      packages,
      useDefaultFilters: attribute(element, 'use-default-filters') !== 'false',
      includes: filters('include-filter'),
      excludes: filters('exclude-filter'),
      location: locate(base.valueRange.start, base.valueRange.end),
    });
  };

  const collectReferences = (element: XmlElement) => {
    for (const a of element.attributes) {
      const role =
        REFERENCE_ATTRIBUTES[a.name] ??
        (a.name === 'bean' && ELEMENTS_WITH_BEAN_ATTRIBUTE.has(localName(element)) ? 'ref' : undefined) ??
        (localName(element) === 'alias' && a.name === 'name' ? 'alias' : undefined) ??
        (/^[pc]:.+-ref$/.test(a.name) ? 'ref' : undefined);
      // Expressions such as #{...} or ${...} are computed at runtime, not bean names.
      if (!role || !a.value || a.value.includes('#{') || a.value.includes('${')) continue;
      // depends-on can list several names.
      const raw = text.slice(a.valueRange.start, a.valueRange.end);
      for (const m of raw.matchAll(/[^\s,;]+/g)) {
        const start = a.valueRange.start + m.index;
        result.references.push({ name: m[0], role, location: locate(start, start + m[0].length) });
      }
    }
  };

  visit(root, true);
  for (const resolve of pending) resolve();
  return result;
}
