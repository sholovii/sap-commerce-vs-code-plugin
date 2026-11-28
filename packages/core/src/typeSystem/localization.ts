// Type localization files: `resources/localization/<extension>-locales_<language>.properties`,
// whose keys give types, attributes and enum values their names and descriptions in the
// platform's languages. What the platform does with them, read in coreserver.jar (2211,
// bytecode: `JaloBasedTypeLocalization`, `TypeLocalization`, `PropertiesBasedLocalizationInfo`,
// the row queries of `util.localization.jdbc`):
//
// - For each language of the database, each loaded extension in load order, the files of its
//   `resources/localization` folder (not of folders below it) whose name is
//   `<extension name>-locales_<isocode>.properties`, ignoring case, are read into one set of
//   keys per language, as UTF-8 (`resource.bundle.encoding`); a later file's key replaces an
//   earlier one's. Then every key is put in lower case, as are the codes it's matched with: the
//   case of a key doesn't matter.
// - `type.<code>.name` and `.description` for every type (item, enum, relation, atomic,
//   collection, map); `type.<code>.<qualifier>.name` and `.description` for every attribute of an
//   item type, inherited ones too; `type.<enum>.<value>.name` for enum values, which get no
//   description. With `types.localization.jdbc.mode.enabled` (true by default) an attribute's
//   key is looked up along the inheritance path, the type itself first: a supertype's key names
//   the attribute in every subtype that has none of its own. A blank value counts as none.
// - Other keys can be in these files too (messages that `Localization.getLocalizedString`
//   reads, keys other code reads): only the four forms above are type localization.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { LineIndex, type Location, type Range } from '../text';
import { parsePropertyEntries } from '../project/properties';
import type { EnumValueDeclaration, AttributeDeclaration } from './itemsXml';
import type { InheritedAttribute, TypeIndex, TypeInfo } from './typeIndex';

/** `<prefix>-locales_<language>.properties`. */
const FILE_NAME = /^(.+)-locales_(.+)\.properties$/i;

/** What a file's name says: the extension it's for and its language. */
export function localizationFileName(name: string): { prefix: string; language: string } | undefined {
  const match = FILE_NAME.exec(name);
  return match ? { prefix: match[1]!, language: match[2]! } : undefined;
}

/** The folder of an extension the platform reads its type localization from. */
export function localizationDir(extensionDir: string): string {
  return path.join(extensionDir, 'resources', 'localization');
}

/** A type localization file of a loaded extension. */
export interface LocalizationFileRef {
  file: string;
  /** The extension whose folder it's in. */
  extension: string;
  /** As in the file name. */
  language: string;
  /** The name starts with the extension's name: the platform reads it (for a language the database has). */
  read: boolean;
}

/** Whether a file is one, for the extension of `extension` (its name and folder). */
export function localizationFileRef(file: string, extension: { name: string; dir: string }): LocalizationFileRef | undefined {
  if (path.dirname(file) !== localizationDir(extension.dir)) return undefined;
  const name = localizationFileName(path.basename(file));
  return name ? { file, extension: extension.name, language: name.language, read: name.prefix.toLowerCase() === extension.name.toLowerCase() } : undefined;
}

/** The localization files of the extensions, in their load order. */
export function localizationFilesOf(extensions: readonly { name: string; dir: string }[]): LocalizationFileRef[] {
  const found: LocalizationFileRef[] = [];
  for (const extension of extensions) {
    const dir = localizationDir(extension.dir);
    let names: string[];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => e.name);
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const ref = localizationFileRef(path.join(dir, name), extension);
      if (ref) found.push(ref);
    }
  }
  return found;
}

export type LocalizationField = 'name' | 'description';

/** A key of the form `type.<middle>.name` or `.description`, with where its parts are in the key as written. */
export interface TypeKeyShape {
  field: LocalizationField;
  /** Between `type.` and the field. */
  middle: string;
  /** Where the middle starts in the key (5, after `type.`). */
  middleStart: number;
}

/** The shape of a type localization key, or undefined for any other key. */
export function typeKeyShape(key: string): TypeKeyShape | undefined {
  const lower = key.toLowerCase();
  if (!lower.startsWith('type.')) return undefined;
  const field = lower.endsWith('.name') ? 'name' : lower.endsWith('.description') ? 'description' : undefined;
  if (!field) return undefined;
  const middle = key.slice(5, key.length - field.length - 1);
  if (!middle || middle.startsWith('.') || middle.endsWith('.')) return undefined;
  return { field, middle, middleStart: 5 };
}

/** What a key names, read against the type system. */
export type KeyTarget =
  | { kind: 'type'; type: TypeInfo }
  | { kind: 'attribute'; type: TypeInfo; qualifier: string; attribute: InheritedAttribute }
  | { kind: 'enumValue'; type: TypeInfo; value: EnumValueDeclaration }
  /** A type no loaded extension declares; `madeFor` when it's the map type the platform makes for a localized relation. */
  | { kind: 'unknownType'; code: string; madeFor?: string }
  /** A member the type and its supertypes don't have; `uncertain` when the platform may have it from elsewhere. */
  | { kind: 'unknownMember'; type: TypeInfo; member: string; uncertain?: string }
  /** Dots that leave it open what the key is (`type.a.b.c.name` with no such type). */
  | { kind: 'unclear' };

/** Where the type and the member are in the key's middle. */
export interface KeyParts {
  type: { start: number; end: number; code: string };
  member?: { start: number; end: number; name: string };
}

/** The type and member of a middle, without the type system: the member is after the last dot. */
export function keyParts(shape: TypeKeyShape, types?: TypeIndex): KeyParts {
  const { middle, middleStart } = shape;
  const dot = middle.lastIndexOf('.');
  // A type whose code has dots (an atomic type: java.lang.String) is the whole middle.
  if (dot < 0 || types?.get(middle)) return { type: { start: middleStart, end: middleStart + middle.length, code: middle } };
  return {
    type: { start: middleStart, end: middleStart + dot, code: middle.slice(0, dot) },
    member: { start: middleStart + dot + 1, end: middleStart + middle.length, name: middle.slice(dot + 1) },
  };
}

/** What the type index doesn't list of relations, by type: their ends, navigable or not, and the map types of localized ones. */
interface RelationFacts {
  /** Type code (lower case) → an end's qualifier (lower case) that names an attribute of it → the relation. */
  ends: Map<string, Map<string, string>>;
  /** `<relation><qualifier>LocMap` (lower case) → the relation. */
  localizedMaps: Map<string, string>;
}

const relationFacts = new WeakMap<TypeIndex, RelationFacts>();

function relationFactsOf(types: TypeIndex): RelationFacts {
  let facts = relationFacts.get(types);
  if (facts) return facts;
  facts = { ends: new Map(), localizedMaps: new Map() };
  for (const type of types.all()) {
    for (const declaration of type.declarations) {
      const relation = declaration.relation;
      if (!relation) continue;
      // An end's qualifier names an attribute of the type at the other end.
      for (const [end, other] of [
        [relation.source, relation.target],
        [relation.target, relation.source],
      ] as const) {
        if (!end.qualifier) continue;
        const owner = other.type.toLowerCase();
        const byQualifier = facts.ends.get(owner) ?? new Map<string, string>();
        byQualifier.set(end.qualifier.toLowerCase(), declaration.code);
        facts.ends.set(owner, byQualifier);
        // ybootstrap's YTypeSystem.createRelationEndAttribute: a map type for a navigable end of a localized relation.
        if (relation.localized && end.navigable) facts.localizedMaps.set(`${declaration.code}${end.qualifier}LocMap`.toLowerCase(), declaration.code);
      }
    }
  }
  relationFacts.set(types, facts);
  return facts;
}

/** The relation whose end on one of `chain` (a type and its supertypes) is named `qualifier`, navigable or not. */
function relationEndOf(types: TypeIndex, chain: readonly TypeInfo[], qualifier: string): string | undefined {
  const { ends } = relationFactsOf(types);
  const wanted = qualifier.toLowerCase();
  for (const type of chain) {
    const relation = ends.get(type.code.toLowerCase())?.get(wanted);
    if (relation) return relation;
  }
  return undefined;
}

/** A type's attributes, inherited ones too, by qualifier in lower case: kept per type index, as a file asks for the same types again and again. */
const attributeMaps = new WeakMap<TypeIndex, Map<string, Map<string, InheritedAttribute>>>();

function attributeOf(types: TypeIndex, code: string, qualifier: string): InheritedAttribute | undefined {
  let byType = attributeMaps.get(types);
  if (!byType) attributeMaps.set(types, (byType = new Map()));
  const key = code.toLowerCase();
  let attributes = byType.get(key);
  if (!attributes) {
    attributes = new Map();
    for (const a of types.attributesOf(code)) attributes.set(a.attribute.qualifier.toLowerCase(), a);
    byType.set(key, attributes);
  }
  return attributes.get(qualifier.toLowerCase());
}

/** The attribute in the first subtype of `code`, at any depth, that has it. */
function attributeInSubtypes(types: TypeIndex, code: string, qualifier: string): InheritedAttribute | undefined {
  const seen = new Set<string>();
  const pending = [...types.subTypes(code)];
  for (let type = pending.shift(); type !== undefined; type = pending.shift()) {
    if (seen.has(type.code.toLowerCase())) continue;
    seen.add(type.code.toLowerCase());
    // Its own attributes only: the inherited ones were looked for already.
    const own = type.attributes.find((a) => a.qualifier.toLowerCase() === qualifier.toLowerCase());
    if (own) return { attribute: own, declaredOn: type.code };
    pending.push(...types.subTypes(type.code));
  }
  return undefined;
}

/** Variant types get attributes at runtime (variant attribute descriptors), which no items.xml shows. */
function hasRuntimeAttributes(types: TypeIndex, type: TypeInfo): string | undefined {
  const chain = [type, ...types.superTypes(type.code)];
  if (chain.some((t) => t.code.toLowerCase() === 'variantproduct')) return 'a variant type, whose variant attributes are made at runtime';
  return undefined;
}

/**
 * The map type the platform makes for a navigable end of a localized relation,
 * `<relation><qualifier>LocMap`, which the type index doesn't have: the relation it's made for.
 */
function localizedRelationMap(types: TypeIndex, code: string): string | undefined {
  return relationFactsOf(types).localizedMaps.get(code.toLowerCase());
}

export function resolveTypeKey(shape: TypeKeyShape, types: TypeIndex): KeyTarget {
  const whole = types.get(shape.middle);
  if (whole) return { kind: 'type', type: whole };
  const parts = keyParts(shape, types);
  if (!parts.member) {
    const relation = localizedRelationMap(types, parts.type.code);
    return relation ? { kind: 'unknownType', code: parts.type.code, madeFor: relation } : { kind: 'unknownType', code: parts.type.code };
  }
  const type = types.get(parts.type.code);
  if (!type) return parts.type.code.includes('.') ? { kind: 'unclear' } : { kind: 'unknownType', code: parts.type.code };
  const member = parts.member.name;
  if (type.kind === 'enum') {
    const value = type.enumValues.find((v) => v.code.toLowerCase() === member.toLowerCase());
    if (value) return { kind: 'enumValue', type, value };
  }
  const attribute = attributeOf(types, type.code, member);
  if (attribute) return { kind: 'attribute', type, qualifier: attribute.attribute.qualifier, attribute };
  // The platform looks an attribute's key up from its type through the supertypes: a key on this
  // type names the attribute of a subtype too.
  const inSubtype = attributeInSubtypes(types, type.code, member);
  if (inSubtype) return { kind: 'attribute', type, qualifier: inSubtype.attribute.qualifier, attribute: inSubtype };
  const end = relationEndOf(types, [type, ...types.superTypes(type.code)], member);
  if (end) return { kind: 'unknownMember', type, member, uncertain: `a relation end that isn't navigable (${end})` };
  const dynamicEnum = type.kind === 'enum' && type.declarations.some((d) => d.dynamic) ? 'a dynamic enum, whose values can be added at runtime' : undefined;
  const uncertain = dynamicEnum ?? (type.kind === 'item' ? hasRuntimeAttributes(types, type) : undefined);
  return { kind: 'unknownMember', type, member, ...(uncertain ? { uncertain } : {}) };
}

/**
 * One `key=value` line of a localization file. Kept small (a project has hundreds of thousands):
 * the file's facts come from its reference, the range and shape are worked out when asked for.
 */
export class LocalizationEntry {
  constructor(
    readonly key: string,
    readonly value: string,
    private readonly ref: LocalizationFileRef,
    /** Where the key starts, and its length as written. */
    private readonly line: number,
    private readonly character: number,
    private readonly length: number,
    /** For a key of the four forms written without escapes: its field. */
    private readonly field: LocalizationField | undefined,
  ) {}

  get file(): string {
    return this.ref.file;
  }

  get extension(): string {
    return this.ref.extension;
  }

  get language(): string {
    return this.ref.language;
  }

  /** The file is read by the platform. */
  get read(): boolean {
    return this.ref.read;
  }

  get keyRange(): Range {
    return { start: { line: this.line, character: this.character }, end: { line: this.line, character: this.character + this.length } };
  }

  /** For a key of the four forms. */
  get shape(): TypeKeyShape | undefined {
    return this.field && { field: this.field, middle: this.key.slice(5, this.key.length - this.field.length - 1), middleStart: 5 };
  }

  /** The shape's field, without making the shape. */
  get typeField(): LocalizationField | undefined {
    return this.field;
  }
}

export interface LocalizationFile extends LocalizationFileRef {
  entries: LocalizationEntry[];
}

/** The entries of a localization file's text. A key with escapes has no shape (its offsets wouldn't hold). */
export function parseLocalizationFile(ref: LocalizationFileRef, text: string): LocalizationFile {
  const lines = new LineIndex(text);
  const shared: LocalizationFileRef = { file: ref.file, extension: ref.extension, language: ref.language, read: ref.read };
  const entries = parsePropertyEntries(text).map((e) => {
    const raw = text.slice(e.keyStart, e.keyEnd);
    const start = lines.positionAt(e.keyStart);
    const field = raw === e.key ? typeKeyShape(e.key)?.field : undefined;
    return new LocalizationEntry(e.key, e.value, shared, start.line, start.character, e.keyEnd - e.keyStart, field);
  });
  return { ...shared, entries };
}

/** The value the platform takes in one language, and the key it comes from. */
export interface LocalizedValue {
  language: string;
  value: string;
  entry: LocalizationEntry;
}

/** Every type localization key of the loaded extensions, by what it names. */
export class LocalizationIndex {
  /** Keys of the four forms, by their middle in lower case. */
  private readonly byMiddle = new Map<string, LocalizationEntry[]>();

  /** `files` in load order. */
  constructor(readonly files: readonly LocalizationFile[]) {
    for (const file of files) {
      for (const entry of file.entries) {
        const field = entry.typeField;
        if (!field) continue;
        const key = entry.key.slice(5, entry.key.length - field.length - 1).toLowerCase();
        const list = this.byMiddle.get(key);
        if (list) list.push(entry);
        else this.byMiddle.set(key, [entry]);
      }
    }
  }

  get keyCount(): number {
    return this.files.reduce((n, f) => n + f.entries.length, 0);
  }

  /** The keys of a type (`type.<code>.…`) or of one of its members, in every file, in load order. */
  keysOf(code: string, member?: string): readonly LocalizationEntry[] {
    return this.byMiddle.get((member === undefined ? code : `${code}.${member}`).toLowerCase()) ?? [];
  }

  /**
   * The value of `field` in each language, as the platform takes it: of the middles in order (an
   * attribute's type, then its supertypes), the first whose winning key (the last one read) has a
   * value. Only files the platform reads count.
   */
  values(middles: readonly string[], field: LocalizationField): LocalizedValue[] {
    const byLanguage = new Map<string, LocalizedValue>();
    const decided = new Set<string>();
    for (const middle of middles) {
      const winners = new Map<string, LocalizationEntry>();
      for (const entry of this.byMiddle.get(middle.toLowerCase()) ?? []) {
        if (entry.read && entry.typeField === field) winners.set(entry.language.toLowerCase(), entry);
      }
      for (const [language, entry] of winners) {
        if (decided.has(language)) continue;
        if (!entry.value.trim()) continue;
        decided.add(language);
        byLanguage.set(language, { language: entry.language, value: entry.value, entry });
      }
    }
    return [...byLanguage.values()].sort((a, b) => a.language.localeCompare(b.language));
  }

  /** A type's names (its own keys only: a type's name isn't inherited). */
  typeNames(code: string, field: LocalizationField = 'name'): LocalizedValue[] {
    return this.values([code], field);
  }

  /** An attribute's names on a type: its own keys, then its supertypes'. */
  attributeNames(types: TypeIndex, code: string, qualifier: string, field: LocalizationField = 'name'): LocalizedValue[] {
    const chain = [code, ...types.superTypes(code).map((t) => t.code)];
    return this.values(
      chain.map((c) => `${c}.${qualifier}`),
      field,
    );
  }

  /** An enum value's names. */
  enumValueNames(code: string, value: string): LocalizedValue[] {
    return this.values([`${code}.${value}`], 'name');
  }

  /** The keys that name a type, an attribute of it or of a subtype, or an enum value, for Find References. */
  referencesTo(types: TypeIndex, target: { kind: 'type'; code: string } | { kind: 'attribute'; owner: string; qualifier: string } | { kind: 'enumValue'; enumCode: string; value: string }): LocalizationEntry[] {
    if (target.kind === 'type') return [...this.keysOf(target.code)];
    if (target.kind === 'enumValue') return [...this.keysOf(target.enumCode, target.value)];
    // The attribute on its type, on every subtype (where a key of their own names it) and on the
    // supertypes (whose keys the platform falls back to).
    const result: LocalizationEntry[] = [];
    const seen = new Set<string>();
    for (const supertype of [...types.superTypes(target.owner)].reverse()) {
      seen.add(supertype.code.toLowerCase());
      result.push(...this.keysOf(supertype.code, target.qualifier));
    }
    const pending = [target.owner];
    for (let code = pending.shift(); code !== undefined; code = pending.shift()) {
      if (seen.has(code.toLowerCase())) continue;
      seen.add(code.toLowerCase());
      result.push(...this.keysOf(code, target.qualifier));
      pending.push(...types.subTypes(code).map((t) => t.code));
    }
    return result;
  }
}

export type LocalizationProblemCode = 'unknown-type' | 'unknown-attribute' | 'enum-value-description' | 'duplicate-key' | 'file-not-read' | 'missing-name';

export interface LocalizationProblem {
  code: LocalizationProblemCode;
  severity: 'warning' | 'info';
  message: string;
  location: Location;
  /** An unknown member: the type it was looked up in, for the quick fix. */
  owner?: string;
}

export interface LocalizationCheckOptions {
  /** Whether the platform's items.xml files are on disk (else every SAP type would be unknown). */
  platformInstalled: boolean;
}

/** The range of part of a key in its file (the key is on one line). */
function partRange(entry: LocalizationEntry, start: number, end: number): Range {
  const line = entry.keyRange.start.line;
  const character = entry.keyRange.start.character;
  return { start: { line, character: character + start }, end: { line, character: character + end } };
}

/** The problems of one localization file: a key twice, keys that name nothing, a file the platform doesn't read. */
export function checkLocalizationFile(file: LocalizationFile, types: TypeIndex, options: LocalizationCheckOptions): LocalizationProblem[] {
  const problems: LocalizationProblem[] = [];
  const at = (entry: LocalizationEntry, range = entry.keyRange): Location => ({ file: file.file, range });
  if (!file.read) {
    const first = file.entries.find((e) => e.typeField);
    if (first) {
      problems.push({
        code: 'file-not-read',
        severity: 'warning',
        message: `The platform doesn't read this file: it reads only files named ${file.extension}-locales_<language>.properties in this folder (any case).`,
        location: at(first),
      });
    }
    return problems;
  }
  // The later one wins; keys are compared in lower case, as the platform reads them.
  const last = new Map<string, LocalizationEntry>();
  for (const entry of file.entries) last.set(entry.key.toLowerCase(), entry);
  for (const entry of file.entries) {
    const later = last.get(entry.key.toLowerCase())!;
    if (later === entry) continue;
    const sameCase = later.key === entry.key ? '' : ` (as ${later.key}: the platform reads keys in lower case)`;
    problems.push({ code: 'duplicate-key', severity: 'warning', message: `${entry.key} is defined again on line ${later.keyRange.start.line + 1} of this file${sameCase}, which wins.`, location: at(entry) });
  }
  if (!options.platformInstalled) return problems;
  for (const entry of file.entries) {
    const shape = entry.shape;
    if (!shape) continue;
    const target = resolveTypeKey(shape, types);
    const parts = keyParts(shape, types);
    if (target.kind === 'unknownType' && !target.madeFor) {
      problems.push({
        code: 'unknown-type',
        severity: 'warning',
        message: `No loaded extension declares the type ${target.code}: the key names nothing.`,
        location: at(entry, partRange(entry, parts.type.start, parts.type.end)),
      });
    } else if (target.kind === 'unknownMember' && !target.uncertain && parts.member) {
      const what = target.type.kind === 'enum' ? `The enum ${target.type.code} has no value or attribute ${target.member}` : `${target.type.code} and its supertypes have no attribute ${target.member}`;
      problems.push({
        code: 'unknown-attribute',
        severity: 'warning',
        message: `${what}: the key names nothing.`,
        location: at(entry, partRange(entry, parts.member.start, parts.member.end)),
        owner: target.type.code,
      });
    } else if (target.kind === 'enumValue' && shape.field === 'description') {
      problems.push({
        code: 'enum-value-description',
        severity: 'info',
        message: `${target.type.code}.${target.value.code} is an enum value: the platform reads only a name for enum values, never a description.`,
        location: at(entry),
      });
    }
  }
  return problems;
}

/** What `checkMissingNames` looks at. */
export interface MissingNameOptions {
  /** The extensions whose items.xml are checked. */
  isOwn(extension: string): boolean;
}

/**
 * Types an own extension creates (item types and enums; relations, which projects hardly ever
 * name, are left out) and attributes it declares (relation ends too, not redeclared ones) that no
 * file the platform reads names in any language. Reported on the declaration in items.xml.
 */
export function checkMissingNames(index: LocalizationIndex, types: TypeIndex, options: MissingNameOptions): LocalizationProblem[] {
  const problems: LocalizationProblem[] = [];
  for (const file of types.files) {
    if (!options.isOwn(file.extension)) continue;
    for (const declaration of file.types) {
      if (!declaration.creates || (declaration.kind !== 'item' && declaration.kind !== 'enum')) continue;
      if (index.typeNames(declaration.code).length) continue;
      problems.push({
        code: 'missing-name',
        severity: 'info',
        message: `${declaration.code} has no name in any language: no ${declaration.extension}-locales_<language>.properties file sets type.${declaration.code}.name.`,
        location: declaration.location,
      });
    }
    for (const attribute of file.attributes) {
      if (attribute.redeclare || hasName(index, types, attribute)) continue;
      problems.push({
        code: 'missing-name',
        severity: 'info',
        message: `${attribute.owner}.${attribute.qualifier} has no name in any language: no localization file sets type.${attribute.owner}.${attribute.qualifier}.name (or a supertype's).`,
        location: attribute.location,
      });
    }
  }
  return problems;
}

function hasName(index: LocalizationIndex, types: TypeIndex, attribute: AttributeDeclaration): boolean {
  return index.attributeNames(types, attribute.owner, attribute.qualifier).length > 0;
}
