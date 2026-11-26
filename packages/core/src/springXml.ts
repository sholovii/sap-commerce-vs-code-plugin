// Reads one Spring XML file: bean definitions, aliases, references to bean names and imports.
import { LineIndex, type Location } from './text';
import { attribute, findAttribute, parseXml, type XmlElement } from './xml';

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
  /** Element name, for example `bean` or `util:list`. */
  element: string;
  file: string;
  extension: string;
  /** The id/name value, or the start tag for anonymous beans. */
  location: Location;
  classLocation?: Location;
  /** For a ProcessDefinitionResource: its `resource` property, a business process file. */
  resource?: string;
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
}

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

  const visit = (element: XmlElement, topLevel: boolean) => {
    const local = element.name.includes(':') ? element.name.slice(element.name.indexOf(':') + 1) : element.name;
    if (local === 'beans') {
      for (const child of element.children) visit(child, true);
      return;
    }
    collectReferences(element);
    if (element.name === 'alias') {
      const name = attribute(element, 'name');
      const alias = attribute(element, 'alias');
      const location = valueLocation(element, 'alias');
      const nameLocation = valueLocation(element, 'name');
      if (name && alias && location && nameLocation) result.aliases.push({ name, alias, file, extension, location, nameLocation });
    } else if (element.name === 'import') {
      const resource = attribute(element, 'resource');
      const location = valueLocation(element, 'resource');
      if (resource && location) result.imports.push({ resource, location });
    } else if (local === 'component-scan') {
      readScan(element);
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
    if (bean.className?.endsWith('.ProcessDefinitionResource')) {
      const property = element.children.find((c) => c.name === 'property' && attribute(c, 'name') === 'resource');
      const resource = property && (attribute(property, 'value') ?? property.children.find((c) => c.name === 'value')?.text);
      if (resource?.trim()) bean.resource = resource.trim();
    }
    result.beans.push(bean);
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
        (a.name === 'bean' && ELEMENTS_WITH_BEAN_ATTRIBUTE.has(element.name) ? 'ref' : undefined) ??
        (element.name === 'alias' && a.name === 'name' ? 'alias' : undefined) ??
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
  return result;
}
