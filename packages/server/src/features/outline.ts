// Outlines with the names that matter instead of element names: items.xml (type codes,
// qualifiers, relation ends, enum values), beans.xml (bean classes, properties), business
// processes (nodes and their transitions), Spring XML (beans, aliases, imports, scans),
// Backoffice config (contexts), Backoffice widgets (widgets as nested, extensions, connections,
// imports), localextensions.xml and extensioninfo.xml, and ImpEx (macros,
// blocks with their columns and the document ids their rows define, user rights).
import { attribute, childElements, documentIds, findAttribute, LineIndex, parseWidgetsXml, parseXml, type ImpexDocument, type Span, type WidgetDeclaration, type XmlElement } from '@vscode-hybris/core';
import { SymbolKind, type DocumentSymbol } from 'vscode-languageserver';

const ITEMS_SECTIONS: Record<string, string> = {
  atomictypes: 'Atomic types',
  collectiontypes: 'Collection types',
  enumtypes: 'Enum types',
  maptypes: 'Map types',
  relations: 'Relations',
  itemtypes: 'Item types',
};

class OutlineBuilder {
  private readonly lines: LineIndex;

  constructor(text: string) {
    this.lines = new LineIndex(text);
  }

  /** A symbol over offsets. */
  span(span: Span, name: string, kind: SymbolKind, detail?: string, selection: Span = span, children: DocumentSymbol[] = []): DocumentSymbol {
    return { name: name || '(unnamed)', kind, range: this.lines.range(span), selectionRange: this.lines.range(selection), ...(detail ? { detail } : {}), ...(children.length ? { children } : {}) };
  }

  /** A symbol for `element`, selecting the value of `nameAttribute` when there is one. */
  symbol(element: XmlElement, name: string, kind: SymbolKind, detail?: string, nameAttribute?: string, children: DocumentSymbol[] = []): DocumentSymbol {
    const range = this.lines.range(element.range);
    const value = nameAttribute ? findAttribute(element, nameAttribute) : undefined;
    const selectionRange = value ? this.lines.range(value.valueRange) : this.lines.range(element.startTagRange);
    return { name: name || '(unnamed)', kind, range, selectionRange, ...(detail ? { detail } : {}), ...(children.length ? { children } : {}) };
  }
}

export function itemsOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const b = new OutlineBuilder(text);

  const itemType = (element: XmlElement): DocumentSymbol => {
    const code = attribute(element, 'code') ?? '';
    const deployment = childElements(element, 'deployment')[0];
    const table = deployment && attribute(deployment, 'table');
    const adds = attribute(element, 'autocreate') === 'false';
    const detail = [adds ? 'adds to the type' : `extends ${attribute(element, 'extends') ?? 'GenericItem'}`, attribute(element, 'abstract') === 'true' ? 'abstract' : '', table ? `table ${table}` : '']
      .filter(Boolean)
      .join(' · ');
    const attributes = childElements(element, 'attributes').flatMap((a) =>
      childElements(a, 'attribute').map((attr) =>
        b.symbol(attr, attribute(attr, 'qualifier')?.trim() ?? '', SymbolKind.Property, attribute(attr, 'type')?.trim(), 'qualifier'),
      ),
    );
    const indexes = childElements(element, 'indexes').flatMap((i) =>
      childElements(i, 'index').map((index) =>
        b.symbol(
          index,
          attribute(index, 'name') ?? '',
          SymbolKind.Key,
          `index on ${childElements(index, 'key').map((k) => attribute(k, 'attribute')).filter(Boolean).join(', ')}${attribute(index, 'unique') === 'true' ? ', unique' : ''}`,
          'name',
        ),
      ),
    );
    return b.symbol(element, code, SymbolKind.Class, detail, 'code', [...attributes, ...indexes]);
  };

  const entry = (element: XmlElement): DocumentSymbol[] => {
    switch (element.name) {
      case 'atomictype': {
        const extendsClass = attribute(element, 'extends');
        return [b.symbol(element, attribute(element, 'class') ?? '', SymbolKind.Class, extendsClass && `extends ${extendsClass}`, 'class')];
      }
      case 'collectiontype':
        return [b.symbol(element, attribute(element, 'code') ?? '', SymbolKind.Array, `${attribute(element, 'type') ?? 'collection'} of ${attribute(element, 'elementtype') ?? '?'}`, 'code')];
      case 'maptype':
        return [b.symbol(element, attribute(element, 'code') ?? '', SymbolKind.Object, `${attribute(element, 'argumenttype') ?? '?'} → ${attribute(element, 'returntype') ?? '?'}`, 'code')];
      case 'enumtype': {
        const values = childElements(element, 'value').map((v) => b.symbol(v, attribute(v, 'code') ?? '', SymbolKind.EnumMember, undefined, 'code'));
        const detail = [attribute(element, 'autocreate') === 'false' ? 'adds values' : '', attribute(element, 'dynamic') === 'true' ? 'dynamic' : ''].filter(Boolean).join(' · ');
        return [b.symbol(element, attribute(element, 'code') ?? '', SymbolKind.Enum, detail, 'code', values)];
      }
      case 'relation': {
        const ends = ['sourceElement', 'targetElement'].flatMap((name) => childElements(element, name));
        const describe = (end: XmlElement) => `${attribute(end, 'type') ?? '?'} (${attribute(end, 'cardinality') ?? 'one'})`;
        const [source, target] = ends;
        const endSymbols = ends.map((end) =>
          b.symbol(
            end,
            attribute(end, 'qualifier') ?? '(no qualifier)',
            SymbolKind.Field,
            `${end.name === 'sourceElement' ? 'source' : 'target'}: ${describe(end)}${attribute(end, 'ordered') === 'true' ? ', ordered' : ''}`,
            attribute(end, 'qualifier') ? 'qualifier' : 'type',
          ),
        );
        const detail = source && target ? `${describe(source)} ↔ ${describe(target)}` : undefined;
        return [b.symbol(element, attribute(element, 'code') ?? '', SymbolKind.Interface, detail, 'code', endSymbols)];
      }
      case 'typegroup':
        return [b.symbol(element, attribute(element, 'name') ?? '', SymbolKind.Package, undefined, 'name', childElements(element, 'itemtype').map(itemType))];
      case 'itemtype':
        return [itemType(element)];
      default:
        return [];
    }
  };

  return root.children.flatMap((section) => {
    const title = ITEMS_SECTIONS[section.name];
    if (!title) return [];
    const children = section.children.flatMap(entry);
    return children.length ? [b.symbol(section, title, SymbolKind.Namespace, `${children.length}`, undefined, children)] : [];
  });
}

export function beansOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const b = new OutlineBuilder(text);
  const short = (className: string) => className.split('.').at(-1)!.replace(/<.*$/, '');
  return root.children.flatMap((element) => {
    const className = attribute(element, 'class') ?? '';
    const pkg = className.includes('.') ? className.slice(0, className.lastIndexOf('.')) : '';
    if (element.name === 'bean' || element.name === 'event') {
      const properties = childElements(element, 'property').map((p) => b.symbol(p, attribute(p, 'name') ?? '', SymbolKind.Property, attribute(p, 'type'), 'name'));
      const extendsClass = attribute(element, 'extends');
      const detail = [extendsClass ? `extends ${short(extendsClass)}` : '', element.name === 'event' ? 'event' : '', pkg].filter(Boolean).join(' · ');
      return [b.symbol(element, short(className), SymbolKind.Class, detail, 'class', properties)];
    }
    if (element.name === 'enum') {
      const values = childElements(element, 'value').map((v) => b.symbol(v, v.text.trim(), SymbolKind.EnumMember));
      return [b.symbol(element, short(className), SymbolKind.Enum, pkg, 'class', values)];
    }
    return [];
  });
}

const local = (element: XmlElement) => element.name.slice(element.name.indexOf(':') + 1);
const shortClass = (className: string | undefined) => className?.trim().split('.').at(-1);

const PROCESS_NODES: Record<string, SymbolKind> = {
  action: SymbolKind.Function,
  scriptAction: SymbolKind.Function,
  wait: SymbolKind.Event,
  notify: SymbolKind.Event,
  split: SymbolKind.Struct,
  join: SymbolKind.Struct,
  end: SymbolKind.EnumMember,
};

export function processOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root || local(root) !== 'process') return [];
  const b = new OutlineBuilder(text);
  const leadsTo = (element: XmlElement): DocumentSymbol[] => {
    const next: DocumentSymbol[] = [];
    const then = findAttribute(element, 'then');
    if (then) next.push(b.span(then.valueRange, `then → ${then.value}`, SymbolKind.Key));
    for (const child of element.children) {
      const name = local(child);
      if (name === 'transition') next.push(b.symbol(child, `${attribute(child, 'name') ?? '?'} → ${attribute(child, 'to') ?? '?'}`, SymbolKind.Key));
      else if (name === 'targetNode') next.push(b.symbol(child, `→ ${attribute(child, 'name') ?? '?'}`, SymbolKind.Key));
      else if (name === 'timeout') next.push(b.symbol(child, `timeout ${attribute(child, 'delay') ?? ''} → ${attribute(child, 'then') ?? '?'}`, SymbolKind.Key));
      else if (name === 'case') {
        for (const choice of child.children) if (local(choice) === 'choice') next.push(b.symbol(choice, `${attribute(choice, 'id') ?? '?'} → ${attribute(choice, 'then') ?? '?'}`, SymbolKind.Key));
      }
    }
    return next;
  };
  const children = root.children.flatMap((element) => {
    const name = local(element);
    if (name === 'contextParameter') return [b.symbol(element, attribute(element, 'name') ?? '', SymbolKind.Field, shortClass(attribute(element, 'type')), 'name')];
    const kind = PROCESS_NODES[name];
    if (!kind) return [];
    const detail = name === 'action' ? attribute(element, 'bean') : name === 'end' ? attribute(element, 'state') : name;
    return [b.symbol(element, attribute(element, 'id') ?? '', kind, detail, 'id', leadsTo(element))];
  });
  return [b.symbol(root, attribute(root, 'name') ?? 'process', SymbolKind.Namespace, shortClass(attribute(root, 'processClass')), 'name', children)];
}

/** Whether XML text is a Spring file: its root is <beans> in Spring's namespace. */
export function isSpringXml(text: string): boolean {
  const head = text.slice(0, 8000).replace(/<!--[\s\S]*?-->/g, (c) => ' '.repeat(c.length));
  const root = /<(?![?!])([\w.-]+:)?([\w.-]+)\b[^>]*>/.exec(head);
  return Boolean(root && root[2] === 'beans' && root[0].includes('springframework'));
}

export function springOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root || local(root) !== 'beans') return [];
  const b = new OutlineBuilder(text);
  const entries = (parent: XmlElement): DocumentSymbol[] =>
    parent.children.flatMap((element) => {
      const name = local(element);
      if (name === 'beans') return [b.symbol(element, `profile ${attribute(element, 'profile') ?? ''}`.trim(), SymbolKind.Namespace, undefined, 'profile', entries(element))];
      if (name === 'import') return [b.symbol(element, attribute(element, 'resource') ?? '', SymbolKind.Module, 'import', 'resource')];
      if (name === 'alias') return [b.symbol(element, attribute(element, 'alias') ?? '', SymbolKind.Variable, `→ ${attribute(element, 'name') ?? '?'}`, 'alias')];
      if (name === 'component-scan') return [b.symbol(element, attribute(element, 'base-package') ?? '', SymbolKind.Package, 'component scan', 'base-package')];
      const id = attribute(element, 'id') ?? attribute(element, 'name')?.split(/[\s,;]+/)[0];
      const className = attribute(element, 'class');
      if (name === 'bean') {
        return [b.symbol(element, id ?? `(${shortClass(className) ?? attribute(element, 'parent') ?? 'bean'})`, SymbolKind.Object, className?.trim() ?? (attribute(element, 'parent') ? `parent ${attribute(element, 'parent')}` : undefined), id ? (attribute(element, 'id') ? 'id' : 'name') : 'class')];
      }
      // util:list, util:map, security:authentication-manager and the like, when named.
      if (id) return [b.symbol(element, id, name === 'list' || name === 'set' ? SymbolKind.Array : name === 'map' ? SymbolKind.Object : SymbolKind.Variable, element.name, attribute(element, 'id') ? 'id' : 'name')];
      return [];
    });
  return entries(root);
}

export function backofficeOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const b = new OutlineBuilder(text);
  const contexts = (parent: XmlElement): DocumentSymbol[] =>
    parent.children.flatMap((element) => {
      if (local(element) !== 'context') return [];
      const type = attribute(element, 'type');
      const component = attribute(element, 'component');
      const detail = [type, attribute(element, 'merge-by') && `merge-by ${attribute(element, 'merge-by')}`, attribute(element, 'parent') && `parent ${attribute(element, 'parent')}`, attribute(element, 'principal')]
        .filter(Boolean)
        .join(' · ');
      return [b.symbol(element, component ?? type ?? 'context', SymbolKind.Object, detail, component ? 'component' : 'type', contexts(element))];
    });
  return contexts(root);
}

export function widgetsOutline(text: string): DocumentSymbol[] {
  const file = parseWidgetsXml(text);
  if (!file) return [];
  const b = new OutlineBuilder(text);
  const widget = (w: WidgetDeclaration): DocumentSymbol =>
    b.span(w.range, w.id.value, SymbolKind.Class, [w.definition?.value, w.slot && `slot ${w.slot}`, w.template && 'template'].filter(Boolean).join(' · '), w.id, w.children.map(widget));
  const entries: { start: number; symbol: DocumentSymbol }[] = [];
  for (const w of file.roots) entries.push({ start: w.range.start, symbol: widget(w) });
  for (const e of file.extensions) {
    const changes = [
      ...e.widgets.map(widget),
      ...e.removes.map((r) => b.span(r, `remove ${r.value}`, SymbolKind.Null)),
      ...e.moves.flatMap((m) => (m.widget ? [b.span(m.widget, `move ${m.widget.value}${m.target ? ` → ${m.target.value}` : ''}`, SymbolKind.Event)] : [])),
    ];
    entries.push({ start: e.range.start, symbol: b.span(e.range, e.widgetId.value, SymbolKind.Namespace, 'extension', e.widgetId, changes) });
  }
  for (const c of file.connections) {
    const name = `${c.source?.value ?? '?'}.${c.output?.value ?? '?'} → ${c.target?.value ?? '?'}.${c.input?.value ?? '?'}`;
    entries.push({ start: c.range.start, symbol: b.span(c.range, name, SymbolKind.Event, c.removal ? 'connection removed' : 'connection', c.source ?? c.range) });
  }
  for (const i of file.imports) entries.push({ start: i.start, symbol: b.span(i, i.value, SymbolKind.Module, 'import') });
  return entries.sort((x, y) => x.start - y.start).map((e) => e.symbol);
}

export function extensionConfigOutline(text: string): DocumentSymbol[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const b = new OutlineBuilder(text);
  if (local(root) === 'hybrisconfig') {
    return root.children.flatMap((section) =>
      local(section) !== 'extensions'
        ? []
        : section.children.flatMap((element) => {
            if (local(element) === 'path') return [b.symbol(element, attribute(element, 'dir') ?? '', SymbolKind.Package, attribute(element, 'autoload') === 'false' ? 'path' : 'path, autoload', 'dir')];
            if (local(element) === 'extension') {
              const name = attribute(element, 'name');
              return [b.symbol(element, name ?? attribute(element, 'dir') ?? '', SymbolKind.Module, name ? undefined : 'dir', name ? 'name' : 'dir')];
            }
            return [];
          }),
    );
  }
  const extension = root.children.find((c) => local(c) === 'extension');
  if (!extension) return [];
  const children = extension.children.flatMap((element) => {
    const name = local(element);
    if (name === 'requires-extension') return [b.symbol(element, attribute(element, 'name') ?? '', SymbolKind.Module, 'requires', 'name')];
    if (name === 'coremodule') return [b.symbol(element, 'core module', SymbolKind.Package, shortClass(attribute(element, 'manager')))];
    if (name === 'webmodule') return [b.symbol(element, 'web module', SymbolKind.Package, attribute(element, 'webroot'))];
    return [];
  });
  return [b.symbol(extension, attribute(extension, 'name') ?? '', SymbolKind.Module, 'extension', 'name', children)];
}

export function impexOutline(doc: ImpexDocument): DocumentSymbol[] {
  const b = new OutlineBuilder(doc.text);
  const symbols: { at: number; symbol: DocumentSymbol }[] = [];
  for (const macro of doc.macros) symbols.push({ at: macro.span.start, symbol: b.span(macro.span, `$${macro.name}`, SymbolKind.Constant, macro.value.trim().slice(0, 60), macro.nameSpan) });
  // The ids the rows define, under their block after its columns.
  const definitions = documentIds(doc).definitions;
  for (const block of doc.blocks) {
    const end = block.rows.at(-1)?.span.end ?? block.header.span.end;
    const columns = block.header.columns.flatMap((c) => {
      if (!c.attribute || !c.text.trim()) return [];
      const modifiers = c.attribute.modifiers.length ? doc.text.slice(c.attribute.span.end, c.attribute.fullSpan.end).trim() : '';
      return [b.span(c.span, doc.text.slice(c.attribute.span.start, c.attribute.span.end), SymbolKind.Field, modifiers || undefined, c.attribute.span)];
    });
    const rowsOfBlock = new Set(block.rows);
    for (const d of definitions) if (rowsOfBlock.has(d.row)) columns.push(b.span(d.row.span, d.value, SymbolKind.Key, `&${d.qualifier}`, d.span));
    const rows = block.rows.length;
    symbols.push({
      at: block.header.span.start,
      symbol: b.span({ start: block.header.span.start, end }, `${block.header.mode} ${block.header.typeCode}`, SymbolKind.Class, `${rows} ${rows === 1 ? 'row' : 'rows'}`, block.header.typeSpan, columns),
    });
  }
  for (const rights of doc.userRights) symbols.push({ at: rights.start, symbol: b.span(rights, 'user rights', SymbolKind.Namespace) });
  return symbols.sort((x, y) => x.at - y.at).map((s) => s.symbol);
}
