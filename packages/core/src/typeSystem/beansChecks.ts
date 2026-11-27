// Checks of beans.xml, after the IntelliJ plugin's: unresolved classes, things declared twice,
// Java keywords as property names, unescaped < and > and the java.lang. prefix. Problems are
// reported only in the files of `context.isOwn` extensions.
import type { BeanDeclaration, BeanIndex, BeansFile } from './beansXml';
import type { Location } from '../text';

export type BeansProblemCode =
  | 'unknown-class'
  | 'duplicate-bean'
  | 'duplicate-enum'
  | 'duplicate-property'
  | 'duplicate-enum-value'
  | 'keyword-property'
  | 'unescaped-less-than'
  | 'unescaped-greater-than'
  | 'unescaped-class'
  | 'java-lang-prefix';

export interface BeansProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: BeansProblemCode;
  message: string;
  location: Location;
}

export interface BeansCheckContext {
  isOwn(extension: string): boolean;
  /** Without the platform, SAP's beans are unknown, so unresolved classes aren't checked. */
  platformInstalled?: boolean;
  /** Whether a class exists as source in the project. Unresolved classes aren't checked without it. */
  classExists?(className: string): boolean;
}

/** Java keywords and reserved words, which can't name the field a property becomes. */
const JAVA_RESERVED = new Set(
  (
    'abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if ' +
    'implements import instanceof int interface long native new package private protected public return short static strictfp super switch ' +
    'synchronized this throw throws transient try void volatile while true false null _'
  ).split(' '),
);

const packageOf = (className: string) => className.slice(0, Math.max(0, className.lastIndexOf('.')));
const lineOf = (location: Location) => location.range.start.line + 1;

export function checkBeans(index: BeanIndex, context: BeansCheckContext): BeansProblem[] {
  const problems: BeansProblem[] = [];
  // Packages holding only beans of our own extensions: a class there that isn't declared is a typo
  // or a missing declaration. Elsewhere it may well come from a jar.
  const packagesOf = (files: readonly BeansFile[]) => new Set(files.flatMap((f) => f.beans.map((b) => packageOf(b.className))));
  const theirs = packagesOf(index.files.filter((f) => !context.isOwn(f.extension)));
  const beanPackages = new Set([...packagesOf(index.files.filter((f) => context.isOwn(f.extension)))].filter((p) => !theirs.has(p)));
  for (const file of index.files) {
    if (!context.isOwn(file.extension)) continue;
    checkFile(file, problems);
    if (context.classExists && context.platformInstalled !== false) {
      for (const reference of file.references) {
        if (index.get(reference.className) || !beanPackages.has(packageOf(reference.className)) || context.classExists(reference.className)) continue;
        problems.push({ severity: 'warning', code: 'unknown-class', message: `No bean, enum or class ${reference.className}`, location: reference.location });
      }
    }
  }
  // A property declared again by another extension with another type: the later one wins.
  for (const file of index.files) {
    if (!context.isOwn(file.extension)) continue;
    for (const declaration of file.beans) {
      const info = index.get(declaration.className);
      if (!info) continue;
      const earlier = info.declarations.slice(0, info.declarations.indexOf(declaration));
      for (const property of declaration.properties) {
        const before = earlier.flatMap((d) => d.properties).filter((p) => p.name === property.name).at(-1);
        if (before && before.type.replace(/\s+/g, '') !== property.type.replace(/\s+/g, '') && before.extension !== property.extension) {
          problems.push({
            severity: 'warning',
            code: 'duplicate-property',
            message: `${before.extension} declares ${property.name} as ${before.type}; this declaration wins`,
            location: property.location,
          });
        }
      }
    }
  }
  return problems;
}

function checkFile(file: BeansFile, problems: BeansProblem[]): void {
  const seen = new Map<string, BeanDeclaration>();
  for (const declaration of file.beans) {
    const first = seen.get(declaration.className);
    if (first) {
      const enumKind = declaration.kind === 'enum';
      problems.push({
        severity: 'hint',
        code: enumKind ? 'duplicate-enum' : 'duplicate-bean',
        message: `${declaration.className} is already declared in this file (line ${lineOf(first.location)})`,
        location: declaration.location,
      });
    } else seen.set(declaration.className, declaration);

    if (declaration.classSource && /[<>]/.test(declaration.classSource)) {
      problems.push({ severity: 'warning', code: 'unescaped-class', message: 'Write < and > in a class as &lt; and &gt;', location: declaration.location });
    }

    const names = new Map<string, Location>();
    for (const property of declaration.properties) {
      const previous = names.get(property.name);
      if (previous) {
        problems.push({ severity: 'error', code: 'duplicate-property', message: `${property.name} is already declared in this bean (line ${lineOf(previous)})`, location: property.location });
      } else names.set(property.name, property.location);
      if (JAVA_RESERVED.has(property.name)) {
        problems.push({ severity: 'error', code: 'keyword-property', message: `"${property.name}" is a Java keyword and can't name a property`, location: property.location });
      }
      const source = property.typeSource ?? '';
      const typeLocation = property.typeLocation ?? property.location;
      if (source.includes('<')) problems.push({ severity: 'error', code: 'unescaped-less-than', message: 'Write < in a type as &lt;', location: typeLocation });
      // A raw > is valid XML, and SAP's own files write it: a hint only.
      if (source.includes('>')) problems.push({ severity: 'hint', code: 'unescaped-greater-than', message: 'Write > in a type as &gt;', location: typeLocation });
      const javaLang = /\bjava\.lang\.([A-Z][\w$]*)/.exec(property.type);
      if (javaLang) problems.push({ severity: 'hint', code: 'java-lang-prefix', message: `java.lang. can be left out: ${javaLang[1]}`, location: typeLocation });
    }

    const values = new Map<string, Location>();
    for (const value of declaration.values) {
      const previous = values.get(value.name);
      if (previous) {
        problems.push({ severity: 'error', code: 'duplicate-enum-value', message: `${value.name} is already a value of this enum (line ${lineOf(previous)})`, location: value.location });
      } else values.set(value.name, value.location);
    }
  }
}
