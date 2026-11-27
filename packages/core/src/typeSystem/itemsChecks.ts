// Checks of the type system that a review of items.xml would make: structure (references,
// creation, deployments, attributes) and best practices. Problems are reported only in the
// files of `context.isOwn` extensions; the others are read to know what's there.
import type { AttributeDeclaration, ItemsFile, TypeDeclaration } from './itemsXml';
import type { Location } from '../text';
import type { TypeIndex, TypeInfo } from './typeIndex';

export type ItemsProblemCode =
  | 'unknown-type'
  | 'missing-dependency'
  | 'not-created'
  | 'created-twice'
  | 'missing-deployment'
  | 'missing-relation-deployment'
  | 'invalid-typecode'
  | 'reserved-typecode'
  | 'duplicate-typecode'
  | 'duplicate-table'
  | 'duplicate-attribute'
  | 'missing-redeclare'
  | 'needless-redeclare'
  | 'duplicate-enum-value'
  | 'mandatory-without-default'
  | 'type-name-case'
  | 'attribute-name-case'
  | 'deprecated-persistence'
  | 'dynamic-without-handler'
  | 'ordered-relation'
  | 'list-relation';

export interface ItemsProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: ItemsProblemCode;
  message: string;
  location: Location;
}

export interface ItemsCheckContext {
  /** Without the platform, most referenced types are unknown: those checks are skipped. */
  platformInstalled: boolean;
  /** Extensions whose files get problems: usually the custom ones. */
  isOwn(extension: string): boolean;
  /** Whether `extension` requires `dependency`, directly or not. Skips the check when absent. */
  requires?(extension: string, dependency: string): boolean;
  /** SAP's own extensions that ship as source to put in bin/custom (Cloud Hot Folder, …). */
  isSap?(extension: string): boolean;
}

/** Typecodes up to this one are SAP's. */
const LAST_RESERVED_TYPECODE = 10000;
const lower = (s: string) => s.toLowerCase();

export function checkItems(types: TypeIndex, context: ItemsCheckContext): ItemsProblem[] {
  const problems: ItemsProblem[] = [];
  const report = (problem: ItemsProblem) => problems.push(problem);
  const own = types.files.filter((f) => context.isOwn(f.extension));

  checkReferences(types, own, context, report);
  checkCreation(types, own, context, report);
  checkDeployments(types, context, report);
  checkAttributes(types, context, report);
  checkEnums(types, context, report);
  for (const file of own) checkPractices(types, file, report);
  return problems;
}

type Report = (problem: ItemsProblem) => void;

function checkReferences(types: TypeIndex, own: ItemsFile[], context: ItemsCheckContext, report: Report): void {
  for (const file of own) {
    for (const reference of file.references) {
      const type = types.get(reference.code);
      if (!type) {
        if (context.platformInstalled) report({ severity: 'error', code: 'unknown-type', message: `Unknown type "${reference.code}"`, location: reference.location });
        continue;
      }
      checkDependency(type, file.extension, reference.location, context, report);
    }
    // Adding to a type of another extension needs that extension too.
    for (const declaration of file.types) {
      if (declaration.creates || declaration.generatedBy) continue;
      const type = types.get(declaration.code);
      if (type) checkDependency(type, file.extension, declaration.location, context, report);
    }
  }
}

function checkDependency(type: TypeInfo, extension: string, location: Location, context: ItemsCheckContext, report: Report): void {
  const creator = type.creator;
  if (!creator || creator.extension === extension || !context.requires || context.requires(extension, creator.extension)) return;
  report({
    severity: 'warning',
    code: 'missing-dependency',
    message: `${type.code} is created in ${creator.extension}, which ${extension} doesn't require (add it to extensioninfo.xml)`,
    location,
  });
}

function checkCreation(types: TypeIndex, own: ItemsFile[], context: ItemsCheckContext, report: Report): void {
  for (const file of own) {
    for (const declaration of file.types) {
      if (declaration.generatedBy) continue;
      const type = types.get(declaration.code);
      if (!type) continue;
      if (!declaration.creates && !type.creator && context.platformInstalled) {
        report({
          severity: 'error',
          code: 'not-created',
          message: `No loaded extension creates ${declaration.code}; autocreate="false" only adds to an existing type`,
          location: declaration.location,
        });
      }
      if (declaration.creates && type.creator && type.creator !== declaration) {
        const where = type.creator.location.file === declaration.location.file ? `earlier in this file (line ${type.creator.location.range.start.line + 1})` : `in ${type.creator.extension}`;
        report({
          severity: 'error',
          code: 'created-twice',
          message: `${type.code} is already created ${where}; use autocreate="false" to add to it`,
          location: declaration.location,
        });
      }
    }
  }
}

function checkDeployments(types: TypeIndex, context: ItemsCheckContext, report: Report): void {
  const byTypecode = new Map<string, TypeDeclaration[]>();
  const byTable = new Map<string, TypeDeclaration[]>();
  for (const file of types.files) {
    for (const declaration of file.types) {
      const deployment = declaration.deployment;
      if (!deployment) continue;
      byTypecode.set(deployment.typecode.trim(), [...(byTypecode.get(deployment.typecode.trim()) ?? []), declaration]);
      byTable.set(lower(deployment.table), [...(byTable.get(lower(deployment.table)) ?? []), declaration]);
      if (!context.isOwn(declaration.extension)) continue;
      const typecode = deployment.typecode.trim();
      if (!/^\d+$/.test(typecode)) {
        report({ severity: 'error', code: 'invalid-typecode', message: `Typecode "${typecode}" isn't a number`, location: deployment.location });
      } else if (Number(typecode) <= LAST_RESERVED_TYPECODE && !context.isSap?.(declaration.extension)) {
        report({ severity: 'warning', code: 'reserved-typecode', message: `Typecodes up to ${LAST_RESERVED_TYPECODE} are reserved for SAP`, location: deployment.location });
      }
    }
  }
  const duplicates = (groups: Map<string, TypeDeclaration[]>, code: 'duplicate-typecode' | 'duplicate-table', what: (d: TypeDeclaration) => string, where: (d: TypeDeclaration) => Location) => {
    for (const declarations of groups.values()) {
      const distinct = [...new Map(declarations.map((d) => [lower(d.code), d])).values()];
      if (distinct.length < 2) continue;
      for (const declaration of distinct) {
        if (!context.isOwn(declaration.extension)) continue;
        const others = distinct.filter((d) => d !== declaration).map((d) => `${d.code} (${d.extension})`);
        report({ severity: 'error', code, message: `${what(declaration)} is also used by ${others.join(', ')}`, location: where(declaration) });
      }
    }
  };
  duplicates(byTypecode, 'duplicate-typecode', (d) => `Typecode ${d.deployment!.typecode}`, (d) => d.deployment!.location);
  duplicates(byTable, 'duplicate-table', (d) => `Table ${d.deployment!.table}`, (d) => d.deployment!.tableLocation);

  // Concrete types without a table of their own or of a supertype below GenericItem end up in genericitems.
  for (const info of types.all()) {
    const creator = info.creator;
    if (!creator || !context.isOwn(creator.extension)) continue;
    if (info.kind === 'item' && !creator.abstract && info.code !== 'GenericItem' && storedInGenericItems(types, info)) {
      report({
        severity: 'warning',
        code: 'missing-deployment',
        message: `${info.code} has no deployment table, and no supertype below GenericItem has one: its items go to the genericitems table`,
        location: creator.location,
      });
    }
    const relation = creator.relation;
    if (info.kind === 'relation' && relation?.source.many && relation.target.many && !info.declarations.some((d) => d.deployment)) {
      report({
        severity: 'warning',
        code: 'missing-relation-deployment',
        message: `Many-to-many relation ${info.code} has no deployment table: its links go to the shared links table`,
        location: creator.location,
      });
    }
  }
}

/** True when the type and its supertypes up to GenericItem have no deployment. Unknown supertypes say nothing. */
function storedInGenericItems(types: TypeIndex, info: TypeInfo): boolean {
  for (const type of [info, ...types.superTypes(info.code)]) {
    if (type.code === 'GenericItem') return true;
    if (!type.creator) return false;
    if (type.declarations.some((d) => d.deployment) || type.creator.deployment) return false;
  }
  return false;
}

function checkAttributes(types: TypeIndex, context: ItemsCheckContext, report: Report): void {
  // Every declaration of each owner.qualifier, in load order.
  const declared = new Map<string, AttributeDeclaration[]>();
  for (const file of types.files) {
    for (const attribute of file.attributes) {
      const key = `${lower(attribute.owner)}.${lower(attribute.qualifier)}`;
      declared.set(key, [...(declared.get(key) ?? []), attribute]);
    }
  }
  for (const list of declared.values()) {
    list.forEach((attribute, i) => {
      if (!context.isOwn(attribute.extension)) return;
      const owner = types.get(attribute.owner);
      const first = list[0]!;
      if (i > 0 && !attribute.redeclare) {
        // Two relations naming the same end attribute builds; a declared attribute twice doesn't.
        report({
          severity: attribute.relation || first.relation ? 'warning' : 'error',
          code: 'duplicate-attribute',
          message: `${owner?.code ?? attribute.owner}.${attribute.qualifier} is already declared in ${first.extension}`,
          location: attribute.location,
        });
        return;
      }
      if (!owner) return;
      const inherited = types.superTypes(owner.code).find((t) => t.attributes.some((a) => lower(a.qualifier) === lower(attribute.qualifier)));
      if (inherited && !attribute.redeclare) {
        report({
          severity: 'error',
          code: 'missing-redeclare',
          message: `${inherited.code} already has ${attribute.qualifier}: add redeclare="true" to change it here`,
          location: attribute.location,
        });
      } else if (attribute.redeclare && !inherited && list.length === 1 && isWhole(types, owner)) {
        report({ severity: 'warning', code: 'needless-redeclare', message: `No supertype of ${owner.code} has ${attribute.qualifier} to redeclare`, location: attribute.location });
      }
    });
  }
}

/** The type and all its supertypes are declared, so a missing attribute is really missing. */
function isWhole(types: TypeIndex, type: TypeInfo): boolean {
  if (!type.creator) return false;
  const chain = types.superTypes(type.code);
  return chain.every((t) => t.creator) && !chain.at(-1)?.extends;
}

function checkEnums(types: TypeIndex, context: ItemsCheckContext, report: Report): void {
  for (const info of types.all()) {
    if (info.kind !== 'enum') continue;
    const seen = new Map<string, string>();
    for (const value of info.enumValues) {
      const first = seen.get(value.code);
      if (first !== undefined && context.isOwn(value.extension)) {
        report({ severity: 'warning', code: 'duplicate-enum-value', message: `${info.code}.${value.code} is already declared in ${first}`, location: value.location });
      }
      if (first === undefined) seen.set(value.code, value.extension);
    }
  }
}

function checkPractices(types: TypeIndex, file: ItemsFile, report: Report): void {
  for (const declaration of file.types) {
    if (!declaration.creates || declaration.generatedBy || declaration.kind === 'atomic' || declaration.code.includes(':')) continue;
    if (/^[a-z]/.test(declaration.code)) {
      report({ severity: 'warning', code: 'type-name-case', message: `Type codes start with a capital letter: ${capitalize(declaration.code)}`, location: declaration.location });
    }
    const relation = declaration.relation;
    if (!relation) continue;
    for (const end of [relation.source, relation.target]) {
      if (!end.many) continue;
      if (end.ordered) {
        report({
          severity: 'info',
          code: 'ordered-relation',
          message: 'ordered="true" keeps a position for every link, rewritten on each change; avoid it unless the order matters',
          location: end.location,
        });
      } else if (end.collectionType === 'list') {
        report({ severity: 'info', code: 'list-relation', message: 'collectiontype="list" keeps the order of the links; use set or collection unless it matters', location: end.location });
      }
    }
  }
  for (const attribute of file.attributes) {
    if (/^[A-Z][a-z]/.test(attribute.qualifier)) {
      report({
        severity: 'warning',
        code: 'attribute-name-case',
        message: `Attribute qualifiers start with a small letter: ${attribute.qualifier.charAt(0).toLowerCase()}${attribute.qualifier.slice(1)}`,
        location: attribute.location,
      });
    }
    if (attribute.relation) continue;
    const persistence = attribute.persistence;
    if (persistence === 'jalo' || persistence === 'cmp') {
      report({ severity: 'warning', code: 'deprecated-persistence', message: `Persistence "${persistence}" is deprecated; use property, or dynamic with an attribute handler`, location: attribute.location });
    }
    // Without a handler, the type's Jalo class computes the value, as in some of SAP's own types.
    // The attributes of a view type are computed by its query.
    if (persistence === 'dynamic' && !attribute.attributeHandler && attribute.metatype !== 'ViewAttributeDescriptor') {
      report({
        severity: 'warning',
        code: 'dynamic-without-handler',
        message: 'A dynamic attribute without an attributeHandler is computed by the Jalo class, which is deprecated; give <persistence> an attributeHandler bean',
        location: attribute.location,
      });
    }
    // Mandatory attributes added to a type that already has items: those items have no value.
    const owner = types.get(attribute.owner);
    const addedLater = owner?.creator && owner.creator.extension !== attribute.extension;
    if (addedLater && attribute.modifiers.optional === 'false' && attribute.defaultValue === undefined && persistence !== 'dynamic' && !attribute.redeclare) {
      report({
        severity: 'warning',
        code: 'mandatory-without-default',
        message: `Mandatory attribute added to ${owner.code} without a default value: existing ${owner.code} items have none and fail to save until it's set`,
        location: attribute.location,
      });
    }
  }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
