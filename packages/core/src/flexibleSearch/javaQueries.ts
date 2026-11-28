// FlexibleSearch and Polyglot queries in Java code: string literals and text blocks joined with
// `+`, to each other and to constants such as `ProductModel._TYPECODE`, `ProductModel.CODE` or a
// constant of the same file. The query text is rebuilt with what the constants stand for, and
// every character remembers where in the Java text it came from, so problems, completion and
// navigation map back. What can't be resolved (a variable, a method call) becomes a placeholder
// name, and the query is marked incomplete.
import type { Span } from '../impex/parser';
import type { TypeIndex } from '../typeSystem/typeIndex';
import { parseFlexibleSearch, type FxsDocument } from './parser';

export interface JavaToken {
  /** `interpolation` is a Groovy GString's `$name` or `${…}`, an operand of its own. */
  kind: 'string' | 'textBlock' | 'char' | 'word' | 'number' | 'punct' | 'interpolation';
  text: string;
  start: number;
  end: number;
  /** A literal's characters and the span each was written as, when the scanner read them already (Groovy). */
  content?: { text: string; sources: Span[] };
  /** An interpolation's expression, without `$`, braces and spaces. */
  expression?: string;
}

export interface JavaQuerySegment {
  kind: 'literal' | 'constant' | 'unknown';
  /** Where it is in the Java text: the literal with its quotes, or the expression. */
  javaSpan: Span;
  /** Where its text is in the query. */
  querySpan: Span;
  /** For constants and unknown parts: the Java expression. */
  expression?: string;
}

export interface JavaQuery {
  /** The rebuilt query. */
  text: string;
  doc: FxsDocument;
  segments: JavaQuerySegment[];
  /** Some parts couldn't be resolved, so the query isn't known whole. */
  incomplete: boolean;
  /** Java span of each query character. */
  sources: Span[];
  /** The whole expression in the Java text. */
  javaSpan: Span;
}

/** What a Java expression such as `ProductModel.CODE` stands for, if known. */
export type JavaConstantResolver = (expression: string) => string | undefined;

// --- Tokens -----------------------------------------------------------------------------

export function tokenizeJava(text: string): JavaToken[] {
  const tokens: JavaToken[] = [];
  const length = text.length;
  let i = 0;
  while (i < length) {
    const c = text[i]!;
    if (c === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? length : end;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? length : end + 2;
    } else if (c === '"' && text.startsWith('"""', i)) {
      let j = i + 3;
      for (; j < length; j++) {
        if (text[j] === '\\') j++;
        else if (text.startsWith('"""', j)) break;
      }
      const end = Math.min(j + 3, length);
      tokens.push({ kind: 'textBlock', text: text.slice(i, end), start: i, end });
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      for (; j < length && text[j] !== c && text[j] !== '\n'; j++) if (text[j] === '\\') j++;
      const end = Math.min(j + 1, length);
      tokens.push({ kind: c === '"' ? 'string' : 'char', text: text.slice(i, end), start: i, end });
      i = end;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < length && /[\w$]/.test(text[j]!)) j++;
      tokens.push({ kind: 'word', text: text.slice(i, j), start: i, end: j });
      i = j;
    } else if (/\d/.test(c)) {
      let j = i + 1;
      while (j < length && /[\w.]/.test(text[j]!)) j++;
      tokens.push({ kind: 'number', text: text.slice(i, j), start: i, end: j });
      i = j;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      const two = text.slice(i, i + 2);
      const n = ['++', '+=', '->', '::', '==', '!=', '&&', '||'].includes(two) ? 2 : 1;
      tokens.push({ kind: 'punct', text: text.slice(i, i + n), start: i, end: i + n });
      i += n;
    }
  }
  return tokens;
}

/** The characters of a literal's content and, for each, the Java span it was written as. */
function unescapeLiteral(token: JavaToken): { text: string; sources: Span[] } {
  if (token.content) return token.content;
  const raw = token.text;
  const block = token.kind === 'textBlock';
  // Skip the quotes; a text block starts after the line break that follows its """.
  const from = block ? raw.indexOf('\n', 3) + 1 || 3 : 1;
  const to = block ? Math.max(from, raw.length - 3) : raw.endsWith(raw[0]!) && raw.length > 1 ? raw.length - 1 : raw.length;
  let text = '';
  const sources: Span[] = [];
  const at = (start: number, end: number) => ({ start: token.start + start, end: token.start + end });
  for (let i = from; i < to; i++) {
    const c = raw[i]!;
    if (c !== '\\') {
      text += c;
      sources.push(at(i, i + 1));
      continue;
    }
    const next = raw[i + 1] ?? '';
    // \<line break> in a text block joins lines.
    if (block && (next === '\n' || next === '\r')) {
      i += next === '\r' && raw[i + 2] === '\n' ? 2 : 1;
      continue;
    }
    const escaped = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', s: ' ', '0': '\0' }[next] ?? next;
    if (next === 'u') {
      let j = i + 1;
      while (raw[j] === 'u') j++;
      const hex = raw.slice(j, j + 4);
      text += String.fromCharCode(Number.parseInt(hex, 16) || 0);
      sources.push(at(i, j + 4));
      i = j + 3;
      continue;
    }
    text += escaped;
    sources.push(at(i, i + 2));
    i++;
  }
  return { text, sources };
}

// --- Finding queries ----------------------------------------------------------------------

const LOOKS_LIKE_QUERY = (text: string) => (/\bselect\b/i.test(text) && /\bfrom\b/i.test(text) && text.includes('{')) || /^\s*get\s*\{/i.test(text);
const LOOKS_LIKE_QUERY_START = (text: string) => /\b(select|get)\b/i.test(text) && text.includes('{');
/** String.format and MessageFormat templates aren't queries yet, and regular expressions never are. */
const TEMPLATE = /%[sd]|\{\d+\}|\\[sSdDwWpb]/;

export interface FindJavaQueriesOptions {
  /** Also queries still being written: SELECT or GET and a brace. For completion. */
  partial?: boolean;
}

export function findJavaQueries(javaText: string, resolve: JavaConstantResolver, options: FindJavaQueriesOptions = {}): JavaQuery[] {
  return findQueriesInTokens(javaText, tokenizeJava(javaText), resolve, options);
}

/**
 * The queries of a text already split into tokens: Java's, or Groovy's, whose scanner gives
 * literals with their content and GString interpolations as operands of their own.
 */
export function findQueriesInTokens(javaText: string, tokens: JavaToken[], resolve: JavaConstantResolver, options: FindJavaQueriesOptions = {}): JavaQuery[] {
  const constants = fileConstants(tokens);
  // NAME, this.NAME and ThisClass.NAME are constants of this file.
  const classes = new Set(tokens.flatMap((t, k) => (['class', 'interface', 'enum'].includes(t.text) && tokens[k + 1]?.kind === 'word' ? [tokens[k + 1]!.text] : [])));
  const ownName = (expression: string) => {
    const parts = expression.split('.');
    if (parts.length === 1) return parts[0]!;
    return parts.length === 2 && (parts[0] === 'this' || classes.has(parts[0]!)) ? parts[1]! : undefined;
  };
  const resolveAll = (expression: string, seen = new Set<string>()): string | undefined => {
    const name = ownName(expression);
    const own = name === undefined ? undefined : constants.get(name);
    if (own && !seen.has(expression)) {
      seen.add(expression);
      return own.every((o) => o.kind !== 'expression' || resolveAll(o.text, seen) !== undefined)
        ? own.map((o) => (o.kind === 'expression' ? resolveAll(o.text, seen)! : o.text)).join('')
        : undefined;
    }
    return resolve(expression);
  };

  const candidates: { query: JavaQuery; constant?: string }[] = [];
  const used = new Set<number>();
  // Names joined with + or passed to append, format or concat, and variables that get +=.
  const joinedNames = new Set<string>();
  const appendedTo = new Set<string>();
  const mentions = new Map<string, number>();
  tokens.forEach((t, k) => {
    if (t.kind !== 'word') return;
    mentions.set(t.text, (mentions.get(t.text) ?? 0) + 1);
    const previous = tokens[k - 1]?.text;
    const next = tokens[k + 1]?.text;
    if (previous === '+' || next === '+' || (previous === '(' && ['append', 'format', 'concat'].includes(tokens[k - 2]?.text ?? ''))) joinedNames.add(t.text);
    if (next === '+=') appendedTo.add(t.text);
  });
  // StringBuilder first: its appends make one query.
  for (const builder of builders(tokens)) {
    for (const part of builder.parts) for (let k = part.start; k < part.end; k++) used.add(k);
    const query = buildQuery(javaText, tokens, { operands: builder.parts.flatMap((part) => argumentOperands(tokens, part)) }, resolveAll);
    // Appends in several statements may depend on conditions: the query isn't known whole.
    if (query && builder.statements > 1) query.incomplete = true;
    if (query) candidates.push({ query });
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if ((t.kind !== 'string' && t.kind !== 'textBlock') || used.has(i)) continue;
    const chain = chainAt(tokens, i);
    for (let k = chain.start; k < chain.end; k++) used.add(k);
    const query = buildQuery(javaText, tokens, chain, resolveAll);
    if (!query) continue;
    // `query += "…"`, and `query = "…"` for a variable that gets += later: pieces of a query.
    const before = tokens[chain.start - 1]?.text;
    const assigned = before === '=' && tokens[chain.start - 2]?.kind === 'word' ? tokens[chain.start - 2]!.text : undefined;
    if (before === '+=' || (assigned && appendedTo.has(assigned))) query.incomplete = true;
    candidates.push({ query, ...(assigned ? { constant: assigned } : {}) });
  }
  const queries: JavaQuery[] = [];
  for (const { query, constant } of candidates) {
    // A constant that other expressions build on is a piece of a query; so is one that just
    // stops ("SELECT … FROM {Product AS p ") and is passed on somewhere in the file.
    const stops = query.doc.errors.length > 0 && query.doc.errors.every((e) => e.message.startsWith('Missing'));
    if (constant && (joinedNames.has(constant) || (stops && (mentions.get(constant) ?? 0) > 1))) query.incomplete = true;
    const literalText = query.segments.filter((s) => s.kind === 'literal').map((s) => query.text.slice(s.querySpan.start, s.querySpan.end)).join(' ');
    const looks = options.partial ? LOOKS_LIKE_QUERY_START(query.text) : LOOKS_LIKE_QUERY(query.text);
    if (looks && !TEMPLATE.test(literalText)) queries.push(query);
  }
  return queries.sort((x, y) => x.javaSpan.start - y.javaSpan.start);
}

interface Builder {
  /** Argument token ranges of the constructor and the appends, in order. */
  parts: TokenRange[];
  /** How many statements the appends are spread over. */
  statements: number;
}

/**
 * StringBuilder and StringBuffer queries: `new StringBuilder(a).append(b)`, and `sb.append(c)`
 * statements on the same variable, from its declaration to the next one.
 */
function builders(tokens: JavaToken[]): Builder[] {
  const groups = new Map<string, { parts: TokenRange[]; first: number; last: number }>();
  const current = new Map<string, string>();
  const add = (key: string, part: TokenRange) => {
    const group = groups.get(key) ?? { parts: [], first: part.start, last: part.end };
    group.parts.push(part);
    group.last = part.end;
    groups.set(key, group);
  };
  /** Adds `.append(…)` calls following `from`; returns the token after them. */
  const appends = (key: string, from: number) => {
    let j = from;
    while (tokens[j]?.text === '.' && tokens[j + 1]?.text === 'append' && tokens[j + 2]?.text === '(') {
      const close = matchForward(tokens, j + 2);
      if (close > j + 3) add(key, { start: j + 3, end: close });
      j = close + 1;
    }
    return j;
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.text === 'new' && (tokens[i + 1]?.text === 'StringBuilder' || tokens[i + 1]?.text === 'StringBuffer') && tokens[i + 2]?.text === '(') {
      const variable = tokens[i - 1]?.text === '=' && tokens[i - 2]?.kind === 'word' ? tokens[i - 2]!.text : undefined;
      const key = variable ? `${variable}@${i}` : `new@${i}`;
      if (variable) current.set(variable, key);
      const close = matchForward(tokens, i + 2);
      if (close > i + 3) add(key, { start: i + 3, end: close });
      i = appends(key, close + 1) - 1;
    } else if (t.kind === 'word' && tokens[i + 1]?.text === '.' && tokens[i + 2]?.text === 'append' && tokens[i + 3]?.text === '(') {
      const qualified = tokens[i - 1]?.text === '.';
      if (qualified && tokens[i - 2]?.text !== 'this') continue;
      const key = current.get(t.text) ?? `${t.text}@?`;
      i = appends(key, i + 1) - 1;
    }
  }
  return [...groups.values()].map((g) => ({
    parts: g.parts,
    statements: 1 + tokens.filter((t, k) => k >= g.first && k < g.last && t.text === ';').length,
  }));
}

/** The operands of an argument: a + chain, or one unknown operand if it's anything else. */
function argumentOperands(tokens: JavaToken[], range: TokenRange): TokenRange[] {
  const operands: TokenRange[] = [];
  let j = range.start;
  for (;;) {
    const operand = operandForward(tokens, j);
    if (!operand || operand.end > range.end) return [range];
    operands.push(operand);
    if (operand.end === range.end) return operands;
    if (tokens[operand.end]?.text !== '+') return [range];
    j = operand.end + 1;
  }
}

/** `final String NAME = <literals and names joined with +>;` declarations of the file. */
function fileConstants(tokens: JavaToken[]): Map<string, { kind: 'literal' | 'expression'; text: string }[]> {
  const result = new Map<string, { kind: 'literal' | 'expression'; text: string }[]>();
  for (let i = 0; i + 3 < tokens.length; i++) {
    const [type, name, equals] = [tokens[i]!, tokens[i + 1]!, tokens[i + 2]!];
    if (type.text !== 'String' || name.kind !== 'word' || equals.text !== '=') continue;
    if (!tokens.slice(Math.max(0, i - 4), i).some((t) => t.text === 'final')) continue;
    const parts: { kind: 'literal' | 'expression'; text: string }[] = [];
    let j = i + 3;
    for (;;) {
      const operand = operandForward(tokens, j);
      if (!operand) break;
      const first = tokens[operand.start]!;
      if (operand.end - operand.start === 1 && (first.kind === 'string' || first.kind === 'textBlock')) parts.push({ kind: 'literal', text: unescapeLiteral(first).text });
      else if (first.kind === 'interpolation' && QUALIFIED_NAME.test(first.expression ?? '')) parts.push({ kind: 'expression', text: first.expression! });
      else if (isQualifiedName(tokens, operand)) parts.push({ kind: 'expression', text: tokens.slice(operand.start, operand.end).map((t) => t.text).join('') });
      else {
        parts.length = 0;
        break;
      }
      j = operand.end;
      if (tokens[j]?.text !== '+') break;
      j++;
    }
    if (parts.length && tokens[j]?.text === ';') result.set(name.text, parts);
  }
  return result;
}

interface TokenRange {
  start: number;
  end: number;
}

/** The `+` chain around the literal at `index`. */
function chainAt(tokens: JavaToken[], index: number): { start: number; end: number; operands: TokenRange[] } {
  const operands: TokenRange[] = [{ start: index, end: index + 1 }];
  // Backwards: NAME + "…", "…" + "…".
  while (tokens[operands[0]!.start - 1]?.text === '+') {
    const operand = operandBackward(tokens, operands[0]!.start - 2);
    if (!operand) break;
    operands.unshift(operand);
  }
  for (;;) {
    const last = operands.at(-1)!;
    if (tokens[last.end]?.text !== '+') break;
    const operand = operandForward(tokens, last.end + 1);
    if (!operand) break;
    operands.push(operand);
  }
  return { start: operands[0]!.start, end: operands.at(-1)!.end, operands };
}

function operandForward(tokens: JavaToken[], i: number): TokenRange | undefined {
  const t = tokens[i];
  if (!t) return undefined;
  if (t.kind === 'string' || t.kind === 'textBlock' || t.kind === 'char' || t.kind === 'number' || t.kind === 'interpolation') return { start: i, end: i + 1 };
  let j = i;
  if (t.text === '(') j = matchForward(tokens, j) + 1;
  else if (t.kind === 'word') {
    if (t.text === 'new') j++;
    j = nameForward(tokens, j);
  } else return undefined;
  // Calls and member access: a.b(c).d(e)
  for (;;) {
    if (tokens[j]?.text === '(') j = matchForward(tokens, j) + 1;
    else if (tokens[j]?.text === '.' && tokens[j + 1]?.kind === 'word') j = nameForward(tokens, j + 1);
    else break;
  }
  return j > i ? { start: i, end: j } : undefined;
}

function nameForward(tokens: JavaToken[], i: number): number {
  let j = i;
  if (tokens[j]?.kind !== 'word') return j;
  j++;
  while (tokens[j]?.text === '.' && tokens[j + 1]?.kind === 'word') j += 2;
  return j;
}

function operandBackward(tokens: JavaToken[], i: number): TokenRange | undefined {
  const t = tokens[i];
  if (!t) return undefined;
  if (t.kind === 'string' || t.kind === 'textBlock' || t.kind === 'char' || t.kind === 'number' || t.kind === 'interpolation') return { start: i, end: i + 1 };
  let j = i;
  for (;;) {
    const token = tokens[j];
    if (token?.text === ')') j = matchBackward(tokens, j) - 1;
    else if (token?.kind === 'word') {
      if (tokens[j - 1]?.text === '.' && (tokens[j - 2]?.kind === 'word' || tokens[j - 2]?.text === ')')) j -= 2;
      else break;
    } else return undefined;
    if (j < 0) return undefined;
  }
  return tokens[j]?.kind === 'word' ? { start: j, end: i + 1 } : undefined;
}

function matchForward(tokens: JavaToken[], open: number): number {
  let depth = 0;
  for (let j = open; j < tokens.length; j++) {
    if (tokens[j]!.text === '(') depth++;
    else if (tokens[j]!.text === ')' && --depth === 0) return j;
  }
  return tokens.length - 1;
}

function matchBackward(tokens: JavaToken[], close: number): number {
  let depth = 0;
  for (let j = close; j >= 0; j--) {
    if (tokens[j]!.text === ')') depth++;
    else if (tokens[j]!.text === '(' && --depth === 0) return j;
  }
  return 0;
}

const QUALIFIED_NAME = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

function isQualifiedName(tokens: JavaToken[], range: TokenRange): boolean {
  for (let k = range.start; k < range.end; k++) {
    const expected = (k - range.start) % 2 === 0 ? 'word' : '.';
    if (expected === 'word' ? tokens[k]!.kind !== 'word' : tokens[k]!.text !== '.') return false;
  }
  return true;
}

function buildQuery(javaText: string, tokens: JavaToken[], chain: { operands: TokenRange[] }, resolve: (expression: string) => string | undefined): JavaQuery | undefined {
  let text = '';
  const sources: Span[] = [];
  const segments: JavaQuerySegment[] = [];
  let incomplete = false;
  let unknown = 0;
  for (const operand of chain.operands) {
    const first = tokens[operand.start]!;
    const javaSpan = { start: first.start, end: tokens[operand.end - 1]!.end };
    const queryStart = text.length;
    if (operand.end - operand.start === 1 && first.kind !== 'word' && first.kind !== 'interpolation') {
      const literal = first.kind === 'number' ? { text: first.text, sources: [...first.text].map((_, k) => ({ start: first.start + k, end: first.start + k + 1 })) } : unescapeLiteral(first);
      text += literal.text;
      sources.push(...literal.sources);
      segments.push({ kind: 'literal', javaSpan, querySpan: { start: queryStart, end: text.length } });
      continue;
    }
    // A Groovy interpolation of a constant (`${ProductModel._TYPECODE}`) is resolved as the constant joined with + is.
    const interpolation = first.kind === 'interpolation' ? first.expression! : undefined;
    const expression = interpolation ?? javaText.slice(javaSpan.start, javaSpan.end).replace(/\s+/g, '');
    const value = (interpolation === undefined ? isQualifiedName(tokens, operand) : QUALIFIED_NAME.test(interpolation)) ? resolve(expression) : undefined;
    // Unknown parts become a name: a word the parser accepts as a type, attribute or value.
    const replacement = value ?? `__unknown${++unknown}`;
    if (value === undefined) incomplete = true;
    text += replacement;
    for (let k = 0; k < replacement.length; k++) sources.push(javaSpan);
    segments.push({ kind: value === undefined ? 'unknown' : 'constant', javaSpan, querySpan: { start: queryStart, end: text.length }, expression });
  }
  if (!segments.some((s) => s.kind === 'literal')) return undefined;
  const javaStart = segments[0]!.javaSpan.start;
  const javaEnd = segments.at(-1)!.javaSpan.end;
  return { text, doc: parseFlexibleSearch(text), segments, incomplete, sources, javaSpan: { start: javaStart, end: javaEnd } };
}

// --- Mapping ---------------------------------------------------------------------------

/** The Java span a query span came from. */
export function javaSpanOf(query: JavaQuery, span: Span): Span {
  const { sources } = query;
  if (!sources.length) return query.javaSpan;
  const start = span.start < sources.length ? sources[span.start]!.start : sources.at(-1)!.end;
  const end = span.end > span.start ? sources[Math.min(span.end, sources.length) - 1]!.end : start;
  return { start, end: Math.max(start, end) };
}

/** The query offset for a Java offset inside one of the query's literals. */
export function queryOffsetOf(query: JavaQuery, javaOffset: number): number | undefined {
  for (const segment of query.segments) {
    if (segment.kind !== 'literal') continue;
    const { querySpan } = segment;
    // Inside the quotes: from the first character to just before the closing quote.
    const contentStart = querySpan.end > querySpan.start ? query.sources[querySpan.start]!.start : segment.javaSpan.start + 1;
    const contentEnd = querySpan.end > querySpan.start ? query.sources[querySpan.end - 1]!.end : contentStart;
    if (javaOffset < contentStart || javaOffset > contentEnd) continue;
    for (let i = querySpan.start; i < querySpan.end; i++) if (query.sources[i]!.end > javaOffset) return i;
    return querySpan.end;
  }
  return undefined;
}

/** Whether a query span lies on literal text of the Java code (rather than on a constant). */
export function onLiteral(query: JavaQuery, span: Span): boolean {
  return query.segments.some((s) => s.kind === 'literal' && span.start < s.querySpan.end && span.end > s.querySpan.start);
}

export function onUnknown(query: JavaQuery, span: Span): boolean {
  return query.segments.some((s) => s.kind === 'unknown' && span.start < s.querySpan.end && span.end > s.querySpan.start);
}

// --- Model constants -----------------------------------------------------------------------

/**
 * Resolves the constants of generated Model classes: `ProductModel._TYPECODE` is the type
 * code, `ProductModel.CATALOGVERSION` the attribute qualifier (inherited ones too, so
 * `ProductModel.PK` works), and `…Constants.TC.PRODUCT` a type code.
 */
export function modelConstantResolver(types: TypeIndex): JavaConstantResolver {
  return (expression) => {
    const parts = expression.split('.');
    const constant = parts.at(-1)!;
    const owner = parts.at(-2);
    if (owner === 'TC') return types.all().find((t) => t.code.toUpperCase() === constant && t.kind !== 'atomic')?.code;
    // ProductModel.CODE, and the older Product.CODE and GeneratedProduct.CODE of the Jalo layer.
    const model = owner && (/^([A-Z][\w$]*)Model$/.exec(owner)?.[1] ?? /^(?:Generated)?([A-Z][\w$]*)$/.exec(owner)?.[1]);
    if (!model) return undefined;
    if (constant === '_TYPECODE') return types.get(model)?.code ?? model;
    const type = types.get(model);
    if (!type) return undefined;
    return types.attributesOf(type.code).find((a) => a.attribute.qualifier.toUpperCase() === constant)?.attribute.qualifier;
  };
}
