// Outlines of items.xml and beans.xml with the names that matter: type codes, qualifiers,
// relation ends, enum values, bean classes and properties, instead of element names.
import { attribute, childElements, findAttribute, LineIndex, parseXml, type XmlElement } from '@vscode-hybris/core';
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
