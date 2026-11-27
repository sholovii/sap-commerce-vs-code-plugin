// Where code reads a configuration property, found without a Java parser:
//
// - Java: `Config.getParameter("…")` and Config's typed getters (`getString`, `getBoolean`,
//   `getInt`, `getLong`, `getDouble`, `getChar`), `getConfiguration().getString("…")` and the
//   other getters of Commons Configuration, and `@Value("${…}")`. The key is a string literal,
//   or a `static final String` constant of the same class (by name, or as `ThisClass.NAME`);
//   any other expression isn't followed.
// - Spring XML: `${…}` placeholders outside comments.
// - ImpEx: `$config-…`.
//
// A read has a default when the call has a second argument or the placeholder a `:default`.
import { tokenizeJava } from '../flexibleSearch/javaQueries';
import type { Span } from '../impex/parser';

export interface PropertyUse {
  key: string;
  /** Where the key is in the text: inside the quotes, or the constant's name. */
  span: Span;
  hasDefault: boolean;
  /** Through a constant of the class: the constant's name. */
  constant?: string;
}

const CONFIG_METHODS = new Set(['getParameter', 'getString', 'getBoolean', 'getInt', 'getLong', 'getDouble', 'getChar']);
const CONFIGURATION_METHODS = new Set([
  'getString',
  'getBoolean',
  'getInt',
  'getInteger',
  'getLong',
  'getDouble',
  'getFloat',
  'getShort',
  'getByte',
  'getBigDecimal',
  'getBigInteger',
  'getList',
  'getStringArray',
  'getProperty',
]);

type Token = ReturnType<typeof tokenizeJava>[number];

/** The property reads of a Java file. */
export function javaPropertyUses(text: string): PropertyUse[] {
  // Most files read none: skip the tokenizer for them.
  if (!/\bConfig\s*\.|getConfiguration\s*\(|@Value\b/.test(text)) return [];
  const tokens = tokenizeJava(text);
  const constants = classConstants(tokens);
  const className = classNameOf(tokens);
  const uses: PropertyUse[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    let callOpen: number | undefined;
    // Config.getParameter(
    if (t.kind === 'word' && t.text === 'Config' && tokens[i + 1]?.text === '.' && CONFIG_METHODS.has(tokens[i + 2]?.text ?? '') && tokens[i + 3]?.text === '(') callOpen = i + 3;
    // getConfiguration().getString(
    else if (
      t.kind === 'word' &&
      t.text === 'getConfiguration' &&
      tokens[i + 1]?.text === '(' &&
      tokens[i + 2]?.text === ')' &&
      tokens[i + 3]?.text === '.' &&
      CONFIGURATION_METHODS.has(tokens[i + 4]?.text ?? '') &&
      tokens[i + 5]?.text === '('
    )
      callOpen = i + 5;
    // @Value("${…}") or @Value(value = "${…}")
    else if (t.text === '@' && tokens[i + 1]?.text === 'Value' && tokens[i + 2]?.text === '(') {
      let j = i + 3;
      if (tokens[j]?.text === 'value' && tokens[j + 1]?.text === '=') j += 2;
      uses.push(...valueAnnotation(tokens, j, constants, className));
      continue;
    }
    if (callOpen === undefined) continue;
    const args = callArguments(tokens, callOpen);
    const first = args[0];
    if (!first) continue;
    const hasDefault = args.length > 1;
    const only = first.length === 1 ? first[0]! : undefined;
    if (only?.kind === 'string') {
      uses.push({ key: literalText(only), span: { start: only.start + 1, end: only.end - 1 }, hasDefault });
      continue;
    }
    // NAME, or ThisClass.NAME
    const name = only?.kind === 'word' ? only : first.length === 3 && first[0]!.text === className && first[1]!.text === '.' && first[2]!.kind === 'word' ? first[2]! : undefined;
    const value = name && constants.get(name.text);
    if (name && value !== undefined) uses.push({ key: value, span: { start: name.start, end: name.end }, hasDefault, constant: name.text });
  }
  return uses;
}

/** The `${…}` placeholders of a Spring XML file, outside comments. */
export function springPropertyUses(text: string): PropertyUse[] {
  const code = text.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ' '));
  return placeholders(code, 0);
}

/** The `$config-…` macros of an ImpEx file, outside comment lines. */
export function impexPropertyUses(text: string): PropertyUse[] {
  const uses: PropertyUse[] = [];
  for (const m of text.matchAll(/\$config-([\w.-]+)/g)) {
    const lineStart = text.lastIndexOf('\n', m.index) + 1;
    if (text.slice(lineStart, m.index).trimStart().startsWith('#')) continue;
    const start = m.index + '$config-'.length;
    uses.push({ key: m[1]!, span: { start, end: start + m[1]!.length }, hasDefault: false });
  }
  return uses;
}

/**
 * The placeholders of `@Value(…)`'s argument from `start`: literals and constants of the class
 * joined with `+` (`"${" + URL_KEY + ":}"`). A key inside a literal is located there; one that
 * comes from a constant, on the constant's name.
 */
function valueAnnotation(tokens: Token[], start: number, constants: Map<string, string>, className: string | undefined): PropertyUse[] {
  const parts: { text: string; token: Token; literal: boolean }[] = [];
  for (let j = start; ; ) {
    const t = tokens[j];
    if (t?.kind === 'string') {
      parts.push({ text: literalText(t), token: t, literal: true });
      j++;
    } else if (t?.kind === 'word') {
      const qualified = t.text === className && tokens[j + 1]?.text === '.' && tokens[j + 2]?.kind === 'word';
      const name = qualified ? tokens[j + 2]! : t;
      const value = constants.get(name.text);
      if (value === undefined) return [];
      parts.push({ text: value, token: name, literal: false });
      j += qualified ? 3 : 1;
    } else return [];
    if (tokens[j]?.text === ')') break;
    if (tokens[j]?.text !== '+') return [];
    j++;
  }
  if (parts.length === 1 && parts[0]!.literal) return placeholders(parts[0]!.token.text, parts[0]!.token.start);
  const text = parts.map((p) => p.text).join('');
  const partAt = (offset: number) => {
    let at = 0;
    for (const part of parts) {
      if (offset < at + part.text.length) return { part, inside: offset - at };
      at += part.text.length;
    }
    return undefined;
  };
  return placeholders(text, 0).flatMap((use) => {
    const found = partAt(use.span.start);
    if (!found) return [];
    const { part, inside } = found;
    if (part.literal && inside + use.key.length <= part.text.length) {
      // +1 for the opening quote; escapes in keys are rare enough not to be mapped.
      const at = part.token.start + 1 + inside;
      return [{ ...use, span: { start: at, end: at + use.key.length } }];
    }
    return [{ ...use, span: { start: part.token.start, end: part.token.end }, ...(part.literal ? {} : { constant: part.token.text }) }];
  });
}

/** `${key}` and `${key:default}` in a text, at `offset` in the file. Nested placeholders in a default count as uses too. */
function placeholders(text: string, offset: number): PropertyUse[] {
  const uses: PropertyUse[] = [];
  for (const m of text.matchAll(/\$\{([^}:\s$"'<>]+)(:?)/g)) {
    const start = offset + m.index + 2;
    uses.push({ key: m[1]!, span: { start, end: start + m[1]!.length }, hasDefault: m[2] === ':' });
  }
  return uses;
}

/** The arguments of the call whose `(` is at `open`, each as its tokens. */
function callArguments(tokens: Token[], open: number): Token[][] {
  const args: Token[][] = [[]];
  let depth = 0;
  for (let i = open + 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.text === '(' || t.text === '[' || t.text === '{') depth++;
    else if (t.text === ')' || t.text === ']' || t.text === '}') {
      if (depth === 0) return args[0]!.length ? args : [];
      depth--;
    } else if (t.text === ',' && depth === 0) {
      args.push([]);
      continue;
    } else if (t.text === ';' && depth === 0) return [];
    args.at(-1)!.push(t);
  }
  return [];
}

/**
 * The declarations of the constants a Java file reads properties through: the literal of
 * `static final String URL_KEY = "shop.url";` when `Config.getParameter(URL_KEY)` is in the file.
 * For navigation from the declaration; the reads themselves are in javaPropertyUses.
 */
export function javaPropertyConstants(text: string): PropertyUse[] {
  const read = new Map<string, boolean>();
  for (const use of javaPropertyUses(text)) if (use.constant) read.set(use.constant, (read.get(use.constant) ?? false) || use.hasDefault);
  if (!read.size) return [];
  const result: PropertyUse[] = [];
  for (const [name, literal] of classConstantTokens(tokenizeJava(text))) {
    if (!read.has(name)) continue;
    result.push({ key: literalText(literal), span: { start: literal.start + 1, end: literal.end - 1 }, hasDefault: read.get(name)!, constant: name });
  }
  return result;
}

/** `static final String NAME = "…";` (in either order of the modifiers) of the file. */
function classConstants(tokens: Token[]): Map<string, string> {
  return new Map([...classConstantTokens(tokens)].map(([name, literal]) => [name, literalText(literal)]));
}

function classConstantTokens(tokens: Token[]): Map<string, Token> {
  const constants = new Map<string, Token>();
  for (let i = 0; i + 4 < tokens.length; i++) {
    const [type, name, equals, literal, end] = [tokens[i]!, tokens[i + 1]!, tokens[i + 2]!, tokens[i + 3]!, tokens[i + 4]!];
    if (type.text !== 'String' || name.kind !== 'word' || equals.text !== '=' || literal.kind !== 'string' || end.text !== ';') continue;
    const modifiers = tokens.slice(Math.max(0, i - 4), i).map((t) => t.text);
    if (modifiers.includes('static') && modifiers.includes('final')) constants.set(name.text, literal);
  }
  return constants;
}

/** The first class, interface or enum the file declares. */
function classNameOf(tokens: Token[]): string | undefined {
  const at = tokens.findIndex((t, i) => ['class', 'interface', 'enum', 'record'].includes(t.text) && tokens[i + 1]?.kind === 'word' && tokens[i - 1]?.text !== '.');
  return at < 0 ? undefined : tokens[at + 1]!.text;
}

/** A string literal's content, with the common escapes. */
function literalText(token: Token): string {
  const raw = token.text.length > 1 && token.text.endsWith('"') ? token.text.slice(1, -1) : token.text.slice(1);
  return raw.replace(/\\(.)/g, (_m, c: string) => ({ n: '\n', t: '\t', r: '\r' })[c] ?? c);
}
