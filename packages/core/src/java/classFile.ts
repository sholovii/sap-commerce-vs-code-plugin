// Compiled classes, for what a class declares for Spring when the project has no source for it:
// a jar's entries (its central directory, stored and deflated entries, zip64), and from a class
// file the same facts javaSpring.ts reads from sources: stereotype and bean name, abstract,
// supertypes, @Bean methods, @ImportResource, @ComponentScan and @Import.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import {
  BEAN,
  COMPONENT_SCAN,
  CONFIGURATION,
  defaultBeanName,
  IMPORT,
  PRIMARY,
  IMPORT_RESOURCE,
  STEREOTYPES,
  type JavaBeanMethod,
  type JavaClassInfo,
  type JavaConfigurationInfo,
} from '../spring/javaSpring';

const COMPONENT_SCANS = 'org.springframework.context.annotation.ComponentScans';
const CONTROLLER_ADVICE = 'org.springframework.web.bind.annotation.ControllerAdvice';

export interface JarEntry {
  name: string;
  method: number;
  compressedSize: number;
  /** Offset of the entry's local header. */
  offset: number;
  /** The uncompressed size, CRC-32, and DOS time and date: what a copy of the entry needs. */
  size: number;
  crc: number;
  time: number;
  date: number;
}

/** The entries of a jar, from its central directory. Empty when it isn't a readable zip. */
export function readJarEntries(jar: string): JarEntry[] {
  let fd: number | undefined;
  try {
    fd = openSync(jar, 'r');
    const size = fstatSync(fd).size;
    const read = (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      readSync(fd!, buffer, 0, length, position);
      return buffer;
    };
    // The end of central directory record: 22 bytes, then a comment of up to 64 KB.
    const tailLength = Math.min(size, 22 + 0xffff);
    const tail = read(size - tailLength, tailLength);
    let end = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        end = i;
        break;
      }
    }
    if (end < 0) return [];
    let count = tail.readUInt16LE(end + 10);
    let directorySize = tail.readUInt32LE(end + 12);
    let directoryOffset = tail.readUInt32LE(end + 16);
    if (count === 0xffff || directoryOffset === 0xffffffff || directorySize === 0xffffffff) {
      // Zip64: the locator just before the record points at the zip64 record.
      const locator = size - tailLength + end - 20;
      const locatorData = read(locator, 20);
      if (locatorData.readUInt32LE(0) !== 0x07064b50) return [];
      const record = read(Number(locatorData.readBigUInt64LE(8)), 56);
      if (record.readUInt32LE(0) !== 0x06064b50) return [];
      count = Number(record.readBigUInt64LE(32));
      directorySize = Number(record.readBigUInt64LE(40));
      directoryOffset = Number(record.readBigUInt64LE(48));
    }
    const directory = read(directoryOffset, directorySize);
    const entries: JarEntry[] = [];
    for (let at = 0, i = 0; i < count && at + 46 <= directory.length; i++) {
      if (directory.readUInt32LE(at) !== 0x02014b50) break;
      const method = directory.readUInt16LE(at + 10);
      const time = directory.readUInt16LE(at + 12);
      const date = directory.readUInt16LE(at + 14);
      const crc = directory.readUInt32LE(at + 16);
      let compressedSize = directory.readUInt32LE(at + 20);
      const uncompressedSize = directory.readUInt32LE(at + 24);
      let size = uncompressedSize;
      const nameLength = directory.readUInt16LE(at + 28);
      const extraLength = directory.readUInt16LE(at + 30);
      const commentLength = directory.readUInt16LE(at + 32);
      let offset = directory.readUInt32LE(at + 42);
      const name = directory.toString('utf8', at + 46, at + 46 + nameLength);
      if (compressedSize === 0xffffffff || offset === 0xffffffff || uncompressedSize === 0xffffffff) {
        // Zip64 extra field: the values that didn't fit, in this order.
        const extra = directory.subarray(at + 46 + nameLength, at + 46 + nameLength + extraLength);
        for (let e = 0; e + 4 <= extra.length; ) {
          const id = extra.readUInt16LE(e);
          const length = extra.readUInt16LE(e + 2);
          if (id === 0x0001) {
            let field = e + 4;
            if (uncompressedSize === 0xffffffff) {
              size = Number(extra.readBigUInt64LE(field));
              field += 8;
            }
            if (compressedSize === 0xffffffff) {
              compressedSize = Number(extra.readBigUInt64LE(field));
              field += 8;
            }
            if (offset === 0xffffffff) offset = Number(extra.readBigUInt64LE(field));
          }
          e += 4 + length;
        }
      }
      entries.push({ name, method, compressedSize, offset, size, crc, time, date });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Reads jar entries one by one, with one open file. Unreadable entries are skipped. */
export function forEachJarFile(jar: string, entries: readonly JarEntry[], each: (name: string, data: Buffer) => void): void {
  let fd: number | undefined;
  try {
    fd = openSync(jar, 'r');
    const header = Buffer.alloc(30);
    for (const entry of entries) {
      let data: Buffer;
      try {
        readSync(fd, header, 0, 30, entry.offset);
        if (header.readUInt32LE(0) !== 0x04034b50) continue;
        const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
        const raw = Buffer.alloc(entry.compressedSize);
        readSync(fd, raw, 0, entry.compressedSize, start);
        if (entry.method === 0) data = raw;
        else if (entry.method === 8) data = inflateRawSync(raw);
        else continue;
      } catch {
        continue;
      }
      each(entry.name, data);
    }
  } catch {
    // An unreadable jar.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** An annotation's values: strings, classes (`{ class }`), arrays and nested annotations. */
type AnnotationValue = string | number | { class: string } | { annotation: Annotation } | AnnotationValue[] | undefined;
interface Annotation {
  type: string;
  values: Map<string, AnnotationValue>;
}

/** The descriptors Spring's annotations have: a class without any is skipped quickly. */
const SPRING_DESCRIPTORS = [...Object.keys(STEREOTYPES), BEAN, IMPORT_RESOURCE, COMPONENT_SCAN, COMPONENT_SCANS, IMPORT].map((n) => `L${n.replaceAll('.', '/')};`);

/** What a class file declares for Spring; null when nothing, or when it isn't a class file. */
export function parseClassFile(data: Buffer): JavaClassInfo | null {
  if (data.length < 10 || data.readUInt32BE(0) !== 0xcafebabe) return null;
  let at = 8;
  const u1 = () => data.readUInt8(at++);
  const u2 = () => {
    const v = data.readUInt16BE(at);
    at += 2;
    return v;
  };
  const u4 = () => {
    const v = data.readUInt32BE(at);
    at += 4;
    return v;
  };
  const count = u2();
  const utf8: (string | undefined)[] = [];
  const classNameIndex: number[] = [];
  const stringIndex: number[] = [];
  const integers: number[] = [];
  let spring = false;
  for (let i = 1; i < count; i++) {
    const tag = u1();
    switch (tag) {
      case 1: {
        const length = u2();
        const text = data.toString('utf8', at, at + length);
        at += length;
        utf8[i] = text;
        if (!spring && text.startsWith('Lorg/springframework/') && SPRING_DESCRIPTORS.includes(text)) spring = true;
        break;
      }
      case 3:
        integers[i] = data.readInt32BE(at);
        at += 4;
        break;
      case 4:
      case 9:
      case 10:
      case 11:
      case 12:
      case 17:
      case 18:
        at += 4;
        break;
      case 5:
      case 6:
        at += 8;
        i++;
        break;
      case 7:
        classNameIndex[i] = u2();
        break;
      case 8:
        stringIndex[i] = u2();
        break;
      case 15:
        at += 3;
        break;
      case 16:
      case 19:
      case 20:
        at += 2;
        break;
      default:
        return null;
    }
  }
  if (!spring) return null;
  const className = (index: number) => utf8[classNameIndex[index]!]?.replaceAll('/', '.');
  const access = u2();
  const self = className(u2());
  const superIndex = u2();
  const supertypes = superIndex ? [className(superIndex)] : [];
  const interfaces = u2();
  for (let i = 0; i < interfaces; i++) supertypes.push(className(u2()));
  // Top-level classes only, as from sources.
  if (!self || self.includes('$')) return null;

  const elementValue = (): AnnotationValue => {
    const tag = String.fromCharCode(u1());
    switch (tag) {
      case 's':
        return utf8[u2()];
      case 'B':
      case 'C':
      case 'I':
      case 'S':
      case 'Z':
        return integers[u2()];
      case 'D':
      case 'F':
      case 'J':
        u2();
        return undefined;
      case 'e':
        u2();
        u2();
        return undefined;
      case 'c':
        return { class: descriptorType(utf8[u2()] ?? '') ?? '' };
      case '@':
        return { annotation: annotation() };
      case '[': {
        const n = u2();
        const values: AnnotationValue[] = [];
        for (let i = 0; i < n; i++) values.push(elementValue());
        return values;
      }
      default:
        throw new Error(`element value ${tag}`);
    }
  };
  const annotation = (): Annotation => {
    const type = descriptorType(utf8[u2()] ?? '') ?? '';
    const values = new Map<string, AnnotationValue>();
    const pairs = u2();
    for (let i = 0; i < pairs; i++) {
      const name = utf8[u2()] ?? '';
      values.set(name, elementValue());
    }
    return { type, values };
  };
  /** Reads attributes; returns the runtime-visible annotations among them. */
  const attributes = (): Annotation[] => {
    const found: Annotation[] = [];
    const n = u2();
    for (let i = 0; i < n; i++) {
      const name = utf8[u2()];
      const length = u4();
      const end = at + length;
      if (name === 'RuntimeVisibleAnnotations') {
        const annotations = u2();
        for (let a = 0; a < annotations; a++) found.push(annotation());
      }
      at = end;
    }
    return found;
  };

  try {
    const fields = u2();
    for (let i = 0; i < fields; i++) {
      at += 6;
      attributes();
    }
    const beanMethods: JavaBeanMethod[] = [];
    const methods = u2();
    for (let i = 0; i < methods; i++) {
      u2();
      const name = utf8[u2()] ?? '';
      const descriptor = utf8[u2()] ?? '';
      const methodAnnotations = attributes();
      const bean = methodAnnotations.find((a) => a.type === BEAN);
      if (!bean) continue;
      const method: JavaBeanMethod = { method: name, names: strings(bean.values.get('name') ?? bean.values.get('value')) };
      if (methodAnnotations.some((a) => a.type === PRIMARY)) method.primary = true;
      const returnType = descriptorType(descriptor.slice(descriptor.indexOf(')') + 1));
      if (returnType) method.className = returnType;
      beanMethods.push(method);
    }
    const annotations = attributes();
    const packageName = self.slice(0, self.lastIndexOf('.'));
    const scans = annotations.flatMap((a) =>
      a.type === COMPONENT_SCAN ? [a] : a.type === COMPONENT_SCANS ? list(a.values.get('value')).flatMap((v) => (typeof v === 'object' && v && 'annotation' in v ? [v.annotation] : [])) : [],
    );
    const configuration: JavaConfigurationInfo = {
      beanMethods,
      importResources: annotations.filter((a) => a.type === IMPORT_RESOURCE).flatMap((a) => [...strings(a.values.get('value')), ...strings(a.values.get('locations'))]),
      componentScans: scans.map((s) => {
        const packages = [...strings(s.values.get('value')), ...strings(s.values.get('basePackages'))].flatMap((p) => p.split(/[,;\s]+/)).filter(Boolean);
        packages.push(...classes(s.values.get('basePackageClasses')).map((c) => c.slice(0, c.lastIndexOf('.'))));
        return packages.length ? packages : [packageName];
      }),
      imports: annotations.filter((a) => a.type === IMPORT).flatMap((a) => classes(a.values.get('value'))),
    };
    const stereotype = annotations.find((a) => a.type in STEREOTYPES);
    const isConfiguration =
      stereotype?.type === CONFIGURATION ||
      beanMethods.length > 0 ||
      configuration.importResources.length > 0 ||
      configuration.componentScans.length > 0 ||
      configuration.imports.length > 0;
    if (!stereotype && !isConfiguration) return null;
    const info: JavaClassInfo = {
      className: self,
      // Interfaces, annotations and abstract classes aren't registered.
      abstract: (access & (0x0200 | 0x0400 | 0x2000)) !== 0,
      supertypes: supertypes.filter((s): s is string => Boolean(s) && s !== 'java.lang.Object'),
    };
    if (stereotype) {
      info.annotation = stereotype.type;
      const isAdvice = stereotype.type === CONTROLLER_ADVICE || STEREOTYPES[stereotype.type]!.includes(CONTROLLER_ADVICE);
      const given = stereotype.values.get(isAdvice ? 'name' : 'value');
      info.name = typeof given === 'string' && given ? given : defaultBeanName(self.slice(self.lastIndexOf('.') + 1));
      if (annotations.some((a) => a.type === PRIMARY)) info.primary = true;
    }
    if (isConfiguration) info.configuration = configuration;
    return info;
  } catch {
    return null;
  }
}

/** `Lcom/example/Foo;` → com.example.Foo; primitives and arrays → undefined. */
function descriptorType(descriptor: string): string | undefined {
  return descriptor.startsWith('L') && descriptor.endsWith(';') ? descriptor.slice(1, -1).replaceAll('/', '.') : undefined;
}

function list(value: AnnotationValue): AnnotationValue[] {
  return Array.isArray(value) ? value : value === undefined ? [] : [value];
}

function strings(value: AnnotationValue): string[] {
  return list(value).filter((v): v is string => typeof v === 'string' && v.length > 0);
}

function classes(value: AnnotationValue): string[] {
  return list(value).flatMap((v) => (typeof v === 'object' && v && 'class' in v && v.class ? [v.class] : []));
}

/** What a class file says for its properties: its supertypes and the names of its public setters (one parameter). */
export interface ClassMembers {
  className: string;
  supertypes: string[];
  setters: string[];
  /** Every field the class itself declares (static ones too, as Class.getDeclaredField finds them), with its type as Java writes it: `java.util.List<a.B>`, `int[]`. */
  fields: { name: string; type: string }[];
}

/** A class's supertypes and public setters, from its class file; null when it isn't one. */
export function classMembers(data: Buffer): ClassMembers | null {
  if (data.length < 10 || data.readUInt32BE(0) !== 0xcafebabe) return null;
  let at = 8;
  const u1 = () => data.readUInt8(at++);
  const u2 = () => {
    const v = data.readUInt16BE(at);
    at += 2;
    return v;
  };
  const u4 = () => {
    const v = data.readUInt32BE(at);
    at += 4;
    return v;
  };
  try {
    const count = u2();
    const utf8: (string | undefined)[] = [];
    const classNameIndex: number[] = [];
    for (let i = 1; i < count; i++) {
      const tag = u1();
      if (tag === 1) {
        const length = u2();
        utf8[i] = data.toString('utf8', at, at + length);
        at += length;
      } else if (tag === 7) classNameIndex[i] = u2();
      else if (tag === 5 || tag === 6) {
        at += 8;
        i++;
      } else if (tag === 15) at += 3;
      else if (tag === 8 || tag === 16 || tag === 19 || tag === 20) at += 2;
      else if ([3, 4, 9, 10, 11, 12, 17, 18].includes(tag)) at += 4;
      else return null;
    }
    const className = (index: number) => utf8[classNameIndex[index]!]?.replaceAll('/', '.');
    u2(); // access
    const self = className(u2());
    const superIndex = u2();
    const supertypes = superIndex ? [className(superIndex)!] : [];
    const interfaces = u2();
    for (let i = 0; i < interfaces; i++) supertypes.push(className(u2())!);
    const skipAttributes = () => {
      const attributes = u2();
      for (let i = 0; i < attributes; i++) {
        u2();
        // Read the length first: `at += u4()` would add it to the position before the length.
        const length = u4();
        at += length;
      }
    };
    const fieldCount = u2();
    const fields: { name: string; type: string }[] = [];
    for (let i = 0; i < fieldCount; i++) {
      u2(); // access
      const name = utf8[u2()] ?? '';
      let signature = utf8[u2()] ?? '';
      // The Signature attribute, when there is one, has the type arguments.
      const attributes = u2();
      for (let j = 0; j < attributes; j++) {
        const attributeName = utf8[u2()];
        const length = u4();
        if (attributeName === 'Signature' && length === 2) signature = utf8[data.readUInt16BE(at)] ?? signature;
        at += length;
      }
      if (name) fields.push({ name, type: javaType(signature) });
    }
    const setters: string[] = [];
    const methods = u2();
    for (let i = 0; i < methods; i++) {
      const access = u2();
      const name = utf8[u2()] ?? '';
      const descriptor = utf8[u2()] ?? '';
      skipAttributes();
      // Public, not static, named set…, with one parameter.
      if (access & 0x0001 && !(access & 0x0008) && name.length > 3 && name.startsWith('set') && parameterCount(descriptor) === 1) setters.push(name);
    }
    return self ? { className: self, supertypes: supertypes.filter(Boolean), setters, fields } : null;
  } catch {
    return null;
  }
}

const BASE_TYPES: Record<string, string> = { B: 'byte', C: 'char', D: 'double', F: 'float', I: 'int', J: 'long', S: 'short', Z: 'boolean', V: 'void' };

/**
 * A field's descriptor or generic signature as Java writes the type: `Ljava/util/List<La/B;>;` →
 * `java.util.List<a.B>`, `[I` → `int[]`, a type variable by its name, `? extends a.B` for a wildcard.
 */
export function javaType(signature: string): string {
  let at = 0;
  const type = (): string => {
    const c = signature[at++];
    if (c === undefined) return '';
    if (c === '[') return `${type()}[]`;
    if (c === 'T') {
      const end = signature.indexOf(';', at);
      const name = signature.slice(at, end < 0 ? undefined : end);
      at = end < 0 ? signature.length : end + 1;
      return name;
    }
    if (c === '*') return '?';
    if (c === '+') return `? extends ${type()}`;
    if (c === '-') return `? super ${type()}`;
    if (c !== 'L') return BASE_TYPES[c] ?? c;
    let name = '';
    while (at < signature.length) {
      const d = signature[at++]!;
      if (d === ';') break;
      if (d === '<') {
        const args: string[] = [];
        while (at < signature.length && signature[at] !== '>') args.push(type());
        at++;
        name += `<${args.join(', ')}>`;
      } else name += d === '/' ? '.' : d === '.' ? '$' : d;
    }
    return name;
  };
  return type();
}

/** The number of parameters of a method descriptor, `(Ljava/lang/String;I)V` → 2. */
function parameterCount(descriptor: string): number {
  let count = 0;
  for (let i = 1; i < descriptor.length && descriptor[i] !== ')'; i++) {
    while (descriptor[i] === '[') i++;
    if (descriptor[i] === 'L') i = descriptor.indexOf(';', i);
    count++;
  }
  return count;
}
