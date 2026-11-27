// Reads a *-backoffice-config.xml (Cockpit NG configuration): its contexts, and the type codes
// and attribute qualifiers it refers to, with positions. Namespace prefixes differ between
// files (list-view:, listView:, lv:), so elements are matched by local name.
//
// - Type codes: context@type, context@parent (when merged by type), explorer-tree
//   type-node@code, wizard initialize@type.
// - Attributes of the context's type: list view column@qualifier, editor area
//   attribute@qualifier, search field@name and sort-field@name; paths such as
//   catalogVersion.catalog are allowed.
// - Wizard properties: property@qualifier="newProduct.code", where newProduct is declared by
//   initialize property="newProduct" type="Product".
import path from 'node:path';
import type { Location } from '../text';
import { LineIndex } from '../text';
import { findAttribute, parseXml, type XmlAttribute, type XmlElement } from '../xml';

export interface BackofficeContext {
  type?: string;
  component?: string;
  mergeBy?: string;
  parent?: string;
  /** The context start tag. */
  location: Location;
  typeLocation?: Location;
  mergeByLocation?: Location;
  parentLocation?: Location;
}

export type BackofficeReferenceRole = 'context' | 'parent' | 'type-node' | 'initialize' | 'column' | 'editor-attribute' | 'search-field' | 'sort-field' | 'wizard-property';

export interface BackofficeReference {
  kind: 'type' | 'attribute';
  role: BackofficeReferenceRole;
  /** A type code, or an attribute path relative to `owner`. */
  value: string;
  /** Where `value` is written (for a wizard property, without the variable). */
  location: Location;
  /** For attributes: the type code the path starts from. */
  owner?: string;
  context?: BackofficeContext;
}

/** Every place a type code or attribute path goes, valid or not yet: for completion and navigation. */
export interface BackofficeSlot {
  kind: 'type' | 'attribute';
  role: BackofficeReferenceRole;
  /** For attributes: the type code the path starts from, if known. */
  owner?: string;
  /** Offsets of the attribute value. */
  start: number;
  end: number;
  /** Where the type code or path starts: after `newProduct.` in a wizard property. */
  pathStart: number;
}

export interface BackofficeFile {
  file: string;
  extension: string;
  contexts: BackofficeContext[];
  references: BackofficeReference[];
  slots: BackofficeSlot[];
}

const localName = (element: XmlElement) => element.name.slice(element.name.indexOf(':') + 1);
const prefixOf = (element: XmlElement) => (element.name.includes(':') ? element.name.slice(0, element.name.indexOf(':')) : '');
const PLAIN_NAME = /^[A-Za-z_]\w*$/;
const PATH = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/;

const NS = 'http://www.hybris.com/cockpitng/';
const LIST_VIEW = `${NS}component/listView`;
const EDITOR_AREA = `${NS}component/editorArea`;
const ADVANCED_SEARCH = `${NS}config/advancedsearch`;
const SIMPLE_SEARCH = `${NS}config/simplesearch`;
const EXPLORER_TREE = `${NS}config/explorertree`;
const WIZARD = `${NS}config/wizard-config`;

/** Elements, by namespace and local name, whose attribute names an attribute of the context type. */
const ATTRIBUTE_SLOTS: Record<string, { attribute: string; role: BackofficeReferenceRole }> = {
  [`${LIST_VIEW} column`]: { attribute: 'qualifier', role: 'column' },
  [`${EDITOR_AREA} attribute`]: { attribute: 'qualifier', role: 'editor-attribute' },
  [`${ADVANCED_SEARCH} field`]: { attribute: 'name', role: 'search-field' },
  [`${ADVANCED_SEARCH} sort-field`]: { attribute: 'name', role: 'sort-field' },
  [`${SIMPLE_SEARCH} field`]: { attribute: 'name', role: 'search-field' },
  [`${SIMPLE_SEARCH} sort-field`]: { attribute: 'name', role: 'sort-field' },
};

export function parseBackofficeConfig(text: string, file: string, extension: string): BackofficeFile {
  const result: BackofficeFile = { file, extension, contexts: [], references: [], slots: [] };
  const root = parseXml(text).root;
  if (!root) return result;
  const lines = new LineIndex(text);
  const slot = (a: XmlAttribute, kind: BackofficeSlot['kind'], role: BackofficeReferenceRole, owner?: string, skip = 0) =>
    result.slots.push({ kind, role, ...(owner ? { owner } : {}), start: a.valueRange.start, end: a.valueRange.end, pathStart: a.valueRange.start + skip });
  const at = (a: XmlAttribute, from = 0, to = a.value.length): Location => ({
    file,
    range: lines.range({ start: a.valueRange.start + from, end: a.valueRange.start + to }),
  });

  const visit = (element: XmlElement, context: BackofficeContext | undefined, variables: Map<string, string>, outerNamespaces: Map<string, string>) => {
    const name = localName(element);
    // Prefixes are declared on the element itself or around it.
    let namespaces = outerNamespaces;
    const declarations = element.attributes.filter((a) => a.name === 'xmlns' || a.name.startsWith('xmlns:'));
    if (declarations.length) {
      namespaces = new Map(outerNamespaces);
      for (const d of declarations) namespaces.set(d.name === 'xmlns' ? '' : d.name.slice(6), d.value);
    }
    const namespace = namespaces.get(prefixOf(element)) ?? '';
    let current = context;
    let scope = variables;
    if (name === 'context') {
      const type = findAttribute(element, 'type');
      const mergeBy = findAttribute(element, 'merge-by');
      const parent = findAttribute(element, 'parent');
      const component = findAttribute(element, 'component')?.value;
      current = { location: { file, range: lines.range(element.startTagRange) } };
      // A context without a type of its own (merged by module, say) keeps the outer one's.
      if (type?.value) {
        current.type = type.value.trim();
        current.typeLocation = at(type);
      } else if (context?.type) current.type = context.type;
      if (component) current.component = component;
      if (mergeBy) {
        current.mergeBy = mergeBy.value.trim();
        current.mergeByLocation = at(mergeBy);
      }
      if (parent) {
        current.parent = parent.value.trim();
        current.parentLocation = at(parent);
      }
      result.contexts.push(current);
      scope = new Map();
      if (type) slot(type, 'type', 'context');
      if (parent && current.mergeBy === 'type') slot(parent, 'type', 'parent');
      if (type && PLAIN_NAME.test(type.value.trim())) result.references.push({ kind: 'type', role: 'context', value: type.value.trim(), location: at(type), context: current });
      if (parent && current.mergeBy === 'type' && parent.value.trim() !== 'auto' && PLAIN_NAME.test(parent.value.trim())) {
        result.references.push({ kind: 'type', role: 'parent', value: parent.value.trim(), location: at(parent), context: current });
      }
    } else if (name === 'type-node' && namespace === EXPLORER_TREE) {
      const code = findAttribute(element, 'code');
      if (code) slot(code, 'type', 'type-node');
      if (code && PLAIN_NAME.test(code.value.trim())) result.references.push({ kind: 'type', role: 'type-node', value: code.value.trim(), location: at(code), ...(current ? { context: current } : {}) });
    } else if (name === 'initialize' && namespace === WIZARD) {
      const property = findAttribute(element, 'property')?.value.trim();
      const type = findAttribute(element, 'type');
      const code = type?.value.trim();
      if (type) slot(type, 'type', 'initialize');
      if (type && code && PLAIN_NAME.test(code)) {
        result.references.push({ kind: 'type', role: 'initialize', value: code, location: at(type), ...(current ? { context: current } : {}) });
        if (property) scope.set(property, code);
      }
    } else if (name === 'property' && namespace === WIZARD) {
      const qualifier = findAttribute(element, 'qualifier');
      const value = qualifier?.value.trim() ?? '';
      const dot = value.indexOf('.');
      const owner = dot > 0 ? scope.get(value.slice(0, dot)) : undefined;
      if (qualifier && owner) slot(qualifier, 'attribute', 'wizard-property', owner, dot + 1);
      if (qualifier && owner && PATH.test(value)) {
        result.references.push({ kind: 'attribute', role: 'wizard-property', value: value.slice(dot + 1), owner, location: at(qualifier, dot + 1, value.length), ...(current ? { context: current } : {}) });
      }
    } else {
      const target = ATTRIBUTE_SLOTS[`${namespace} ${name}`];
      const attribute = target && findAttribute(element, target.attribute);
      const value = attribute?.value.trim();
      // A column drawn by its own renderer may show something that isn't an attribute.
      const rendered = target?.role === 'column' && findAttribute(element, 'spring-bean');
      if (target && attribute && current?.type && PLAIN_NAME.test(current.type)) slot(attribute, 'attribute', target.role, current.type);
      if (target && attribute && value && !rendered && PATH.test(value) && current?.type && PLAIN_NAME.test(current.type)) {
        result.references.push({ kind: 'attribute', role: target.role, value, owner: current.type, location: at(attribute, 0, value.length), context: current });
      }
    }
    for (const child of element.children) visit(child, current, scope, namespaces);
  };
  visit(root, undefined, new Map(), new Map());
  return result;
}

/** The backoffice config of an extension, where Cockpit NG looks for it. */
export function backofficeConfigPath(extensionDir: string, extensionName: string): string {
  return path.join(extensionDir, 'resources', `${extensionName}-backoffice-config.xml`);
}

/** The slot whose value holds `offset`, and the part of the path at it. */
export function backofficeSlotAt(file: BackofficeFile, text: string, offset: number): { slot: BackofficeSlot; segments: string[]; index: number; segmentStart: number; segmentEnd: number } | undefined {
  const slot = file.slots.find((s) => offset >= s.pathStart && offset <= s.end);
  if (!slot) return undefined;
  const value = text.slice(slot.pathStart, slot.end);
  if (slot.kind === 'type') return { slot, segments: [value.trim()], index: 0, segmentStart: slot.pathStart, segmentEnd: slot.end };
  const segments = value.split('.');
  const index = text.slice(slot.pathStart, offset).split('.').length - 1;
  const segmentStart = slot.pathStart + segments.slice(0, index).reduce((n, s) => n + s.length + 1, 0);
  return { slot, segments, index, segmentStart, segmentEnd: segmentStart + (segments[index]?.length ?? 0) };
}
