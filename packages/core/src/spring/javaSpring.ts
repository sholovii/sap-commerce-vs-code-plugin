// What a Java class declares for Spring, read from its source: a stereotype and its bean name
// (for component scanning), and as a configuration class its @Bean methods, @ImportResource,
// @ComponentScan and @Import. The same facts come from class files in classFile.ts.
import { javaCode, parseJavaOutline, type JavaOutline } from '../java/javaOutline';
import type { SpringScan, SpringScanFilter } from './springXml';
import { LineIndex, type Range } from '../text';

const COMPONENT = 'org.springframework.stereotype.Component';
const CONTROLLER = 'org.springframework.stereotype.Controller';
const CONTROLLER_ADVICE = 'org.springframework.web.bind.annotation.ControllerAdvice';
export const CONFIGURATION = 'org.springframework.context.annotation.Configuration';
export const BEAN = 'org.springframework.context.annotation.Bean';
export const IMPORT_RESOURCE = 'org.springframework.context.annotation.ImportResource';
export const COMPONENT_SCAN = 'org.springframework.context.annotation.ComponentScan';
export const IMPORT = 'org.springframework.context.annotation.Import';
export const PRIMARY = 'org.springframework.context.annotation.Primary';

/** Stereotype annotations, each with the annotations it's meta-annotated with. */
export const STEREOTYPES: Record<string, string[]> = {
  [COMPONENT]: [],
  'org.springframework.stereotype.Service': [COMPONENT],
  'org.springframework.stereotype.Repository': [COMPONENT],
  [CONTROLLER]: [COMPONENT],
  'org.springframework.web.bind.annotation.RestController': [CONTROLLER, COMPONENT],
  [CONFIGURATION]: [COMPONENT],
  [CONTROLLER_ADVICE]: [COMPONENT],
  'org.springframework.web.bind.annotation.RestControllerAdvice': [CONTROLLER_ADVICE, COMPONENT],
};
const DECLARING = [...Object.keys(STEREOTYPES), BEAN, IMPORT_RESOURCE, COMPONENT_SCAN, IMPORT];
const KNOWN = new Set([...DECLARING, PRIMARY]);
const QUICK_CHECK = new RegExp(`@\\s*(?:[\\w.]*\\.)?(?:${DECLARING.map((n) => n.slice(n.lastIndexOf('.') + 1)).join('|')})\\b`);
const JAVA_LANG = new Set(['String', 'Object', 'Boolean', 'Integer', 'Long', 'Double', 'Float', 'Short', 'Byte', 'Character', 'Number', 'Runnable', 'Thread', 'Class', 'Iterable']);
const PRIMITIVES = new Set(['void', 'boolean', 'byte', 'char', 'short', 'int', 'long', 'float', 'double']);

/** A @Bean method of a configuration class. */
export interface JavaBeanMethod {
  method: string;
  /** The names of @Bean(name = …); none means the method's name. */
  names: string[];
  /** The return type, qualified as far as the imports tell. */
  className?: string;
  /** Where the method name is written, in a source file. */
  nameRange?: Range;
  /** Annotated @Primary. */
  primary?: boolean;
}

/** What a configuration class adds to its context. */
export interface JavaConfigurationInfo {
  beanMethods: JavaBeanMethod[];
  /** @ImportResource locations. */
  importResources: string[];
  /** The packages of each @ComponentScan (the class's own when it names none). */
  componentScans: string[][];
  /** Classes of @Import. */
  imports: string[];
}

/** What a class declares for Spring. */
export interface JavaClassInfo {
  className: string;
  /** Its stereotype annotation, fully qualified. */
  annotation?: string;
  /** The stereotype's bean name, or the decapitalized class name; missing when it's a constant this can't read. */
  name?: string;
  /** Abstract classes aren't registered. */
  abstract: boolean;
  /** Direct supertypes, qualified as far as the imports tell. */
  supertypes: string[];
  /** Where the class name is written, in a source file. */
  nameRange?: Range;
  /** Set when it has @Bean methods or configuration annotations. */
  configuration?: JavaConfigurationInfo;
  /** A component annotated @Primary. */
  primary?: boolean;
}

/** A class component scanning registers: a concrete class with a stereotype and a known name. */
export interface JavaComponent extends JavaClassInfo {
  annotation: string;
  name: string;
}

export function isComponent(info: JavaClassInfo | null | undefined): info is JavaComponent {
  return Boolean(info?.annotation && info.name !== undefined && !info.abstract);
}

/** A type's qualified name in a file, as far as its imports tell. */
function typeQualifier(outline: JavaOutline): (name: string) => string | undefined {
  const packageName = outline.packageName ?? '';
  return (name) => {
    const plain = name.replace(/\[\]/g, '').trim();
    if (!plain || PRIMITIVES.has(plain)) return undefined;
    if (plain.includes('.')) return plain;
    const imported = outline.imports.find((i) => i.endsWith(`.${plain}`));
    if (imported) return imported;
    if (JAVA_LANG.has(plain)) return `java.lang.${plain}`;
    return packageName ? `${packageName}.${plain}` : plain;
  };
}

/** A source file's top-level type, for its properties: its supertypes and the setters it declares. */
export interface JavaMembers {
  className: string;
  supertypes: string[];
  /** Undefined when Lombok writes them (`@Data`, `@Setter`, `@Value`), which the source doesn't show. */
  setters: string[] | undefined;
}

/** The supertypes and setters (methods named set…) of a source file's top-level type. Null when the file has none. */
export function parseJavaMembers(text: string): JavaMembers | null {
  const prepared = javaCode(text);
  const { code } = prepared;
  const lombok = /\blombok\.|@(Data|Setter|Value)\b/.test(code);
  const outline = parseJavaOutline(text, prepared);
  const type = outline.types[0];
  if (!type || !outline.qualifiedName) return null;
  const nameStart = new LineIndex(text).offsetAt(type.nameRange.start);
  const body = code.indexOf('{', nameStart);
  const typeName = typeQualifier(outline);
  return {
    className: outline.qualifiedName,
    supertypes: supertypesOf(code.slice(nameStart + type.name.length, body < 0 ? undefined : body)).flatMap((s) => typeName(s) ?? []),
    setters: lombok ? undefined : outline.methods.map((m) => m.name).filter((n) => n.length > 3 && n.startsWith('set')),
  };
}

/** The component a Java file declares, or null. */
export function parseJavaComponent(text: string): JavaComponent | null {
  const info = parseJavaClass(text);
  return isComponent(info) ? info : null;
}

/**
 * What a Java file's top-level class declares for Spring; null when it has no stereotype and
 * no configuration (most files: a quick check skips them).
 */
export function parseJavaClass(text: string): JavaClassInfo | null {
  if (!QUICK_CHECK.test(text)) return null;
  const prepared = javaCode(text);
  const { withStrings, code } = prepared;
  const outline = parseJavaOutline(text, prepared);
  const type = outline.types[0];
  if (!type || type.kind !== 'class' || !outline.qualifiedName) return null;
  const lines = new LineIndex(text);
  const nameStart = lines.offsetAt(type.nameRange.start);
  const keyword = code.lastIndexOf('class', nameStart);
  // Annotations of the class stand between the last import (or package) and `class`.
  const headerStart = code.lastIndexOf(';', keyword) + 1;
  const packageName = outline.packageName ?? '';
  const wildcards = [...code.matchAll(/\bimport\s+([\w.]+)\.\*\s*;/g)].map((m) => m[1]!);
  /** An annotation's name, when it's one of Spring's this reads. */
  const annotationName = (name: string): string | undefined => {
    if (name.includes('.')) return KNOWN.has(name) ? name : undefined;
    const imported = outline.imports.find((i) => i.endsWith(`.${name}`));
    if (imported) return KNOWN.has(imported) ? imported : undefined;
    return [...wildcards, packageName].map((p) => `${p}.${name}`).find((n) => KNOWN.has(n));
  };
  const typeName = typeQualifier(outline);

  const annotations: { name: string; args: string | undefined }[] = [];
  let lastAnnotationEnd = headerStart;
  for (let i = code.indexOf('@', headerStart); i >= 0 && i < keyword; i = code.indexOf('@', i + 1)) {
    const match = /^@\s*([\w.]+)\s*/.exec(code.slice(i, keyword));
    if (!match) continue;
    let end = i + match[0].length;
    let args: string | undefined;
    if (code[end] === '(') {
      const close = closingParen(code, end);
      args = withStrings.slice(end + 1, close);
      end = close + 1;
    }
    lastAnnotationEnd = end;
    const name = annotationName(match[1]!);
    if (name) annotations.push({ name, args });
    i = end - 1;
  }
  const stereotype = annotations.find((a) => a.name in STEREOTYPES);
  const args = (name: string) => annotations.filter((a) => a.name === name).map((a) => a.args ?? '');
  const body = code.indexOf('{', nameStart);

  const configuration: JavaConfigurationInfo = {
    beanMethods: body < 0 ? [] : beanMethods(code, withStrings, body, lines, (n) => annotationName(n) === BEAN, typeName, (n) => annotationName(n) === PRIMARY),
    importResources: args(IMPORT_RESOURCE).flatMap(literals),
    componentScans: args(COMPONENT_SCAN).map((a) => scanPackages(a, typeName, packageName)),
    imports: args(IMPORT).flatMap((a) => classLiterals(a).flatMap((c) => typeName(c) ?? [])),
  };
  const isConfiguration =
    stereotype?.name === CONFIGURATION ||
    configuration.beanMethods.length > 0 ||
    configuration.importResources.length > 0 ||
    configuration.componentScans.length > 0 ||
    configuration.imports.length > 0;
  if (!stereotype && !isConfiguration) return null;

  const info: JavaClassInfo = {
    className: outline.qualifiedName,
    abstract: /\babstract\b/.test(code.slice(lastAnnotationEnd, keyword)),
    supertypes: supertypesOf(code.slice(nameStart + type.name.length, body < 0 ? undefined : body)).flatMap((s) => typeName(s) ?? []),
    nameRange: type.nameRange,
  };
  if (stereotype) {
    info.annotation = stereotype.name;
    const name = beanName(stereotype.name, stereotype.args, type.name);
    if (name !== undefined) info.name = name;
    if (annotations.some((a) => a.name === PRIMARY)) info.primary = true;
  }
  if (isConfiguration) info.configuration = configuration;
  return info;
}

/** The @Bean methods directly in the class body that starts at `body`. */
function beanMethods(
  code: string,
  withStrings: string,
  body: number,
  lines: LineIndex,
  isBean: (name: string) => boolean,
  typeName: (name: string) => string | undefined,
  isPrimary: (name: string) => boolean,
): JavaBeanMethod[] {
  if (!/@\s*[\w.]*Bean\b/.test(code)) return [];
  const methods: JavaBeanMethod[] = [];
  let depth = 0;
  for (let i = body; i < code.length; i++) {
    const c = code[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    if (c !== '@' || depth !== 1) continue;
    const match = /^@\s*([\w.]+)\s*/.exec(code.slice(i, i + 200));
    if (!match || !isBean(match[1]!)) continue;
    // The annotations before @Bean: from the end of the member before it.
    const before = code.slice(Math.max(code.lastIndexOf(';', i), code.lastIndexOf('}', i), code.lastIndexOf('{', i)) + 1, i);
    let isPrimaryMethod = [...before.matchAll(/@\s*([\w.]+)/g)].some((m) => isPrimary(m[1]!));
    let j = i + match[0].length;
    let args: string | undefined;
    if (code[j] === '(') {
      const close = closingParen(code, j);
      args = withStrings.slice(j + 1, close);
      j = close + 1;
    }
    i = j - 1;
    // Other annotations (@Scope, @Primary, …) may come before the declaration.
    for (;;) {
      while (/\s/.test(code[j] ?? '')) j++;
      const other = code[j] === '@' ? /^@\s*([\w.]+)\s*/.exec(code.slice(j, j + 200)) : null;
      if (!other) break;
      if (isPrimary(other[1]!)) isPrimaryMethod = true;
      j += other[0].length;
      if (code[j] === '(') j = closingParen(code, j) + 1;
    }
    const declaration = /^((?:(?:public|protected|private|static|final|synchronized)\s+)*)((?:<[^()]*?>\s*)?[\w$.<>[\],?\s]+?)\s+([\w$]+)\s*\(/.exec(code.slice(j, j + 400));
    if (!declaration) continue;
    const method = declaration[3]!;
    const methodStart = j + declaration[0].search(new RegExp(`${method.replace(/\$/g, '\\$')}\\s*\\($`));
    const returnType = stripTypeArguments(declaration[2]!).replace(/^<[^>]*>\s*/, '');
    const bean: JavaBeanMethod = { method, names: beanMethodNames(args), nameRange: lines.range({ start: methodStart, end: methodStart + method.length }) };
    const className = typeName(returnType);
    if (className) bean.className = className;
    if (isPrimaryMethod) bean.primary = true;
    methods.push(bean);
  }
  return methods;
}

function stripTypeArguments(type: string): string {
  let plain = type;
  for (let previous = ''; previous !== plain; ) {
    previous = plain;
    plain = plain.replace(/<[^<>]*>/g, '');
  }
  return plain.trim();
}

/** String literals in annotation arguments. */
function literals(text: string | undefined): string[] {
  return [...(text ?? '').matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1]!);
}

/** `X.class` names in annotation arguments. */
function classLiterals(text: string): string[] {
  return [...text.matchAll(/([\w$.]+)\s*\.\s*class\b/g)].map((m) => m[1]!);
}

/** The value of one annotation attribute: a literal, or an array of them. */
function attributeValue(text: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*=\\s*(\\{[^}]*\\}|"(?:[^"\\\\]|\\\\.)*"|[\\w$.]+\\s*\\.\\s*class)`).exec(text)?.[1];
}

/** The value given without a name: `@X("a")` or `@X({"a", "b"})`. */
function bareValue(text: string): string | undefined {
  return /^\s*\w+\s*=/.test(text) ? undefined : /^\s*(\{[^}]*\}|"(?:[^"\\]|\\.)*")/.exec(text)?.[1];
}

function beanMethodNames(args: string | undefined): string[] {
  const text = args?.trim() ?? '';
  if (!text) return [];
  return literals(attributeValue(text, 'name') ?? attributeValue(text, 'value') ?? bareValue(text)).filter(Boolean);
}

function scanPackages(args: string, typeName: (name: string) => string | undefined, ownPackage: string): string[] {
  const text = args.trim();
  const packages = [...literals(bareValue(text)), ...literals(attributeValue(text, 'value')), ...literals(attributeValue(text, 'basePackages'))]
    .flatMap((p) => p.split(/[,;\s]+/))
    .filter(Boolean);
  const classes = classLiterals(attributeValue(text, 'basePackageClasses') ?? '').flatMap((c) => typeName(c) ?? []);
  packages.push(...classes.map((c) => c.slice(0, c.lastIndexOf('.'))));
  return packages.length ? packages : [ownPackage];
}

/** Index of the parenthesis closing the one at `open`. */
function closingParen(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')' && --depth === 0) return i;
  }
  return code.length;
}

/** The bean name a stereotype gives; undefined when it's an expression this can't read. */
function beanName(annotation: string, args: string | undefined, simpleName: string): string | undefined {
  const fallback = defaultBeanName(simpleName);
  const text = args?.trim() ?? '';
  if (!text) return fallback;
  // For advices, value is the base packages; the bean name is `name`.
  const isAdvice = annotation === CONTROLLER_ADVICE || STEREOTYPES[annotation]!.includes(CONTROLLER_ADVICE);
  const attribute = isAdvice ? 'name' : 'value';
  const named = new RegExp(`\\b${attribute}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*"|[^,]+)`).exec(text);
  const literal = /^"((?:[^"\\]|\\.)*)"$/;
  if (named) {
    const value = literal.exec(named[1]!.trim());
    return value ? value[1] || fallback : undefined;
  }
  if (isAdvice || text.includes('=')) return fallback;
  const value = literal.exec(text);
  return value ? value[1] || fallback : undefined;
}

/** Spring's default: the simple name with its first letter lowercased, unless the first two are capitals. */
export function defaultBeanName(simpleName: string): string {
  const upper = (c: string | undefined) => c !== undefined && c !== c.toLowerCase();
  if (upper(simpleName[0]) && upper(simpleName[1])) return simpleName;
  return simpleName.charAt(0).toLowerCase() + simpleName.slice(1);
}

/** Simple or qualified names after extends and implements, without type arguments. */
function supertypesOf(header: string): string[] {
  const plain = stripTypeArguments(header);
  const names: string[] = [];
  for (const m of plain.matchAll(/\b(extends|implements)\s+([\w.\s,]+?)(?=\bimplements\b|\bpermits\b|$)/g)) {
    names.push(...m[2]!.split(',').map((s) => s.trim()).filter(Boolean));
  }
  return names;
}

/** Whether a filter matches a component; undefined for filter types this can't evaluate. */
function filterMatches(filter: SpringScanFilter, component: JavaComponent): boolean | undefined {
  switch (filter.type) {
    case 'annotation':
      return component.annotation === filter.expression || (STEREOTYPES[component.annotation] ?? []).includes(filter.expression);
    case 'regex':
      try {
        return new RegExp(`^(?:${filter.expression})$`).test(component.className);
      } catch {
        return undefined;
      }
    case 'assignable':
      return component.className === filter.expression || component.supertypes.includes(filter.expression);
    default:
      return undefined;
  }
}

/** Whether the scan registers the component, with its filters. */
export function scanIncludes(scan: SpringScan, component: JavaComponent): boolean {
  const included = scan.useDefaultFilters || scan.includes.some((f) => filterMatches(f, component) === true);
  return included && !scan.excludes.some((f) => filterMatches(f, component) === true);
}
