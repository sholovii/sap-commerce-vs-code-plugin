// OCC's field-level mappings: beans of FieldSetLevelMapping, whose `levelMapping` names, per level,
// the fields of the DTO `dtoClass` that a response has. Read the way webservicescommons does it
// (its class files, 2211: DefaultFieldSetLevelHelper, DefaultFieldSetBuilder):
// - the level helper of each OCC web context takes every FieldSetLevelMapping bean of its context
//   and the contexts above it (beansOfTypeIncludingAncestors); mappings of one `dtoClass` are
//   joined per level, the later value appended to the earlier with a comma, so they add up and
//   none replaces another. A level belongs to its class only: a subclass or superclass of the
//   DTO has its own levels;
// - a level's value is a list of elements split at commas; an element is a name up to `(` or `,`
//   with the whitespace around it trimmed (any character up to a space counts as whitespace, line
//   breaks too), and after it `(…)` the fields of that field's type. A name is a level when it's
//   BASIC, DEFAULT or FULL, or a key of a mapping of the class at that depth (any key is a level);
//   a level a mapping doesn't define is made from the class's own fields (BASIC, DEFAULT) or all
//   of them up the superclasses (FULL). Anything else is a field;
// - a field is looked up with Class.getDeclaredField in the class and then in its superclasses: by
//   the field's name, not by a getter. Where the builder has a subclass registry (some of SAP's
//   web contexts), the subclasses that SubclassMapping beans register are searched too. A field
//   that isn't found throws ConversionException("Incorrect field:'<name>'");
// - a field's type is followed for its `(…)`: the element type of a Collection, the component type
//   of an array; a Map's `(…)` has the key's fields and the value's in parentheses of their own,
//   which aren't followed here. Simple types (primitives, String, numbers, dates, enums) take no
//   fields; a type variable is resolved by the request's DTO, which files don't show.
// Nothing reads the values when the server starts: they're expanded for each request whose
// `fields` reach the level (DataMapper.map → FieldSetBuilder.createFieldSet), and an unknown
// field fails that request; webservicescommons maps ConversionException to 400 with its message.
import type { BeanIndex } from '../typeSystem/beansXml';
import { LineIndex, type Location, type Position } from '../text';
import type { SpringIndex } from './springIndex';
import type { SpringBean, SpringEntry, SpringProperty, SpringValue } from './springXml';

export const FIELD_SET_LEVEL_MAPPING_CLASS = 'de.hybris.platform.webservicescommons.mapping.config.FieldSetLevelMapping';
export const SUBCLASS_MAPPING_CLASS = 'de.hybris.platform.webservicescommons.mapping.config.SubclassMapping';

/** The levels every class has, whether a mapping defines them or not. */
export const STANDARD_LEVELS: readonly string[] = ['BASIC', 'DEFAULT', 'FULL'];

/** An element of a field list, with offsets in the value. */
export interface FieldNode {
  /** Trimmed; empty for an element with no name (`a,,b`). */
  name: string;
  start: number;
  end: number;
  /** The `(` after the name, when there is one. */
  open?: number;
  /** Its `)`; undefined when it isn't closed. */
  close?: number;
  children?: FieldNode[];
}

const isSpace = (c: string | undefined) => c !== undefined && c <= ' ';

/** The matching `)` of the `(` at `open`, before `to`; -1 when there is none. */
function closing(text: string, open: number, to: number): number {
  let depth = 0;
  for (let i = open; i < to; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/**
 * The elements of a field list, as the platform splits them, with the fields in parentheses as
 * children. It doesn't fail: an unclosed `(` takes the rest of the text, a stray `)` is skipped.
 */
export function parseFieldList(text: string, from = 0, to = text.length): FieldNode[] {
  const nodes: FieldNode[] = [];
  let i = from;
  while (i < to) {
    let j = i;
    while (j < to && text[j] !== '(' && text[j] !== ',' && text[j] !== ')') j++;
    let start = i;
    let end = j;
    while (start < end && isSpace(text[start])) start++;
    while (end > start && isSpace(text[end - 1])) end--;
    const node: FieldNode = { name: text.slice(start, end), start, end };
    let k = j;
    if (text[k] === '(') {
      const close = closing(text, k, to);
      node.open = k;
      if (close >= 0) node.close = close;
      node.children = parseFieldList(text, k + 1, close >= 0 ? close : to);
      k = close >= 0 ? close + 1 : to;
    }
    if (node.name || node.children) nodes.push(node);
    while (k < to && isSpace(text[k])) k++;
    if (text[k] === ',' || text[k] === ')') k++;
    i = Math.max(k, i + 1);
  }
  return nodes;
}

/** How a field's type is followed for the fields in its parentheses. */
export type FieldTypeShape = { kind: 'class'; className: string } | { kind: 'map' } | { kind: 'simple' };

const MAP_TYPES = new Set(['Map', 'HashMap', 'LinkedHashMap', 'TreeMap', 'SortedMap', 'NavigableMap', 'ConcurrentHashMap', 'ConcurrentMap', 'EnumMap', 'Hashtable', 'Properties']);
const COLLECTION_TYPES = new Set(['Collection', 'List', 'ArrayList', 'LinkedList', 'Set', 'HashSet', 'LinkedHashSet', 'TreeSet', 'SortedSet', 'NavigableSet', 'Queue', 'Deque', 'ArrayDeque', 'Vector', 'EnumSet', 'CopyOnWriteArrayList']);
/** The builder's simple classes (its simpleClassSet, Number and its subclasses), and the primitives. */
const SIMPLE_TYPES = new Set([
  'byte', 'short', 'int', 'long', 'boolean', 'char', 'float', 'double',
  'Byte', 'Short', 'Integer', 'Long', 'Boolean', 'Character', 'Float', 'Double', 'String', 'Object', 'Number',
  'java.util.Date', 'java.sql.Time', 'java.math.BigDecimal', 'java.math.BigInteger',
  'java.util.concurrent.atomic.AtomicInteger', 'java.util.concurrent.atomic.AtomicLong',
]);

/** A type's arguments, split at the commas of its own level: `Map<String, List<a.B>>` → `String`, `List<a.B>`. */
function typeArguments(type: string): { raw: string; args: string[] } {
  const open = type.indexOf('<');
  if (open < 0) return { raw: type, args: [] };
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < type.length; i++) {
    const c = type[i];
    if (c === '<') depth++;
    else if (c === '>' && depth-- === 0) {
      args.push(type.slice(start, i).trim());
      break;
    } else if (c === ',' && depth === 0) {
      args.push(type.slice(start, i).trim());
      start = i + 1;
    }
  }
  return { raw: type.slice(0, open).trim(), args };
}

/** What a field's parentheses are read against: a class, a map (not followed), or a simple type (no fields). */
export function fieldTypeShape(type: string): FieldTypeShape {
  let plain = type.replace(/\s+/g, ' ').trim();
  while (plain.endsWith('[]')) plain = plain.slice(0, -2).trim();
  // A wildcard: its bound, as the builder takes the upper (or lower) bound.
  plain = plain.replace(/^\?\s*(extends|super)\s+/, '');
  if (plain === '?' || plain === '') return { kind: 'simple' };
  const { raw, args } = typeArguments(plain);
  const simple = raw.startsWith('java.util.') ? raw.slice('java.util.'.length) : raw.startsWith('java.util.concurrent.') ? raw.slice('java.util.concurrent.'.length) : raw;
  if (MAP_TYPES.has(simple)) return { kind: 'map' };
  if (COLLECTION_TYPES.has(simple)) return args[0] ? fieldTypeShape(args[0]) : { kind: 'simple' };
  const lang = raw.startsWith('java.lang.') ? raw.slice('java.lang.'.length) : raw;
  if (SIMPLE_TYPES.has(lang) || SIMPLE_TYPES.has(raw)) return { kind: 'simple' };
  return { kind: 'class', className: raw };
}

/** A field of a DTO: a property of beans.xml, or a field of a class file. */
export interface DtoField {
  name: string;
  /** As written: `java.util.List<a.B>`. */
  type: string;
  /** The class that declares it: the DTO or one of its superclasses (or a subclass the registry has). */
  declaredOn: string;
  /** For a property of beans.xml: its name in the bean that declares it (the first of them), and that bean's extension. */
  location?: Location;
  extension?: string;
  /** Read from a class file, not from beans.xml. */
  compiled?: boolean;
}

export interface DtoFields {
  /** Nearest class first. */
  fields: Map<string, DtoField>;
  /** Whether every class up to Object could be read: when not, a name not found may still be a field. */
  complete: boolean;
}

/** A class file's own fields and superclass; undefined when there's no class file to read. */
export type ClassFieldReader = (className: string) => { superclass?: string; fields: readonly { name: string; type: string }[] } | undefined;

const withoutArguments = (className: string) => className.replace(/<.*$/, '').trim();

/**
 * The fields of a DTO and its superclasses: from beans.xml (a bean's properties, its `extends`),
 * else from the class file; undefined when the class is neither (or is an enum).
 */
export function dtoFields(beans: BeanIndex, readClass: ClassFieldReader, className: string): DtoFields | undefined {
  const fields = new Map<string, DtoField>();
  const seen = new Set<string>();
  let current: string | undefined = withoutArguments(className);
  let first = true;
  while (current && current !== 'java.lang.Object' && !seen.has(current)) {
    seen.add(current);
    const bean = beans.get(current);
    if (bean) {
      if (bean.kind === 'enum') return first ? undefined : { fields, complete: false };
      for (const p of bean.properties) {
        if (!fields.has(p.name)) fields.set(p.name, { name: p.name, type: p.type, declaredOn: current, location: p.location, extension: p.extension });
      }
      current = bean.extends ? withoutArguments(bean.extends) : undefined;
    } else {
      const read = readClass(current);
      if (!read) return first ? undefined : { fields, complete: false };
      for (const f of read.fields) if (!fields.has(f.name)) fields.set(f.name, { name: f.name, type: f.type, declaredOn: current, compiled: true });
      current = read.superclass;
    }
    first = false;
  }
  return { fields, complete: true };
}

export type FieldResolution =
  /** A field of the class at its depth. */
  | 'field'
  /** A level of that class. */
  | 'level'
  /** Neither, and every class up to Object was read: OCC fails the request. */
  | 'unknown'
  /** Can't be told: the class at this depth isn't known (a map, a type variable, a class nowhere). */
  | 'not-checked';

/** An element of a level's value, worked out against the class at its depth. */
export interface ResolvedField {
  name: string;
  location: Location;
  /** The class it's looked up in. */
  owner?: string;
  resolution: FieldResolution;
  field?: DtoField;
  /** The class the fields in its parentheses are looked up in, when it's known. */
  childOwner?: string;
  children?: ResolvedField[];
}

/** A level of a mapping as written: its key, its value and the value's elements. */
export interface MappingLevel {
  level: string;
  levelLocation: Location;
  /** The value as written. */
  value: string;
  location: Location;
  /** Undefined when offsets in the value aren't offsets in the file (entities, CDATA): not resolved. */
  fields?: ResolvedField[];
}

export interface FieldMapping {
  bean: SpringBean;
  /** The contexts whose level helpers get it. */
  contexts: string[];
  dtoClass?: string;
  dtoClassLocation?: Location;
  /** Its own entries (a parent's aren't written here). */
  levels: MappingLevel[];
}

/** Turns offsets in a value into positions in its file. */
export class ValueText {
  private readonly lines: LineIndex;

  constructor(
    readonly text: string,
    readonly start: Position,
  ) {
    this.lines = new LineIndex(text);
  }

  positionAt(offset: number): Position {
    const p = this.lines.positionAt(offset);
    return p.line === 0 ? { line: this.start.line, character: this.start.character + p.character } : { line: this.start.line + p.line, character: p.character };
  }

  offsetAt(position: Position): number {
    const line = position.line - this.start.line;
    if (line < 0) return 0;
    return this.lines.offsetAt({ line, character: line === 0 ? position.character - this.start.character : position.character });
  }
}

export class FieldMappingIndex {
  /** Every mapping bean the contexts make, in context order. */
  readonly mappings: readonly FieldMapping[];
  /** The levels mappings define for each class, in any context. */
  private readonly levelsByClass = new Map<string, Set<string>>();
  /** Each class's mapping levels as defined, for the hover and Go to Definition of a level. */
  private readonly definitions = new Map<string, { mapping: FieldMapping; level: string; location: Location }[]>();
  private readonly subclasses = new Map<string, Set<string>>();
  private readonly fieldsCache = new Map<string, DtoFields | undefined>();
  private readonly references = new Map<string, Location[]>();

  constructor(
    readonly spring: SpringIndex,
    readonly beans: BeanIndex,
    private readonly readClass: ClassFieldReader,
  ) {
    const byBean = new Map<SpringBean, FieldMapping>();
    const found: { bean: SpringBean; contextId: string }[] = [];
    for (const context of spring.contexts) {
      for (const bean of spring.liveBeans(context.id)) {
        const className = spring.classOf(bean, context.id);
        if (className === FIELD_SET_LEVEL_MAPPING_CLASS) {
          const known = byBean.get(bean);
          if (known) known.contexts.push(context.id);
          else {
            const mapping: FieldMapping = { bean, contexts: [context.id], levels: [] };
            byBean.set(bean, mapping);
            found.push({ bean, contextId: context.id });
          }
        } else if (className === SUBCLASS_MAPPING_CLASS) this.readSubclasses(bean, context.id);
      }
    }
    // The levels first: an element is a level of its class when any mapping of the class defines it.
    for (const { bean, contextId } of found) {
      const mapping = byBean.get(bean)!;
      const dto = this.inherited(bean, contextId, 'dtoClass');
      const value = dto?.values?.[0];
      if (value?.kind === 'value' && value.value.trim()) {
        mapping.dtoClass = withoutArguments(value.value);
        mapping.dtoClassLocation = value.location;
      }
      if (!mapping.dtoClass) continue;
      for (const entry of this.effectiveEntries(bean, contextId)) {
        this.levelsByClass.set(mapping.dtoClass, (this.levelsByClass.get(mapping.dtoClass) ?? new Set()).add(entry.key));
      }
    }
    for (const { bean } of found) {
      const mapping = byBean.get(bean)!;
      mapping.levels =this.ownLevels(bean, mapping.dtoClass);
      if (!mapping.dtoClass) continue;
      for (const level of mapping.levels) {
        const list = this.definitions.get(mapping.dtoClass) ?? [];
        list.push({ mapping, level: level.level, location: level.levelLocation });
        this.definitions.set(mapping.dtoClass, list);
        this.collectReferences(level.fields ?? []);
      }
    }
    this.mappings = found.map((f) => byBean.get(f.bean)!);
  }

  /** The fields of a DTO and its superclasses (kept). */
  fieldsOf(className: string): DtoFields | undefined {
    if (this.fieldsCache.has(className)) return this.fieldsCache.get(className);
    const fields = dtoFields(this.beans, this.readClass, className);
    this.fieldsCache.set(className, fields);
    return fields;
  }

  /** The levels of a class: BASIC, DEFAULT and FULL, and those its mappings define. */
  levelsOf(className: string | undefined): string[] {
    return [...new Set([...STANDARD_LEVELS, ...(className ? (this.levelsByClass.get(className) ?? []) : [])])];
  }

  isLevel(name: string, className: string | undefined): boolean {
    return STANDARD_LEVELS.includes(name) || (className !== undefined && (this.levelsByClass.get(className)?.has(name) ?? false));
  }

  /** Where mappings define a level of a class (their entries' keys), in any context. */
  levelDefinitions(className: string, level: string): { mapping: FieldMapping; location: Location }[] {
    return (this.definitions.get(className) ?? []).filter((d) => d.level === level);
  }

  /** The mapping entries that name a field declared on a class. */
  referencesTo(declaredOn: string, name: string): readonly Location[] {
    return this.references.get(`${declaredOn}#${name}`) ?? [];
  }

  /** The mapping a bean is, as written (also a bean of a file as edited); undefined when it isn't one. */
  mappingOf(bean: SpringBean, contextId: string): FieldMapping | undefined {
    if (this.spring.classOf(bean, contextId) !== FIELD_SET_LEVEL_MAPPING_CLASS) return undefined;
    const mapping: FieldMapping = { bean, contexts: [contextId], levels: [] };
    const value = this.inherited(bean, contextId, 'dtoClass')?.values?.[0];
    if (value?.kind === 'value' && value.value.trim()) {
      mapping.dtoClass = withoutArguments(value.value);
      mapping.dtoClassLocation = value.location;
    }
    mapping.levels = this.ownLevels(bean, mapping.dtoClass);
    return mapping;
  }

  /** The elements of a field list against a class, as the builder reads them. */
  resolve(value: string, start: Position, file: string, owner: string | undefined): ResolvedField[] {
    const text = new ValueText(value, start);
    const locate = (n: FieldNode): Location => ({ file, range: { start: text.positionAt(n.start), end: text.positionAt(n.end) } });
    const walk = (nodes: FieldNode[], className: string | undefined, followed: boolean): ResolvedField[] =>
      nodes.map((n) => {
        const resolved: ResolvedField = { name: n.name, location: locate(n), resolution: 'not-checked' };
        if (followed && className) resolved.owner = className;
        let childOwner: string | undefined;
        let childrenFollowed = false;
        if (!followed || !n.name) {
          // Not known at this depth.
        } else if (this.isLevel(n.name, className)) {
          resolved.resolution = 'level';
        } else if (className) {
          const found = this.findField(className, n.name);
          if (found === 'unknown') resolved.resolution = 'unknown';
          else if (found) {
            resolved.resolution = 'field';
            resolved.field = found;
            const shape = fieldTypeShape(found.type);
            if (shape.kind === 'class') {
              childOwner = shape.className;
              childrenFollowed = true;
            }
          }
        }
        if (childOwner) resolved.childOwner = childOwner;
        if (n.children) resolved.children = walk(n.children, childOwner, childrenFollowed);
        return resolved;
      });
    return walk(parseFieldList(value), owner, owner !== undefined);
  }

  /** A field of a class or its superclasses, then of the subclasses mappings register; 'unknown' only when everything was read. */
  findField(className: string, name: string): DtoField | 'unknown' | undefined {
    const fields = this.fieldsOf(className);
    if (!fields) return undefined;
    const field = fields.fields.get(name);
    if (field) return field;
    if (!fields.complete) return undefined;
    let complete = true;
    const seen = new Set<string>([className]);
    const visit = (parent: string): DtoField | undefined => {
      for (const sub of this.subclasses.get(parent) ?? []) {
        if (seen.has(sub)) continue;
        seen.add(sub);
        const of = this.fieldsOf(sub);
        if (!of) complete = false;
        const found = of?.fields.get(name) ?? visit(sub);
        if (found) return found;
      }
      return undefined;
    };
    return visit(className) ?? (complete ? 'unknown' : undefined);
  }

  /** A property of a bean or, when it has none, of its parents (as Spring merges them). */
  private inherited(bean: SpringBean, contextId: string, name: string) {
    let current: SpringBean | undefined = bean;
    for (let depth = 0; current && depth < 10; depth++) {
      const property = current.properties?.find((p) => p.name === name);
      if (property) return property;
      current = current.parent ? this.spring.resolve(contextId, current.parent)?.bean : undefined;
    }
    return undefined;
  }

  /** The level entries a bean ends up with: its own, and a parent's where its map merges or it has none. */
  private effectiveEntries(bean: SpringBean, contextId: string): SpringEntry[] {
    const entries = new Map<string, SpringEntry>();
    let current: SpringBean | undefined = bean;
    for (let depth = 0; current && depth < 10; depth++) {
      const property = current.properties?.find((p) => p.name === 'levelMapping');
      if (property) {
        for (const entry of this.entriesOf(property, current, contextId)) if (!entries.has(entry.key)) entries.set(entry.key, entry);
        if (!property.merge) break;
      }
      current = current.parent ? this.spring.resolve(contextId, current.parent)?.bean : undefined;
    }
    return [...entries.values()];
  }

  /** A `levelMapping`'s entries: of its `<map>`, or of the `<util:map>` its `ref` names. */
  private entriesOf(property: SpringProperty, bean: SpringBean, contextId: string): SpringEntry[] {
    if (property.entries) return property.entries;
    const ref = property.values?.[0];
    if (ref?.kind === 'ref') return this.spring.resolve(contextId, ref.name)?.bean?.entries ?? [];
    if (ref?.kind === 'bean') return this.spring.files.get(bean.file)?.beans[ref.bean]?.entries ?? [];
    return [];
  }

  /** The levels written in the bean's own `<map>` (not one a `ref` names, nor a parent's). */
  private ownLevels(bean: SpringBean, dtoClass: string | undefined): MappingLevel[] {
    const property = bean.properties?.find((p) => p.name === 'levelMapping');
    if (!property?.entries) return [];
    return property.entries.flatMap((entry) => {
      const value = entry.value;
      if (value.kind !== 'value') return [];
      const level: MappingLevel = { level: entry.key, levelLocation: entry.location, value: value.value, location: value.location };
      if (!value.decoded) level.fields = this.resolve(value.value, value.location.range.start, value.location.file, dtoClass);
      return [level];
    });
  }

  private readSubclasses(bean: SpringBean, contextId: string): void {
    const parent = this.inherited(bean, contextId, 'parentClass')?.values?.[0];
    if (parent?.kind !== 'value' || !parent.value.trim()) return;
    const values: SpringValue[] = this.inherited(bean, contextId, 'subclassesSet')?.values ?? [];
    const set = this.subclasses.get(parent.value.trim()) ?? new Set();
    for (const v of values) if (v.kind === 'value' && v.value.trim()) set.add(v.value.trim());
    this.subclasses.set(parent.value.trim(), set);
  }

  private collectReferences(fields: readonly ResolvedField[]): void {
    for (const f of fields) {
      if (f.resolution === 'field' && f.field) {
        const key = `${f.field.declaredOn}#${f.field.name}`;
        this.references.set(key, [...(this.references.get(key) ?? []), f.location]);
      }
      if (f.children) this.collectReferences(f.children);
    }
  }
}
