// Formats FlexibleSearch and Polyglot Query. Works on tokens, so text in strings and comments
// stays as it is and only whitespace and the case of keywords change:
//
//   SELECT {p.pk}, {p.code}
//   FROM {Product AS p
//         JOIN CatalogVersion AS cv ON {p.catalogVersion} = {cv.pk}}
//   WHERE {p.code} = ?code
//     AND {p.pk} IN ({{ SELECT {e.product} FROM {Entry AS e} }})
//   ORDER BY {p.code}
//
// Clauses start lines, AND and OR of WHERE and HAVING start indented lines, joins line up
// under the first type, and a subquery that doesn't fit on a line gets lines of its own.
import type { FxsDocument, FxsToken } from './parser';

const CLAUSE_STARTS = new Set(['select', 'from', 'where', 'group', 'having', 'order', 'union', 'intersect', 'except', 'minus', 'limit', 'offset', 'get']);
const JOIN_WORDS = new Set(['left', 'right', 'inner', 'outer', 'full', 'cross', 'join']);
const INLINE_SUBQUERY_WIDTH = 70;

interface QueryContext {
  kind: 'query';
  indent: number;
  depth: number;
  first: boolean;
  clause: string;
  betweenPending: boolean;
}
type Context = QueryContext | { kind: 'block'; indent: number } | { kind: 'column' };

/** The formatted text; the text as it is when it has syntax errors, since then the braces can't be trusted. */
export function formatFlexibleSearch(doc: FxsDocument): string {
  if (doc.errors.length) return doc.text;
  const tokens = doc.tokens;
  const closeOf = matchSubqueries(tokens);
  const printer = new Printer();
  const stack: Context[] = [newQuery(0)];
  const query = (): QueryContext => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.kind === 'query') return stack[i] as QueryContext;
    return stack[0] as QueryContext;
  };

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const top = stack.at(-1)!;
    const prev = tokens[i - 1];
    const prevPrev = tokens[i - 2];

    if (token.kind === 'comment') {
      printer.word(token.text, printer.atLineStart() ? '' : ' ');
      if (token.text.startsWith('--')) printer.newline(printer.lineIndent);
      continue;
    }
    if (top.kind === 'column') {
      printer.word(token.text, '');
      if (token.kind === 'close' && token.role === 'column') stack.pop();
      continue;
    }
    const q = query();
    // Subqueries: inline when short, otherwise on lines of their own.
    if (token.kind === 'open' && token.role === 'subquery' && closeOf.has(i)) {
      const close = closeOf.get(i)!;
      const inline = inlineText(tokens, i + 2, close - 2);
      const spacer = spaceBefore(prevPrev, prev, token) ? ' ' : '';
      if (inline !== undefined && inline.length <= INLINE_SUBQUERY_WIDTH) {
        printer.word(`{{ ${inline} }}`, spacer);
        i = close;
      } else {
        printer.word('{{', spacer);
        stack.push(newQuery(q.indent + 4));
        printer.newline(q.indent + 4);
        i++;
      }
      q.first = false;
      continue;
    }
    if (token.kind === 'close' && token.role === 'subquery' && top.kind === 'query' && stack.length > 1) {
      stack.pop();
      const parent = query();
      printer.newline(parent.indent + 2);
      printer.word('}}', '');
      i++;
      continue;
    }
    if (token.kind === 'punct' && token.text === ';' && stack.length === 1) {
      printer.word(';', '');
      printer.blankLine();
      stack[0] = newQuery(0);
      continue;
    }

    const word = token.kind === 'word' ? token.text.toLowerCase() : '';
    const text = token.role === 'keyword' ? token.text.toUpperCase() : token.text;
    if (top.kind === 'query' && token.role === 'keyword' && top.depth === 0) {
      if (CLAUSE_STARTS.has(word)) {
        if (!q.first) printer.newline(q.indent);
        q.clause = word;
        q.first = false;
        printer.word(text, printer.atLineStart() ? '' : ' ');
        continue;
      }
      if (word === 'between') q.betweenPending = true;
      if ((word === 'and' || word === 'or') && (q.clause === 'where' || q.clause === 'having')) {
        if (word === 'and' && q.betweenPending) q.betweenPending = false;
        else {
          printer.newline(q.indent + 2);
          printer.word(text, '');
          continue;
        }
      }
    }
    if (top.kind === 'block' && token.kind === 'word' && JOIN_WORDS.has(word) && token.role === 'keyword' && !(prev && JOIN_WORDS.has(prev.text.toLowerCase()))) {
      printer.newline(top.indent);
      printer.word(text, '');
      continue;
    }

    printer.word(text, spaceBefore(prevPrev, prev, token) ? ' ' : '');
    q.first = false;
    if (token.kind === 'open' && token.role === 'block') stack.push({ kind: 'block', indent: q.indent + 6 });
    else if (token.kind === 'close' && token.role === 'block' && top.kind === 'block') stack.pop();
    else if (token.kind === 'open' && token.role === 'column') stack.push({ kind: 'column' });
    else if (token.kind === 'punct' && token.text === '(' && top.kind === 'query') top.depth++;
    else if (token.kind === 'punct' && token.text === ')' && top.kind === 'query') top.depth = Math.max(0, top.depth - 1);
  }
  const result = printer.toString();
  return /\r?\n$/.test(doc.text) || doc.text === '' ? result + (result ? '\n' : '') : result;
}

function newQuery(indent: number): QueryContext {
  return { kind: 'query', indent, depth: 0, first: true, clause: '', betweenPending: false };
}

/** Index of the first `{` of each subquery → index of the second `}` that closes it. */
function matchSubqueries(tokens: FxsToken[]): Map<number, number> {
  const result = new Map<number, number>();
  const open: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.role !== 'subquery') continue;
    if (t.kind === 'open') {
      open.push(i);
      i++;
    } else if (t.kind === 'close') {
      const start = open.pop();
      if (start !== undefined) result.set(start, i + 1);
      i++;
    }
  }
  return result;
}

/** The tokens from `from` to `to` on one line, or undefined if they hold a comment. */
function inlineText(tokens: FxsToken[], from: number, to: number): string | undefined {
  let text = '';
  let column = 0;
  for (let i = from; i <= to; i++) {
    const t = tokens[i]!;
    if (t.kind === 'comment') return undefined;
    const value = t.role === 'keyword' ? t.text.toUpperCase() : t.text;
    const inColumn = column > 0 && !(t.kind === 'open' && t.role === 'column');
    const space = text && !inColumn && spaceBefore(tokens[i - 2], tokens[i - 1], t) ? ' ' : '';
    text += space + value;
    if (t.kind === 'open' && t.role === 'column') column++;
    else if (t.kind === 'close' && t.role === 'column') column = Math.max(0, column - 1);
  }
  return text;
}

function spaceBefore(prevPrev: FxsToken | undefined, prev: FxsToken | undefined, token: FxsToken): boolean {
  if (!prev) return false;
  const p = prev.text;
  const t = token.text;
  if (prev.kind === 'open' && prev.role === 'block') return false;
  if (token.kind === 'close' && token.role === 'block') return false;
  if (prev.kind === 'punct' && (p === '(' || p === '.' || p === '::')) return false;
  if (token.kind === 'punct' && (t === ')' || t === ',' || t === '.' || t === '::' || t === ';')) return false;
  if (token.kind === 'punct' && t === '(' && prev.role === 'function') return false;
  // Product! and Product* in FROM.
  if (token.kind === 'punct' && (t === '!' || t === '*') && prev.role === 'type') return false;
  // -1 stays -1 where the - is a sign: at the start, after an operator, a comma, ( or a keyword.
  if (prev.kind === 'punct' && (p === '-' || p === '+')) {
    const sign = !prevPrev || (prevPrev.kind === 'punct' && prevPrev.text !== ')') || prevPrev.role === 'keyword';
    if (sign) return false;
  }
  return true;
}

class Printer {
  private readonly lines: string[] = [''];
  lineIndent = 0;

  atLineStart(): boolean {
    return this.lines.at(-1)!.trim() === '';
  }

  word(text: string, spacer: string): void {
    const last = this.lines.length - 1;
    this.lines[last] += (this.atLineStart() ? '' : spacer) + text;
  }

  newline(indent: number): void {
    if (this.atLineStart()) {
      this.lines[this.lines.length - 1] = ' '.repeat(indent);
    } else {
      this.lines[this.lines.length - 1] = this.lines.at(-1)!.trimEnd();
      this.lines.push(' '.repeat(indent));
    }
    this.lineIndent = indent;
  }

  blankLine(): void {
    this.newline(0);
    this.lines[this.lines.length - 1] = '';
    this.lines.push('');
    this.lineIndent = 0;
  }

  toString(): string {
    const lines = this.lines.map((l) => l.trimEnd());
    while (lines.length && lines.at(-1) === '') lines.pop();
    return lines.join('\n');
  }
}
