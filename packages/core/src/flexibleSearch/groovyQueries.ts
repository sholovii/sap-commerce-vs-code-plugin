// FlexibleSearch and Polyglot queries in Groovy scripts. The scanner here turns Groovy text into
// the tokens the Java query finder reads: each string literal comes with its characters already
// unescaped (and where each was written), and a GString's `$name` or `${…}` becomes an operand of
// its own between the literal parts, as a name joined with + is in Java. So joining, constants,
// StringBuilder appends, unknown parts and the mapping back to the text work as for Java.
//
// Strings: '…' and '''…''' don't interpolate; "…", """…""", slashy /…/ and dollar-slashy $/…/$
// do. A line break ends a statement where Groovy would end one, so appends spread over lines
// count as several statements, as Java's `;` does.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { Span } from '../impex/parser';
import { findQueriesInTokens, type FindJavaQueriesOptions, type JavaConstantResolver, type JavaQuery, type JavaToken } from './javaQueries';

type Piece = { kind: 'char'; text: string; source: Span } | { kind: 'interpolation'; expression: string; span: Span };

interface ScannedString {
  end: number;
  pieces: Piece[];
}

const IDENTIFIER_START = /[A-Za-z_]/;
const IDENTIFIER_PART = /[\w$]/;
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', s: ' ', '0': '\0' };
/** After these a line break doesn't end the statement: the expression goes on. */
const CONTINUES = new Set(['+', '-', '*', '/', '%', '=', '+=', '-=', '==', '!=', '&&', '||', '?', ':', '?:', '<<', '.', '?.', '*.', ',', '(', '[', '{', '->', '<', '>', '<=', '>=', '!', '&', '|', '^', '=~', '..', ';']);
/** After these a `/` starts a slashy string, not a division. */
const BEFORE_OPERAND = new Set(['return', 'case', 'in', 'assert', 'else', 'throw', 'new']);
const TWO_CHARS = ['++', '+=', '-=', '->', '::', '==', '!=', '&&', '||', '<<', '?.', '*.', '?:', '=~', '..', '<=', '>='];

/** The end of a `/* … *\/` or `// …` comment at `i`, else `i`. */
function commentEnd(text: string, i: number): number {
  if (text[i] !== '/') return i;
  if (text[i + 1] === '/') {
    const end = text.indexOf('\n', i);
    return end < 0 ? text.length : end;
  }
  if (text[i + 1] === '*') {
    const end = text.indexOf('*/', i + 2);
    return end < 0 ? text.length : end + 2;
  }
  return i;
}

/** The index of the `}` that closes a `${` whose code starts at `i`; strings, comments and closures inside are skipped. */
function interpolationEnd(text: string, i: number): number {
  let depth = 0;
  let j = i;
  while (j < text.length) {
    const c = text[j]!;
    const comment = commentEnd(text, j);
    if (comment > j) {
      j = comment;
      continue;
    }
    if (c === '"' || c === "'") {
      j = scanString(text, j).end;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      if (depth === 0) return j;
      depth--;
    }
    j++;
  }
  return text.length;
}

/** A `$name.path` or `${…}` at `i` (on the `$`), or undefined when the `$` is just a character. */
function interpolationAt(text: string, i: number): { piece: Piece; end: number } | undefined {
  if (text[i + 1] === '{') {
    const close = interpolationEnd(text, i + 2);
    const end = Math.min(close + 1, text.length);
    return { piece: { kind: 'interpolation', expression: text.slice(i + 2, close).replace(/\s+/g, ''), span: { start: i, end } }, end };
  }
  if (!IDENTIFIER_START.test(text[i + 1] ?? '')) return undefined;
  // $name, and a dotted path after it: $product.code. A dot not followed by a name ends it.
  let j = i + 2;
  for (;;) {
    while (j < text.length && /\w/.test(text[j]!)) j++;
    if (text[j] === '.' && IDENTIFIER_START.test(text[j + 1] ?? '')) j += 2;
    else break;
  }
  return { piece: { kind: 'interpolation', expression: text.slice(i + 1, j), span: { start: i, end: j } }, end: j };
}

/**
 * A string literal at `i`: its end and its pieces. `'…'` and `"…"` end at the line's end when
 * they aren't closed; a `\` at a line's end joins the lines (in triple-quoted strings too).
 */
function scanString(text: string, i: number): ScannedString {
  const quote = text[i]!;
  const triple = text.startsWith(quote.repeat(3), i);
  const close = triple ? quote.repeat(3) : quote;
  const interpolates = quote === '"';
  const pieces: Piece[] = [];
  let j = i + close.length;
  while (j < text.length) {
    if (text.startsWith(close, j)) return { end: j + close.length, pieces };
    const c = text[j]!;
    if (c === '\n' && !triple) return { end: j, pieces };
    if (c === '\\') {
      const next = text[j + 1] ?? '';
      if (next === '\n' || next === '\r') {
        j += next === '\r' && text[j + 2] === '\n' ? 3 : 2;
        continue;
      }
      if (next === 'u') {
        let k = j + 1;
        while (text[k] === 'u') k++;
        pieces.push({ kind: 'char', text: String.fromCharCode(Number.parseInt(text.slice(k, k + 4), 16) || 0), source: { start: j, end: k + 4 } });
        j = k + 4;
        continue;
      }
      pieces.push({ kind: 'char', text: ESCAPES[next] ?? next, source: { start: j, end: j + 2 } });
      j += 2;
      continue;
    }
    if (c === '$' && interpolates) {
      const interpolation = interpolationAt(text, j);
      if (interpolation) {
        pieces.push(interpolation.piece);
        j = interpolation.end;
        continue;
      }
    }
    pieces.push({ kind: 'char', text: c, source: { start: j, end: j + 1 } });
    j++;
  }
  return { end: text.length, pieces };
}

/** A slashy string `/…/` at `i`: only `\/` is an escape; it interpolates. */
function scanSlashy(text: string, i: number): ScannedString {
  const pieces: Piece[] = [];
  let j = i + 1;
  while (j < text.length) {
    const c = text[j]!;
    if (c === '/') return { end: j + 1, pieces };
    if (c === '\\' && text[j + 1] === '/') {
      pieces.push({ kind: 'char', text: '/', source: { start: j, end: j + 2 } });
      j += 2;
      continue;
    }
    if (c === '$') {
      const interpolation = interpolationAt(text, j);
      if (interpolation) {
        pieces.push(interpolation.piece);
        j = interpolation.end;
        continue;
      }
    }
    pieces.push({ kind: 'char', text: c, source: { start: j, end: j + 1 } });
    j++;
  }
  return { end: text.length, pieces };
}

/** A dollar-slashy string `$/…/$` at `i`: `$$` is a `$` and `$/` a `/`; no backslash escapes; it interpolates. */
function scanDollarSlashy(text: string, i: number): ScannedString {
  const pieces: Piece[] = [];
  let j = i + 2;
  while (j < text.length) {
    if (text.startsWith('/$', j)) return { end: j + 2, pieces };
    const c = text[j]!;
    if (c === '$' && (text[j + 1] === '$' || text[j + 1] === '/')) {
      pieces.push({ kind: 'char', text: text[j + 1]!, source: { start: j, end: j + 2 } });
      j += 2;
      continue;
    }
    if (c === '$') {
      const interpolation = interpolationAt(text, j);
      if (interpolation) {
        pieces.push(interpolation.piece);
        j = interpolation.end;
        continue;
      }
    }
    pieces.push({ kind: 'char', text: c, source: { start: j, end: j + 1 } });
    j++;
  }
  return { end: text.length, pieces };
}

/** `.stripMargin()`, or `.stripMargin('#')`, right after a string: its margin character. */
function stripMarginAfter(text: string, end: number): string | undefined {
  const match = /^\s*\.\s*stripMargin\s*\(\s*(?:(['"])(.)\1\s*)?\)/.exec(text.slice(end, end + 40));
  return match ? (match[2] ?? '|') : undefined;
}

/** Takes out, on every line, the spaces before the margin character and the character itself, as Groovy's stripMargin does. */
function stripMargin(pieces: Piece[], margin: string): Piece[] {
  const result: Piece[] = [];
  let lineStart = true;
  for (let k = 0; k < pieces.length; k++) {
    if (lineStart) {
      let m = k;
      while (m < pieces.length && pieces[m]!.kind === 'char' && /^[ \t]$/.test((pieces[m] as { text: string }).text)) m++;
      const at = pieces[m];
      if (at?.kind === 'char' && at.text === margin) k = m + 1;
      lineStart = false;
      if (k >= pieces.length) break;
    }
    const piece = pieces[k]!;
    result.push(piece);
    if (piece.kind === 'char' && piece.text === '\n') lineStart = true;
  }
  return result;
}

/** The tokens of one string: literal parts and interpolations, joined by `+` tokens that take no text. */
function stringTokens(start: number, end: number, pieces: Piece[]): JavaToken[] {
  const tokens: JavaToken[] = [];
  const plus = (at: number): JavaToken => ({ kind: 'punct', text: '+', start: at, end: at });
  let chars: Extract<Piece, { kind: 'char' }>[] = [];
  const flush = (last: boolean) => {
    if (!chars.length && !(last && !tokens.length)) return;
    const from = tokens.length ? chars[0]!.source.start : start;
    const to = last ? end : chars.at(-1)!.source.end;
    if (tokens.length) tokens.push(plus(from));
    tokens.push({ kind: 'string', text: '', start: from, end: to, content: { text: chars.map((c) => c.text).join(''), sources: chars.map((c) => c.source) } });
    chars = [];
  };
  for (const piece of pieces) {
    if (piece.kind === 'char') {
      chars.push(piece);
      continue;
    }
    flush(false);
    if (tokens.length) tokens.push(plus(piece.span.start));
    tokens.push({ kind: 'interpolation', text: '', start: tokens.length ? piece.span.start : start, end: piece.span.end, expression: piece.expression });
  }
  flush(true);
  // A string that ends with an interpolation ends at its closing quote.
  const lastToken = tokens.at(-1)!;
  if (lastToken.end < end) lastToken.end = end;
  return tokens;
}

/** Groovy text as the tokens the Java query finder reads, with `;` where a line break ends a statement. */
export function tokenizeGroovy(text: string): JavaToken[] {
  const tokens: JavaToken[] = [];
  const length = text.length;
  const brackets: string[] = [];
  const add = (token: JavaToken) => {
    tokens.push(token);
    for (const k of token.text) {
      if (token.kind !== 'punct') break;
      if (k === '(' || k === '[' || k === '{') brackets.push(k);
      else if (k === ')' || k === ']' || k === '}') brackets.pop();
    }
  };
  const endStatement = (at: number) => {
    const last = tokens.at(-1);
    if (!last || (last.kind === 'punct' && CONTINUES.has(last.text))) return;
    if (brackets.length && brackets.at(-1) !== '{') return;
    // A line that starts with `.` or `?.` goes on with the expression above.
    const next = /\S/.exec(text.slice(at, at + 200));
    if (next && text[at + next.index] === '.') return;
    if (next && text.startsWith('?.', at + next.index)) return;
    tokens.push({ kind: 'punct', text: ';', start: at, end: at });
  };
  const operandExpected = () => {
    const last = tokens.at(-1);
    if (!last) return true;
    if (last.kind === 'word') return BEFORE_OPERAND.has(last.text);
    // After a closing bracket a `/` divides; a block that ends before a slashy string is rare.
    return last.kind === 'punct' && ![')', ']', '}'].includes(last.text);
  };
  let i = text.startsWith('#!') ? Math.max(0, text.indexOf('\n')) : 0;
  if (text.startsWith('#!') && text.indexOf('\n') < 0) i = length;
  while (i < length) {
    const c = text[i]!;
    const comment = commentEnd(text, i);
    if (comment > i) {
      i = comment;
    } else if (c === '\n') {
      endStatement(i);
      i++;
    } else if (c === '"' || c === "'") {
      const scanned = scanString(text, i);
      const margin = stripMarginAfter(text, scanned.end);
      const pieces = margin ? stripMargin(scanned.pieces, margin) : scanned.pieces;
      for (const token of stringTokens(i, scanned.end, pieces)) add(token);
      i = scanned.end;
    } else if (c === '$' && text[i + 1] === '/' && !IDENTIFIER_PART.test(text[i - 1] ?? '')) {
      const scanned = scanDollarSlashy(text, i);
      for (const token of stringTokens(i, scanned.end, scanned.pieces)) add(token);
      i = scanned.end;
    } else if (c === '/' && operandExpected()) {
      const scanned = scanSlashy(text, i);
      for (const token of stringTokens(i, scanned.end, scanned.pieces)) add(token);
      i = scanned.end;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < length && IDENTIFIER_PART.test(text[j]!)) j++;
      add({ kind: 'word', text: text.slice(i, j), start: i, end: j });
      i = j;
    } else if (/\d/.test(c)) {
      let j = i + 1;
      while (j < length && /[\w.]/.test(text[j]!) && !(text[j] === '.' && text[j + 1] === '.')) j++;
      add({ kind: 'number', text: text.slice(i, j), start: i, end: j });
      i = j;
    } else if (/\s/.test(c)) {
      i++;
    } else {
      const n = TWO_CHARS.includes(text.slice(i, i + 2)) ? 2 : 1;
      add({ kind: 'punct', text: text.slice(i, i + n), start: i, end: i + n });
      i += n;
    }
  }
  endStatement(length);
  return tokens;
}

/** The queries of a Groovy text, found and mapped as in Java strings. */
export function findGroovyQueries(groovyText: string, resolve: JavaConstantResolver, options: FindJavaQueriesOptions = {}): JavaQuery[] {
  return findQueriesInTokens(groovyText, tokenizeGroovy(groovyText), resolve, options);
}

/** Build output, generated sources, tools and a web module's static files: no scripts there. */
const SKIPPED = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin', 'gensrc', 'webroot']);

/** The `.groovy` files under an extension's folder (src, testsrc, resources, web/src, web/testsrc…), build output and web/webroot left out. */
export function groovyFilesIn(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name) && !entry.name.startsWith('.')) groovyFilesIn(full, found);
    } else if (entry.isFile() && entry.name.endsWith('.groovy')) found.push(full);
  }
  return found;
}
