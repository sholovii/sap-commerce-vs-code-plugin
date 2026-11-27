// Reads one <extension>-items.xml into declarations and type references with positions.
// Defaults follow SAP's items.xsd: autocreate is true, so autocreate="false" extends an
// existing type; relation ends are navigable unless navigable="false".
import { LineIndex, type Location } from '../text';
import { attribute, childElement, childElements, findAttribute, parseXml, type XmlElement } from '../xml';

export type TypeKind = 'item' | 'enum' | 'relation' | 'collection' | 'map' | 'atomic';

export interface EnumValueDeclaration {
  code: string;
  extension: string;
  location: Location;
}

export interface RelationEnd {
  type: string;
  qualifier?: string;
  many: boolean;
  navigable: boolean;
  collectionType?: string;
  ordered: boolean;
  /** As written; items.xsd's default is `many`. */
  cardinality?: string;
  location: Location;
}

export interface IndexDeclaration {
  name: string;
  unique: boolean;
  /** The attributes of its keys, as written. */
  keys: string[];
  /** The `name` value. */
  location: Location;
}

export interface TypeDeclaration {
  code: string;
  kind: TypeKind;
  extension: string;
  /** The `code` value (the `class` value for atomic types). */
  location: Location;
  /** True for the declaration that creates the type, false for one that adds to it. */
  creates: boolean;
  extends?: string;
  abstract?: boolean;
  jaloClass?: string;
  /** `location` is the typecode value, `tableLocation` the table name. */
  deployment?: { table: string; typecode: string; location: Location; tableLocation: Location };
  description?: string;
  enumValues?: EnumValueDeclaration[];
  dynamic?: boolean;
  elementType?: string;
  collectionType?: string;
  argumentType?: string;
  returnType?: string;
  relation?: { localized: boolean; source: RelationEnd; target: RelationEnd };
  /** Set for types the platform generates, such as the collection type of a relation end. */
  generatedBy?: string;
  /** The `<indexes>` of an item type. */
  indexes?: IndexDeclaration[];
}

export interface AttributeDeclaration {
  qualifier: string;
  /** Code of the type the attribute belongs to. */
  owner: string;
  type: string;
  /** Set for relation ends with cardinality "many". */
  many?: boolean;
  collectionType?: string;
  extension: string;
  /** The `qualifier` value. */
  location: Location;
  persistence?: string;
  /** The `<columntype>` values of its persistence: `database: value`, or the value alone without a database. */
  columnTypes?: string[];
  /** The bean that computes a dynamic attribute. */
  attributeHandler?: string;
  /** The `metatype`, for example ViewAttributeDescriptor on the attributes of a view type. */
  metatype?: string;
  modifiers: Record<string, string>;
  defaultValue?: string;
  description?: string;
  redeclare: boolean;
  /** Set when the attribute comes from a relation end. */
  relation?: string;
}

export type ReferenceRole = 'extends' | 'attribute-type' | 'relation-end' | 'element-type' | 'argument-type' | 'return-type';

export interface TypeReference {
  code: string;
  role: ReferenceRole;
  location: Location;
}

export interface ItemsFile {
  file: string;
  extension: string;
  types: TypeDeclaration[];
  attributes: AttributeDeclaration[];
  references: TypeReference[];
}

const SECTIONS = ['atomictypes', 'collectiontypes', 'enumtypes', 'maptypes', 'relations', 'itemtypes'] as const;

export function parseItemsXml(text: string, file: string, extension: string): ItemsFile {
  const result: ItemsFile = { file, extension, types: [], attributes: [], references: [] };
  const root = parseXml(text).root;
  if (!root) return result;
  const lines = new LineIndex(text);

  const locate = (element: XmlElement, name: string): Location | undefined => {
    const a = findAttribute(element, name);
    return a ? { file, range: lines.range(a.valueRange) } : undefined;
  };
  const reference = (element: XmlElement, name: string, role: ReferenceRole) => {
    // Trimmed like qualifiers: type=" localized:java.lang.String" happens and works.
    const code = attribute(element, name)?.trim();
    const location = locate(element, name);
    if (code && location) result.references.push({ code, role, location });
  };
  const creates = (element: XmlElement) => attribute(element, 'autocreate') !== 'false';
  const description = (element: XmlElement) => childElement(element, 'description')?.text.trim() || undefined;

  for (const section of SECTIONS) {
    for (const container of childElements(root, section)) {
      const elements = section === 'itemtypes' ? itemTypeElements(container) : container.children;
      for (const element of elements) {
        switch (element.name) {
          case 'atomictype': {
            const code = attribute(element, 'class');
            const location = locate(element, 'class');
            if (!code || !location) break;
            result.types.push(compact({ code, kind: 'atomic', extension, location, creates: creates(element), extends: attribute(element, 'extends') }));
            reference(element, 'extends', 'extends');
            break;
          }
          case 'collectiontype': {
            const code = attribute(element, 'code');
            const location = locate(element, 'code');
            if (!code || !location) break;
            result.types.push(
              compact({
                code,
                kind: 'collection',
                extension,
                location,
                creates: creates(element),
                elementType: attribute(element, 'elementtype'),
                collectionType: attribute(element, 'type') ?? 'collection',
              }),
            );
            reference(element, 'elementtype', 'element-type');
            break;
          }
          case 'maptype': {
            const code = attribute(element, 'code');
            const location = locate(element, 'code');
            if (!code || !location) break;
            result.types.push(
              compact({
                code,
                kind: 'map',
                extension,
                location,
                creates: creates(element),
                argumentType: attribute(element, 'argumenttype'),
                returnType: attribute(element, 'returntype'),
              }),
            );
            reference(element, 'argumenttype', 'argument-type');
            reference(element, 'returntype', 'return-type');
            break;
          }
          case 'enumtype': {
            const code = attribute(element, 'code');
            const location = locate(element, 'code');
            if (!code || !location) break;
            const enumValues = childElements(element, 'value').flatMap((v) => {
              const valueCode = attribute(v, 'code');
              const valueLocation = locate(v, 'code');
              return valueCode && valueLocation ? [{ code: valueCode, extension, location: valueLocation }] : [];
            });
            result.types.push(
              compact({
                code,
                kind: 'enum',
                extension,
                location,
                creates: creates(element),
                dynamic: attribute(element, 'dynamic') === 'true',
                jaloClass: attribute(element, 'jaloclass'),
                description: description(element),
                enumValues,
              }),
            );
            break;
          }
          case 'relation': {
            readRelation(element);
            break;
          }
          case 'itemtype': {
            readItemType(element);
            break;
          }
        }
      }
    }
  }
  return result;

  function readItemType(element: XmlElement) {
    const code = attribute(element, 'code');
    const location = locate(element, 'code');
    if (!code || !location) return;
    result.types.push(
      compact({
        code,
        kind: 'item',
        extension,
        location,
        creates: creates(element),
        extends: attribute(element, 'extends')?.trim(),
        abstract: attribute(element, 'abstract') === 'true' ? true : undefined,
        jaloClass: attribute(element, 'jaloclass'),
        deployment: deploymentOf(element),
        description: description(element),
        indexes: indexesOf(element),
      }),
    );
    reference(element, 'extends', 'extends');

    for (const attributes of childElements(element, 'attributes')) {
      for (const a of childElements(attributes, 'attribute')) {
        // Trimmed: qualifiers with a trailing space happen in real projects.
        const qualifier = attribute(a, 'qualifier')?.trim();
        const qualifierLocation = locate(a, 'qualifier');
        const type = attribute(a, 'type')?.trim();
        if (!qualifier || !qualifierLocation || !type) continue;
        const modifiers = childElement(a, 'modifiers');
        const persistence = childElement(a, 'persistence');
        result.attributes.push(
          compact({
            qualifier,
            owner: code,
            type,
            extension,
            location: qualifierLocation,
            persistence: persistence && attribute(persistence, 'type'),
            columnTypes: persistence ? columnTypesOf(persistence) : undefined,
            attributeHandler: persistence && attribute(persistence, 'attributeHandler'),
            metatype: attribute(a, 'metatype'),
            modifiers: Object.fromEntries((modifiers?.attributes ?? []).map((m) => [m.name, m.value])),
            defaultValue: childElement(a, 'defaultvalue')?.text.trim() || undefined,
            description: description(a),
            redeclare: attribute(a, 'redeclare') === 'true',
          }),
        );
        reference(a, 'type', 'attribute-type');
      }
    }
  }

  function readRelation(element: XmlElement) {
    const code = attribute(element, 'code');
    const location = locate(element, 'code');
    const sourceElement = childElement(element, 'sourceElement');
    const targetElement = childElement(element, 'targetElement');
    if (!code || !location || !sourceElement || !targetElement) return;
    const source = relationEnd(sourceElement);
    const target = relationEnd(targetElement);
    if (!source || !target) return;
    result.types.push({
      code,
      kind: 'relation',
      extension,
      location,
      creates: creates(element),
      ...(deploymentOf(element) ? { deployment: deploymentOf(element)! } : {}),
      relation: { localized: attribute(element, 'localized') === 'true', source, target },
    });
    reference(sourceElement, 'type', 'relation-end');
    reference(targetElement, 'type', 'relation-end');
    // An end's qualifier names the attribute on the other end's type.
    for (const [end, other, endElement] of [
      [source, target, sourceElement],
      [target, source, targetElement],
    ] as const) {
      if (!end.qualifier || !end.navigable) continue;
      const qualifierLocation = locate(endElement, 'qualifier');
      if (!qualifierLocation) continue;
      result.attributes.push(
        compact({
          qualifier: end.qualifier,
          owner: other.type,
          type: end.type,
          many: end.many || undefined,
          collectionType: end.many ? (end.collectionType ?? 'collection') : undefined,
          extension,
          location: qualifierLocation,
          modifiers: Object.fromEntries((childElement(endElement, 'modifiers')?.attributes ?? []).map((m) => [m.name, m.value])),
          description: description(endElement),
          redeclare: false,
          relation: code,
        }),
      );
    }
  }

  function relationEnd(element: XmlElement): RelationEnd | undefined {
    const type = attribute(element, 'type')?.trim();
    const location = locate(element, 'type');
    if (!type || !location) return undefined;
    return compact({
      type,
      qualifier: attribute(element, 'qualifier'),
      many: attribute(element, 'cardinality') === 'many',
      navigable: attribute(element, 'navigable') !== 'false',
      collectionType: attribute(element, 'collectiontype'),
      ordered: attribute(element, 'ordered') === 'true',
      cardinality: attribute(element, 'cardinality'),
      location,
    });
  }

  function indexesOf(element: XmlElement): IndexDeclaration[] | undefined {
    const indexes = childElements(element, 'indexes').flatMap((container) =>
      childElements(container, 'index').flatMap((index) => {
        const name = attribute(index, 'name')?.trim();
        const location = locate(index, 'name');
        if (!name || !location) return [];
        const keys = childElements(index, 'key').flatMap((key) => attribute(key, 'attribute')?.trim() || []);
        return [{ name, unique: attribute(index, 'unique') === 'true', keys, location }];
      }),
    );
    return indexes.length ? indexes : undefined;
  }

  function columnTypesOf(persistence: XmlElement): string[] | undefined {
    const values = childElements(persistence, 'columntype').map((c) => {
      const database = attribute(c, 'database')?.trim();
      const value = childElement(c, 'value')?.text.trim() ?? '';
      return database ? `${database}: ${value}` : value;
    });
    return values.length ? values : undefined;
  }

  function deploymentOf(element: XmlElement): TypeDeclaration['deployment'] {
    const deployment = childElement(element, 'deployment');
    const table = deployment && attribute(deployment, 'table');
    const typecode = deployment && attribute(deployment, 'typecode');
    const location = deployment && locate(deployment, 'typecode');
    const tableLocation = deployment && locate(deployment, 'table');
    return table && typecode && location && tableLocation ? { table, typecode, location, tableLocation } : undefined;
  }
}

/** Item types, including those inside <typegroup> elements. */
function itemTypeElements(container: XmlElement): XmlElement[] {
  return container.children.flatMap((c) => (c.name === 'typegroup' ? childElements(c, 'itemtype') : c.name === 'itemtype' ? [c] : []));
}

/** Drops undefined properties, so results compare and serialize cleanly. */
function compact<T extends object>(value: T): T {
  for (const key of Object.keys(value) as (keyof T)[]) if (value[key] === undefined) delete value[key];
  return value;
}
