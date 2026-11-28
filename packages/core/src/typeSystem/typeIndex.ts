// The merged type system of a project: every items.xml of the loaded extensions, in load order.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ProjectModel } from '../project/discovery';
import {
  parseItemsXml,
  type AttributeDeclaration,
  type EnumValueDeclaration,
  type ItemsFile,
  type TypeDeclaration,
  type TypeKind,
  type TypeReference,
} from './itemsXml';
import { readText } from '../readText';

export interface TypeInfo {
  code: string;
  kind: TypeKind;
  /** All declarations in load order: the one that creates the type, then the ones that add to it. */
  declarations: TypeDeclaration[];
  /** The declaration that creates the type, if any extension does. */
  creator?: TypeDeclaration;
  /** Supertype code. Item types without `extends` extend GenericItem. */
  extends?: string;
  /** Attributes declared on this type, from every extension, in load order. */
  attributes: AttributeDeclaration[];
  /** Enum values from every extension, in load order. */
  enumValues: EnumValueDeclaration[];
  /** Java primitives, which the platform knows without an items.xml declaration. */
  builtIn?: boolean;
}

const PRIMITIVE_TYPES = ['boolean', 'byte', 'char', 'double', 'float', 'int', 'long', 'short'];

export interface InheritedAttribute {
  attribute: AttributeDeclaration;
  /** Code of the type that declares it. */
  declaredOn: string;
}

/** The items.xml of an extension, where the platform looks for it. */
export function itemsXmlPath(extensionDir: string, extensionName: string): string {
  return path.join(extensionDir, 'resources', `${extensionName}-items.xml`);
}

export class TypeIndex {
  private readonly types = new Map<string, TypeInfo>();
  private readonly referencesByCode = new Map<string, TypeReference[]>();
  private readonly subtypes = new Map<string, string[]>();
  /** Each type's own and inherited attributes by lower-case qualifier, made when first asked for (the index doesn't change). */
  private readonly attributesByQualifier = new Map<string, Map<string, InheritedAttribute>>();

  /** `files` must be in extension load order. */
  constructor(readonly files: readonly ItemsFile[]) {
    for (const code of PRIMITIVE_TYPES) this.ensure(code, 'atomic').builtIn = true;
    for (const file of files) {
      for (const declaration of [...file.types, ...relationCollectionTypes(file)]) {
        const info = this.ensure(declaration.code, declaration.kind);
        info.declarations.push(declaration);
        if (declaration.creates && !info.creator) {
          info.creator = declaration;
          info.kind = declaration.kind;
        }
        if (declaration.enumValues) info.enumValues.push(...declaration.enumValues);
      }
      for (const reference of file.references) {
        const key = reference.code.toLowerCase();
        const list = this.referencesByCode.get(key) ?? [];
        list.push(reference);
        this.referencesByCode.set(key, list);
      }
    }
    for (const file of files) {
      for (const attribute of file.attributes) this.ensure(attribute.owner, 'item').attributes.push(attribute);
    }
    for (const info of this.types.values()) {
      const declaredExtends = (info.creator ?? info.declarations.find((d) => d.extends))?.extends;
      // Item types extend GenericItem; enums and relations extend the platform's EnumerationValue and Link.
      const defaultExtends =
        info.kind === 'item' && info.code !== 'Item'
          ? 'GenericItem'
          : info.kind === 'enum' && this.types.has('enumerationvalue')
            ? 'EnumerationValue'
            : info.kind === 'relation' && this.types.has('link')
              ? 'Link'
              : undefined;
      info.extends = declaredExtends ?? defaultExtends;
      if (info.extends) {
        const key = info.extends.toLowerCase();
        this.subtypes.set(key, [...(this.subtypes.get(key) ?? []), info.code]);
      }
    }
  }

  get size(): number {
    return this.types.size;
  }

  /** Type codes are case-insensitive, as in the platform. */
  get(code: string): TypeInfo | undefined {
    return this.types.get(code.toLowerCase());
  }

  all(): TypeInfo[] {
    return [...this.types.values()];
  }

  /** Supertypes, nearest first. Stops at unknown types and cycles. */
  superTypes(code: string): TypeInfo[] {
    const chain: TypeInfo[] = [];
    const seen = new Set<string>([code.toLowerCase()]);
    for (let current = this.get(code)?.extends; current && !seen.has(current.toLowerCase()); ) {
      seen.add(current.toLowerCase());
      const info = this.get(current);
      if (!info) break;
      chain.push(info);
      current = info.extends;
    }
    return chain;
  }

  /** Direct subtypes. */
  subTypes(code: string): TypeInfo[] {
    return (this.subtypes.get(code.toLowerCase()) ?? []).flatMap((c) => this.get(c) ?? []);
  }

  /** Own and inherited attributes, nearest type first; an attribute redeclared lower down hides the inherited one. */
  attributesOf(code: string): InheritedAttribute[] {
    const result: InheritedAttribute[] = [];
    const seen = new Set<string>();
    for (const info of [this.get(code), ...this.superTypes(code)]) {
      if (!info) continue;
      for (const attribute of info.attributes) {
        const key = attribute.qualifier.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({ attribute, declaredOn: info.code });
      }
    }
    return result;
  }

  findAttribute(code: string, qualifier: string): InheritedAttribute | undefined {
    const type = code.toLowerCase();
    let byQualifier = this.attributesByQualifier.get(type);
    if (!byQualifier) {
      byQualifier = new Map();
      // attributesOf has each lower-case qualifier once: the first, as find would take it.
      for (const a of this.attributesOf(code)) byQualifier.set(a.attribute.qualifier.toLowerCase(), a);
      this.attributesByQualifier.set(type, byQualifier);
    }
    return byQualifier.get(qualifier.toLowerCase());
  }

  /** The first subtype of `code`, at any depth, that has the attribute, with it. */
  findAttributeInSubtypes(code: string, qualifier: string): { type: TypeInfo; attribute: InheritedAttribute } | undefined {
    const seen = new Set<string>();
    const pending = [...this.subTypes(code)];
    for (let type = pending.shift(); type !== undefined; type = pending.shift()) {
      if (seen.has(type.code.toLowerCase())) continue;
      seen.add(type.code.toLowerCase());
      const attribute = this.findAttribute(type.code, qualifier);
      if (attribute) return { type, attribute };
      pending.push(...this.subTypes(type.code));
    }
    return undefined;
  }

  /** Every place a type is used by code: extends, attribute types, relation ends, collection and map types. */
  referencesTo(code: string): TypeReference[] {
    return this.referencesByCode.get(code.toLowerCase()) ?? [];
  }

  private ensure(code: string, kind: TypeKind): TypeInfo {
    const key = code.toLowerCase();
    let info = this.types.get(key);
    if (!info) {
      info = { code, kind, declarations: [], attributes: [], enumValues: [] };
      this.types.set(key, info);
    }
    return info;
  }
}

/**
 * The collection types the platform generates for relation ends with cardinality "many",
 * named relation code + qualifier + "Coll" (for example ElementsForSlotslotsColl).
 */
function relationCollectionTypes(file: ItemsFile): TypeDeclaration[] {
  return file.types.flatMap((t) => {
    if (!t.relation || !t.creates) return [];
    return [t.relation.source, t.relation.target].flatMap((end) =>
      end.many && end.qualifier
        ? [
            {
              code: `${t.code}${end.qualifier}Coll`,
              kind: 'collection' as const,
              extension: t.extension,
              location: end.location,
              creates: true,
              elementType: end.type,
              collectionType: end.collectionType ?? 'collection',
              generatedBy: t.code,
            },
          ]
        : [],
    );
  });
}

/** The items.xml files of the loaded extensions, in load order. */
export function itemsFilesOf(project: ProjectModel): { file: string; extension: string }[] {
  return project.extensions
    .map((e) => ({ file: itemsXmlPath(e.dir, e.name), extension: e.name }))
    .filter((f) => existsSync(f.file));
}

/** Reads and parses every items.xml of the project. */
export function buildTypeIndex(project: ProjectModel): TypeIndex {
  return new TypeIndex(itemsFilesOf(project).map((f) => parseItemsXml(readText(f.file), f.file, f.extension)));
}
