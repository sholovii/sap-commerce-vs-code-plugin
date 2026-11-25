// A lightweight outline of a Java file, without a Java parser: package, declared types,
// declared methods, String constants and bean names in @Resource/@Qualifier.
// Good enough for navigation; the Red Hat Java extension does the real work when present.
import { LineIndex, type Range } from './text';

export interface JavaTypeDeclaration {
  name: string;
  kind: 'class' | 'interface' | 'enum' | 'record' | 'annotation';
  nameRange: Range;
}

export interface JavaMethod {
  name: string;
  nameRange: Range;
}

export interface JavaStringConstant {
  name: string;
  value: string;
  nameRange: Range;
  valueRange: Range;
}

export interface JavaBeanName {
  annotation: 'Resource' | 'Qualifier';
  name: string;
  /** The string literal's contents. */
  valueRange: Range;
}

export interface JavaOutline {
  packageName?: string;
  /** Single-type imports (`import a.b.C;`), not wildcards or static imports. */
  imports: string[];
  types: JavaTypeDeclaration[];
  methods: JavaMethod[];
  constants: JavaStringConstant[];
  beanNames: JavaBeanName[];
  /** Fully qualified name of the first top-level type. */
  qualifiedName?: string;
}

const KINDS: Record<string, JavaTypeDeclaration['kind']> = {
  class: 'class',
  interface: 'interface',
  enum: 'enum',
  record: 'record',
  '@interface': 'annotation',
};

/** The text with comments blanked, and also with string contents blanked; offsets unchanged. */
export function javaCode(text: string): { withStrings: string; code: string } {
  const withStrings = blankComments(text);
  return { withStrings, code: blankStrings(withStrings) };
}

export function parseJavaOutline(text: string): JavaOutline {
  const { withStrings, code } = javaCode(text);
  const lines = new LineIndex(text);
  const range = (start: number, length: number) => lines.range({ start, end: start + length });

  const packageMatch = /\bpackage\s+([\w.]+)\s*;/.exec(code);
  const types: JavaTypeDeclaration[] = [];
  for (const m of code.matchAll(/(?<![\p{L}\p{N}_$.])(@interface|class|interface|enum|record)\s+([\p{L}_$][\p{L}\p{N}_$]*)/gu)) {
    const nameStart = m.index + m[0].length - m[2]!.length;
    types.push({ name: m[2]!, kind: KINDS[m[1]!]!, nameRange: range(nameStart, m[2]!.length) });
  }

  const methods: JavaMethod[] = [];
  const methodPattern = /\b(?:public|protected|private|static|final|abstract|synchronized|default)\s+[\p{L}\p{N}_$<>[\],.?\s]*?(?<![\p{L}\p{N}_$])([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu;
  for (const m of code.matchAll(methodPattern)) {
    const name = m[1]!;
    if (['if', 'for', 'while', 'switch', 'catch', 'return', 'new'].includes(name)) continue;
    const nameStart = m.index + m[0].lastIndexOf(name, m[0].length - 1);
    methods.push({ name, nameRange: range(nameStart, name.length) });
  }

  const constants: JavaStringConstant[] = [];
  for (const m of withStrings.matchAll(/\bstatic\s+final\s+String\s+([A-Za-z_$][\w$]*)\s*=\s*"((?:[^"\\\n]|\\.)*)"/g)) {
    const name = m[1]!;
    const nameStart = m.index + m[0].indexOf(name, m[0].indexOf('String') + 6);
    const valueStart = m.index + m[0].lastIndexOf('"', m[0].length - 2) + 1;
    constants.push({ name, value: m[2]!, nameRange: range(nameStart, name.length), valueRange: range(valueStart, m[2]!.length) });
  }

  const beanNames: JavaBeanName[] = [];
  for (const m of withStrings.matchAll(/@(Resource|Qualifier)\s*\(\s*(?:(?:name|value)\s*=\s*)?"([^"\n]*)"/g)) {
    const valueStart = m.index + m[0].length - 1 - m[2]!.length;
    beanNames.push({ annotation: m[1] as JavaBeanName['annotation'], name: m[2]!, valueRange: range(valueStart, m[2]!.length) });
  }

  const imports = [...code.matchAll(/\bimport\s+([\w.]+\.[A-Z][\w$]*)\s*;/g)].map((m) => m[1]!);
  const outline: JavaOutline = { imports, types, methods, constants, beanNames };
  if (packageMatch) outline.packageName = packageMatch[1]!;
  const first = types[0];
  if (first) outline.qualifiedName = outline.packageName ? `${outline.packageName}.${first.name}` : first.name;
  return outline;
}

/** The identifier at `offset` in Java text, if any. */
export function identifierAt(text: string, offset: number): { name: string; start: number; end: number } | undefined {
  const isPart = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_$]/u.test(c);
  let start = offset;
  while (start > 0 && isPart(text[start - 1])) start--;
  let end = offset;
  while (end < text.length && isPart(text[end])) end++;
  if (start === end || /\d/.test(text[start]!)) return undefined;
  return { name: text.slice(start, end), start, end };
}

/** Fully qualified name for a simple class name used in a file: its import, or its own package. */
export function qualify(outline: JavaOutline, simpleName: string): string[] {
  const imported = outline.imports.find((i) => i.endsWith(`.${simpleName}`));
  if (imported) return [imported];
  return [outline.packageName ? `${outline.packageName}.${simpleName}` : simpleName];
}

/** Replaces comments with spaces (keeping line breaks), so offsets stay the same. */
function blankComments(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '"' || c === "'") {
      const end = skipLiteral(text, i);
      out += text.slice(i, end);
      i = end;
    } else if (c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? text.length : end;
      out += ' '.repeat(stop - i);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Replaces the contents of string and char literals with spaces. */
function blankStrings(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = skipLiteral(text, i);
      out += c + ' '.repeat(Math.max(0, end - i - 2)) + (end - i >= 2 ? text[end - 1] : '');
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Index after the literal starting at `start` (a quote), handling escapes and text blocks. */
function skipLiteral(text: string, start: number): number {
  const quote = text[start];
  if (quote === '"' && text.startsWith('"""', start)) {
    const end = text.indexOf('"""', start + 3);
    return end < 0 ? text.length : end + 3;
  }
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === quote || c === '\n') return i + 1;
  }
  return text.length;
}
