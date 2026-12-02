// The fields and setters of a Java file that Spring injects: @Resource, @Autowired and @Inject on
// a member of a class body, with the name Spring looks the bean up by. Read on its own, not by
// parseJavaOutline, which reads every Java file when a project loads; this one runs for the file
// a code lens is asked for.
//
// The rules, read in Spring 6.2.19 (the version SAP Commerce 2211 ships):
// - CommonAnnotationBeanPostProcessor.ResourceElement (and LegacyResourceElement for
//   javax.annotation.Resource): the name is the annotation's `name`; without one, the field's
//   name, or for a method `setX…` the property (`StringUtils.uncapitalizeAsProperty`), for any
//   other method its name. autowireResource looks that name up and takes its bean; only when the
//   name is the default one and no bean has it does it resolve by type. A static member or a
//   method without exactly one parameter is refused.
// - AutowiredAnnotationBeanPostProcessor (@Autowired, jakarta/javax.inject.Inject): static members
//   are skipped. DefaultListableBeanFactory.doResolveDependency first takes the bean named as the
//   dependency (the field, or the method's parameter: `-parameters` is on in the platform's
//   build) when it is of the type, a candidate (its qualifier matches) and no other bean of the
//   type is primary; else the qualifier's value (getSuggestedName); else among the beans of the
//   type determineAutowireCandidate picks the primary one, then the one named as the dependency.
import { LineIndex, type Range } from '../text';
import { javaCode } from './javaOutline';

export type InjectionAnnotation = 'Resource' | 'Autowired' | 'Inject';

export interface JavaInjection {
  annotation: InjectionAnnotation;
  member: 'field' | 'setter';
  /** The field's or the method's name. */
  memberName: string;
  memberRange: Range;
  /** The injection annotation, from `@` to the end of its name. */
  annotationRange: Range;
  /** `@Resource(name = "x")`. */
  resourceName?: string;
  /** `@Qualifier("x")` on the member. */
  qualifier?: string;
  /** A setter's one parameter. */
  parameterName?: string;
  /** The field's or the parameter's type as written, without type arguments or array brackets (`java.util.List`, `WarrantyService`). */
  type: string;
  /** Written with type arguments or as an array. */
  generic: boolean;
  array: boolean;
}

const INJECTION = /@((?:[\p{L}_$][\p{L}\p{N}_$]*\s*\.\s*)*)(Resource|Autowired|Inject)(?![\p{L}\p{N}_$])/gu;
const QUALIFIED: Record<InjectionAnnotation, string[]> = {
  Resource: ['jakarta.annotation.', 'javax.annotation.'],
  Autowired: ['org.springframework.beans.factory.annotation.'],
  Inject: ['jakarta.inject.', 'javax.inject.'],
};
const MODIFIERS = new Set(['public', 'protected', 'private', 'static', 'final', 'transient', 'volatile', 'synchronized', 'abstract', 'native', 'strictfp', 'default']);
const TYPE_KEYWORD = /(?<![\p{L}\p{N}_$.])(?:class|interface|enum|record)\s+[\p{L}_$]/u;
const IDENTIFIER = /[\p{L}_$][\p{L}\p{N}_$]*/uy;

/** The injected fields and setters (one parameter) of a Java file. */
export function parseJavaInjections(text: string, prepared?: { withStrings: string; code: string }): JavaInjection[] {
  if (!/@(?:Resource|Autowired|Inject)\b|\.(?:Resource|Autowired|Inject)\b/.test(text)) return [];
  const { withStrings, code } = prepared ?? javaCode(text);
  const lines = new LineIndex(text);
  const range = (start: number, end: number) => lines.range({ start, end });
  const typeBodies = typeBodyDepths(code);
  const found: JavaInjection[] = [];

  for (const m of code.matchAll(INJECTION)) {
    const annotation = m[2] as InjectionAnnotation;
    const qualifier = m[1]!.replace(/\s+/g, '');
    if (qualifier && !QUALIFIED[annotation].includes(qualifier)) continue;
    if (!typeBodies.inTypeBody(m.index)) continue;
    const declaration = readDeclaration(code, withStrings, m.index);
    if (!declaration || declaration.static) continue;
    const resourceName = annotation === 'Resource' ? attribute(withStrings, m.index + m[0].length, 'name') : undefined;
    const base = {
      annotation,
      memberName: declaration.name,
      memberRange: range(declaration.nameStart, declaration.nameStart + declaration.name.length),
      annotationRange: range(m.index, m.index + m[0].length),
      ...(resourceName !== undefined ? { resourceName } : {}),
      ...(declaration.qualifier !== undefined ? { qualifier: declaration.qualifier } : {}),
    };
    if (declaration.kind === 'field') {
      found.push({ ...base, member: 'field', ...declaration.type });
    } else if (declaration.parameter) {
      found.push({
        ...base,
        member: 'setter',
        parameterName: declaration.parameter.name,
        ...declaration.parameter.type,
      });
    }
  }
  return found;
}

/**
 * The name Spring looks the bean up by: for @Resource the annotation's name, else the field's, else
 * the setter's property; for @Autowired and @Inject the qualifier's value, else the field's or the
 * parameter's name (the bean of that name wins among those of the type).
 */
export function injectedBeanName(injection: JavaInjection): string | undefined {
  if (injection.annotation === 'Resource') {
    if (injection.resourceName) return injection.resourceName;
    if (injection.member === 'field') return injection.memberName;
    const name = injection.memberName;
    return name.startsWith('set') && name.length > 3 ? uncapitalizeAsProperty(name.slice(3)) : name;
  }
  if (injection.qualifier) return injection.qualifier;
  return injection.member === 'field' ? injection.memberName : injection.parameterName;
}

/** As Spring's StringUtils.uncapitalizeAsProperty: `WarrantyService` → `warrantyService`, `URLService` stays. */
export function uncapitalizeAsProperty(name: string): string {
  if (!name || (name.length > 1 && isUpper(name[0]!) && isUpper(name[1]!))) return name;
  return name[0]!.toLowerCase() + name.slice(1);
}

const isUpper = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();

/** Whether an offset is directly in the body of a class, interface, enum or record (not in a method, initializer or anonymous class). */
function typeBodyDepths(code: string): { inTypeBody(offset: number): boolean } {
  // Each brace with whether it opens a type body; looked up in order, as the annotations come in order.
  const stack: boolean[] = [];
  let position = 0;
  let statementStart = 0;
  return {
    inTypeBody(offset: number): boolean {
      for (; position < offset; position++) {
        const c = code[position];
        if (c === '{') {
          stack.push(TYPE_KEYWORD.test(code.slice(statementStart, position)));
          statementStart = position + 1;
        } else if (c === '}') {
          stack.pop();
          statementStart = position + 1;
        } else if (c === ';') {
          statementStart = position + 1;
        }
      }
      return stack.at(-1) === true;
    },
  };
}

interface Declaration {
  kind: 'field' | 'method';
  name: string;
  nameStart: number;
  static: boolean;
  qualifier?: string;
  type: TypeText;
  /** A method's only parameter; undefined when it has none or several. */
  parameter?: { name: string; type: TypeText };
}

interface TypeText {
  type: string;
  generic: boolean;
  array: boolean;
}

/** The member the annotation at `start` is on: its other annotations and modifiers skipped. */
function readDeclaration(code: string, withStrings: string, start: number): Declaration | undefined {
  let i = start;
  let isStatic = false;
  let qualifier: string | undefined;
  for (;;) {
    i = skipSpace(code, i);
    if (code[i] === '@') {
      const name = readQualifiedName(code, skipSpace(code, i + 1));
      if (!name || name.text === 'interface') return undefined;
      let end = skipSpace(code, name.end);
      if (code[end] === '(') end = skipBalanced(code, end, '(', ')');
      if (name.text === 'Qualifier' || name.text.endsWith('.Qualifier')) qualifier = attribute(withStrings, name.end, 'value');
      i = end;
      continue;
    }
    const word = readIdentifier(code, i);
    if (word && MODIFIERS.has(word.text)) {
      if (word.text === 'static') isStatic = true;
      i = word.end;
      continue;
    }
    break;
  }
  // A generic method's type parameters.
  if (code[i] === '<') i = skipSpace(code, skipBalanced(code, i, '<', '>'));
  const type = readType(code, i);
  if (!type) return undefined;
  i = skipSpace(code, type.end);
  // A constructor: its name is followed by its parameters at once.
  if (code[i] === '(') return undefined;
  const name = readIdentifier(code, i);
  if (!name) return undefined;
  const after = skipSpace(code, name.end);
  const base = {
    name: name.text,
    nameStart: name.start,
    static: isStatic,
    ...(qualifier !== undefined ? { qualifier } : {}),
    type: type.text,
  };
  if (code[after] === '(') {
    const close = skipBalanced(code, after, '(', ')');
    const parameters = splitTopLevel(code.slice(after + 1, close - 1));
    const parameter = parameters.length === 1 ? readParameter(parameters[0]!) : undefined;
    return { kind: 'method', ...base, ...(parameter ? { parameter } : {}) };
  }
  if (code[after] === '[') return { kind: 'field', ...base, type: { ...type.text, array: true } };
  if (code[after] === '=' || code[after] === ';' || code[after] === ',') return { kind: 'field', ...base };
  return undefined;
}

/** A parameter: `final @Nonnull Map<String, X> name`. */
function readParameter(text: string): { name: string; type: TypeText } | undefined {
  let i = 0;
  for (;;) {
    i = skipSpace(text, i);
    if (text[i] === '@') {
      const name = readQualifiedName(text, skipSpace(text, i + 1));
      if (!name) return undefined;
      i = skipSpace(text, name.end);
      if (text[i] === '(') i = skipBalanced(text, i, '(', ')');
      continue;
    }
    const word = readIdentifier(text, i);
    if (word?.text === 'final') {
      i = word.end;
      continue;
    }
    break;
  }
  const type = readType(text, i);
  if (!type) return undefined;
  const name = readIdentifier(text, skipSpace(text, type.end));
  return name && !text.slice(name.end).trim() ? { name: name.text, type: type.text } : undefined;
}

/** A type: a dotted name, type arguments, array brackets (or `...`). */
function readType(code: string, start: number): { text: TypeText; end: number } | undefined {
  const name = readQualifiedName(code, start);
  if (!name || MODIFIERS.has(name.text)) return undefined;
  let i = name.end;
  let generic = false;
  let array = false;
  for (;;) {
    const next = skipSpace(code, i);
    if (code[next] === '<') {
      generic = true;
      i = skipBalanced(code, next, '<', '>');
    } else if (code[next] === '[' && code[skipSpace(code, next + 1)] === ']') {
      array = true;
      i = skipSpace(code, next + 1) + 1;
    } else if (code.startsWith('...', next)) {
      array = true;
      i = next + 3;
    } else {
      break;
    }
  }
  return { text: { type: name.text, generic, array }, end: i };
}

function readQualifiedName(code: string, start: number): { text: string; end: number } | undefined {
  const first = readIdentifier(code, start);
  if (!first) return undefined;
  const parts = [first.text];
  let end = first.end;
  for (;;) {
    const dot = skipSpace(code, end);
    if (code[dot] !== '.' || code.startsWith('...', dot)) break;
    const next = readIdentifier(code, skipSpace(code, dot + 1));
    if (!next) break;
    parts.push(next.text);
    end = next.end;
  }
  return { text: parts.join('.'), end };
}

function readIdentifier(code: string, start: number): { text: string; start: number; end: number } | undefined {
  IDENTIFIER.lastIndex = start;
  const m = IDENTIFIER.exec(code);
  return m ? { text: m[0], start, end: start + m[0].length } : undefined;
}

function skipSpace(code: string, i: number): number {
  while (i < code.length && /\s/.test(code[i]!)) i++;
  return i;
}

/** The index after the bracket that closes the one at `start`. */
function skipBalanced(code: string, start: number, open: string, close: string): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    if (code[i] === open) depth++;
    else if (code[i] === close && --depth === 0) return i + 1;
  }
  return code.length;
}

/** Splits a parameter list at the commas outside type arguments and annotation arguments. */
function splitTopLevel(text: string): string[] {
  if (!text.trim()) return [];
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '<' || c === '(') depth++;
    else if (c === '>' || c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/**
 * A string attribute of the annotation whose name ends at `from`: `name = "x"`, or for `value` also
 * the bare string `("x")`. Read in the text with strings kept.
 */
function attribute(withStrings: string, from: number, key: 'name' | 'value'): string | undefined {
  const open = skipSpace(withStrings, from);
  if (withStrings[open] !== '(') return undefined;
  const close = skipBalancedStrings(withStrings, open);
  const args = withStrings.slice(open + 1, close - 1);
  const named = new RegExp(`(?:^|[,\\s(])${key}\\s*=\\s*"((?:[^"\\\\\\n]|\\\\.)*)"`).exec(args);
  if (named) return named[1];
  if (key === 'value') return /^\s*"((?:[^"\\\n]|\\.)*)"\s*$/.exec(args)?.[1];
  return undefined;
}

/** skipBalanced for parentheses in text that still has its strings: parentheses inside a string don't count. */
function skipBalancedStrings(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"' && text[i] !== '\n'; i++) if (text[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return text.length;
}
