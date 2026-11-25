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

export interface SpringFile {
  file: string;
  extension: string;
  beans: SpringBean[];
  aliases: SpringAlias[];
  references: SpringReference[];
  imports: SpringImport[];
}

/** Attributes whose value is a bean name, by element (`*` for any element). */
const REFERENCE_ATTRIBUTES: Record<string, SpringReferenceRole> = {
  ref: 'ref',
  'key-ref': 'ref',
  'value-ref': 'ref',
  'factory-bean': 'factory-bean',
  parent: 'parent',
  'depends-on': 'depends-on',
};
const ELEMENTS_WITH_BEAN_ATTRIBUTE = new Set(['ref', 'idref', 'lookup-method', 'replaced-method']);

export function parseSpringXml(text: string, file: string, extension: string): SpringFile {
  const result: SpringFile = { file, extension, beans: [], aliases: [], references: [], imports: [] };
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
    } else if (local === 'bean' || (topLevel && attribute(element, 'id'))) {
      readBean(element, topLevel);
    }
    for (const child of element.children) visit(child, false);
  };

  const readBean = (element: XmlElement, topLevel: boolean) => {
    const id = attribute(element, 'id');
    const extraNames = (attribute(element, 'name') ?? '').split(/[\s,;]+/).filter(Boolean);
    const names = [...(id ? [id] : []), ...extraNames.filter((n) => n !== id)];
    const location = valueLocation(element, id ? 'id' : 'name') ?? locate(element.startTagRange.start, element.startTagRange.end);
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
    }
    const parent = attribute(element, 'parent');
    if (parent) bean.parent = parent;
    result.beans.push(bean);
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
