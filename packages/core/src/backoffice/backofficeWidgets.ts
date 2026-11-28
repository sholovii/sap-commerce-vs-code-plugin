// Reads a Backoffice widgets file (`<ext>-backoffice-widgets.xml`, the Backoffice's own
// `backoffice-widgets.xml` and the files they import) and a widget, action or editor
// definition (`definition.xml`), with offsets for navigation.
//
// How the Backoffice reads them (cockpit NG's XMLWidgetPersistenceService and the Backoffice's
// module-aware subclass, read in their class files): the Backoffice's own file first, then each
// Backoffice module's file in the platform's build order, of which only `widget-extension`,
// `widget-connection`, `widget-connection-remove` and `import` are taken; then the imports
// (each file once, a path relative to the importing file, from the classpath), whose widgets are
// taken too; then the extensions, in that order. A widget is looked up by id through the whole
// tree, the first in document order. An extension of a widget that doesn't exist (yet) is logged
// as an error and skipped; a connection whose source or target doesn't exist is dropped without a
// message. `STUB_<id>` names the stub widget made for an action or editor definition with sockets.
import type { Span } from '../impex/parser';
import { attribute, findAttribute, parseXml, type XmlAttribute, type XmlElement, type XmlRange } from '../xml';

/** An attribute value and where it's written (without its quotes). */
export interface WidgetValue extends Span {
  value: string;
}

export interface WidgetSocketDeclaration {
  direction: 'input' | 'output';
  id: WidgetValue;
  type?: string;
}

export interface WidgetDeclaration {
  id: WidgetValue;
  definition?: WidgetValue;
  slot?: string;
  title?: string;
  template: boolean;
  /** The widget it's in, or the one an extension adds it to. */
  parent?: string;
  /** Added by a widget-extension. */
  inExtension: boolean;
  range: XmlRange;
  children: WidgetDeclaration[];
  /** Its virtual sockets. */
  sockets: WidgetSocketDeclaration[];
}

export interface WidgetExtensionDeclaration {
  widgetId: WidgetValue;
  range: XmlRange;
  widgets: WidgetDeclaration[];
  sockets: WidgetSocketDeclaration[];
  removes: WidgetValue[];
  moves: { widget?: WidgetValue; target?: WidgetValue }[];
}

export interface WidgetConnectionDeclaration {
  /** widget-connection-remove takes a connection out again. */
  removal: boolean;
  source?: WidgetValue;
  output?: WidgetValue;
  target?: WidgetValue;
  input?: WidgetValue;
  range: XmlRange;
}

/** What a value at the cursor is. */
export type WidgetSlot =
  | {
      kind: 'widget';
      /** declaration: a widget's own id. */
      role: 'declaration' | 'source' | 'target' | 'extension' | 'remove' | 'move' | 'move-target' | 'removed-source' | 'removed-target';
      value: string;
      start: number;
      end: number;
    }
  | { kind: 'definition'; value: string; start: number; end: number }
  | {
      kind: 'socket';
      direction: 'input' | 'output';
      /** The widget whose socket it is: a connection's source or target, or the widget that declares it. */
      widget?: string;
      declaration: boolean;
      value: string;
      start: number;
      end: number;
    }
  | { kind: 'import'; value: string; start: number; end: number };

export interface WidgetsFile {
  /** Top-level widgets (a module's file's are ignored by the Backoffice, an imported file's aren't). */
  roots: WidgetDeclaration[];
  /** Every widget, nested ones and those extensions add, in document order. */
  widgets: WidgetDeclaration[];
  extensions: WidgetExtensionDeclaration[];
  connections: WidgetConnectionDeclaration[];
  imports: WidgetValue[];
  slots: WidgetSlot[];
}

const local = (element: XmlElement) => element.name.slice(element.name.indexOf(':') + 1);
const valueOf = (a: XmlAttribute): WidgetValue => {
  const value = a.value.trim();
  const lead = a.value.length - a.value.trimStart().length;
  return { value, start: a.valueRange.start + lead, end: a.valueRange.start + lead + value.length };
};
const valueAt = (element: XmlElement, name: string): WidgetValue | undefined => {
  const a = findAttribute(element, name);
  return a ? valueOf(a) : undefined;
};

/** The first element's name, without reading the whole file: comments, the declaration and a DOCTYPE skipped. */
export function rootElementName(text: string): string | undefined {
  const head = text.slice(0, 4000).replace(/<!--[\s\S]*?(-->|$)/g, '');
  return /<(?![?!])([\w.:-]+)/.exec(head)?.[1];
}

/** Whether XML text is a widgets file: its root is `<widgets>`. */
export function isWidgetsXml(text: string): boolean {
  return rootElementName(text) === 'widgets';
}

export function parseWidgetsXml(text: string): WidgetsFile | undefined {
  const root = parseXml(text).root;
  if (!root || local(root) !== 'widgets') return undefined;
  const file: WidgetsFile = { roots: [], widgets: [], extensions: [], connections: [], imports: [], slots: [] };
  const widgetSlot = (v: WidgetValue | undefined, role: Extract<WidgetSlot, { kind: 'widget' }>['role']) => {
    if (v) file.slots.push({ kind: 'widget', role, value: v.value, start: v.start, end: v.end });
  };

  const socketsOf = (element: XmlElement, widget: string | undefined): WidgetSocketDeclaration[] => {
    const sockets: WidgetSocketDeclaration[] = [];
    for (const group of element.children) {
      if (local(group) !== 'virtual-sockets') continue;
      for (const socket of group.children) {
        const direction = local(socket);
        const id = valueAt(socket, 'id');
        if ((direction !== 'input' && direction !== 'output') || !id) continue;
        const type = attribute(socket, 'type');
        sockets.push({ direction, id, ...(type ? { type } : {}) });
        file.slots.push({ kind: 'socket', direction, ...(widget ? { widget } : {}), declaration: true, value: id.value, start: id.start, end: id.end });
      }
    }
    return sockets;
  };

  const widget = (element: XmlElement, parent: string | undefined, inExtension: boolean): WidgetDeclaration | undefined => {
    const id = valueAt(element, 'id');
    if (!id) {
      // Still read what's inside, for the slots.
      for (const child of element.children) if (local(child) === 'widget') widget(child, parent, inExtension);
      return undefined;
    }
    const definition = valueAt(element, 'widgetDefinitionId');
    const slot = attribute(element, 'slotId');
    const title = attribute(element, 'title');
    const declaration: WidgetDeclaration = {
      id,
      ...(definition ? { definition } : {}),
      ...(slot ? { slot } : {}),
      ...(title ? { title } : {}),
      template: attribute(element, 'template')?.trim() === 'true',
      ...(parent ? { parent } : {}),
      inExtension,
      range: element.range,
      children: [],
      sockets: [],
    };
    file.widgets.push(declaration);
    widgetSlot(id, 'declaration');
    if (definition) file.slots.push({ kind: 'definition', value: definition.value, start: definition.start, end: definition.end });
    declaration.sockets = socketsOf(element, id.value);
    for (const child of element.children) {
      if (local(child) !== 'widget') continue;
      const inner = widget(child, id.value, inExtension);
      if (inner) declaration.children.push(inner);
    }
    return declaration;
  };

  for (const element of root.children) {
    const name = local(element);
    if (name === 'widget') {
      const declaration = widget(element, undefined, false);
      if (declaration) file.roots.push(declaration);
    } else if (name === 'import') {
      const resource = valueAt(element, 'resource');
      if (resource) {
        file.imports.push(resource);
        file.slots.push({ kind: 'import', value: resource.value, start: resource.start, end: resource.end });
      }
    } else if (name === 'widget-extension') {
      const widgetId = valueAt(element, 'widgetId');
      if (!widgetId) continue;
      widgetSlot(widgetId, 'extension');
      const extension: WidgetExtensionDeclaration = { widgetId, range: element.range, widgets: [], sockets: socketsOf(element, widgetId.value), removes: [], moves: [] };
      for (const child of element.children) {
        const what = local(child);
        if (what === 'widget') {
          const declaration = widget(child, widgetId.value, true);
          if (declaration) extension.widgets.push(declaration);
        } else if (what === 'remove') {
          const removed = valueAt(child, 'widgetId');
          if (removed) extension.removes.push(removed);
          widgetSlot(removed, 'remove');
        } else if (what === 'move') {
          const moved = valueAt(child, 'widgetId');
          const target = valueAt(child, 'targetWidgetId');
          extension.moves.push({ ...(moved ? { widget: moved } : {}), ...(target ? { target } : {}) });
          widgetSlot(moved, 'move');
          widgetSlot(target, 'move-target');
        }
      }
      file.extensions.push(extension);
    } else if (name === 'widget-connection' || name === 'widget-connection-remove') {
      const removal = name === 'widget-connection-remove';
      const source = valueAt(element, 'sourceWidgetId');
      const output = valueAt(element, 'outputId');
      const target = valueAt(element, 'targetWidgetId');
      const input = valueAt(element, 'inputId');
      file.connections.push({ removal, ...(source ? { source } : {}), ...(output ? { output } : {}), ...(target ? { target } : {}), ...(input ? { input } : {}), range: element.range });
      widgetSlot(source, removal ? 'removed-source' : 'source');
      widgetSlot(target, removal ? 'removed-target' : 'target');
      if (output) file.slots.push({ kind: 'socket', direction: 'output', ...(source?.value ? { widget: source.value } : {}), declaration: false, value: output.value, start: output.start, end: output.end });
      if (input) file.slots.push({ kind: 'socket', direction: 'input', ...(target?.value ? { widget: target.value } : {}), declaration: false, value: input.value, start: input.start, end: input.end });
    }
  }
  return file;
}

/** The value at the cursor (its end counts, for a cursor after the last character). */
export function widgetSlotAt(file: WidgetsFile, offset: number): WidgetSlot | undefined {
  return file.slots.find((s) => offset >= s.start && offset <= s.end);
}

/** A widget, action or editor definition (`definition.xml`). */
export interface ComponentDefinition {
  /** `widget`, `action`, `editor`: the root element without `-definition`. */
  kind: string;
  /** Its code. A definition without one extends the definition it names in `extends`. */
  id?: WidgetValue;
  extends?: WidgetValue;
  name?: string;
  /** The root element's start tag, for a definition without an id. */
  start: number;
  sockets: WidgetSocketDeclaration[];
}

export function parseComponentDefinition(text: string): ComponentDefinition | undefined {
  const root = parseXml(text).root;
  if (!root || !local(root).endsWith('-definition')) return undefined;
  const id = valueAt(root, 'id');
  const parent = valueAt(root, 'extends');
  const name = root.children.find((c) => local(c) === 'name')?.text.trim();
  const definition: ComponentDefinition = {
    kind: local(root).slice(0, -'-definition'.length),
    ...(id?.value ? { id } : {}),
    ...(parent?.value ? { extends: parent } : {}),
    ...(name ? { name } : {}),
    start: root.startTagRange.start,
    sockets: [],
  };
  for (const group of root.children) {
    if (local(group) !== 'sockets') continue;
    for (const socket of group.children) {
      const direction = local(socket);
      const socketId = valueAt(socket, 'id');
      if ((direction !== 'input' && direction !== 'output') || !socketId) continue;
      const type = attribute(socket, 'type');
      definition.sockets.push({ direction, id: socketId, ...(type ? { type } : {}) });
    }
  }
  return definition;
}
