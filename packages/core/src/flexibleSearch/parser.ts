// An error-tolerant parser for FlexibleSearch and Polyglot Query, with source offsets.
//
// FlexibleSearch is SQL with three additions, all in braces:
// - `{Product AS p JOIN Unit AS u ON {p.unit} = {u.pk}}` in FROM: types, aliases and joins
//   (`Type!` without subtypes, `Type*` with them);
// - `{p.code}`, `{p:code}`, `{name[en]}`, `{p.name[en]:o}` elsewhere: attributes;
// - `{{ SELECT … }}`: a subquery.
// Plus `?name` parameters. Everything else is passed to the database, so the parser keeps it
// as tokens and only looks at the clauses.
//
// Polyglot Query is `GET {Type} WHERE {attr} = ?p ORDER BY {attr} DESC`: the same braces with
// a smaller language around them.
//
// `}}` is never a token: `{a JOIN b ON {a.x} = {b.pk}}` ends with a column and a block, so the
// parser decides what each `}` closes.
import type { Span } from '../impex/parser';
import { LineIndex } from '../text';

export type FxsTokenKind = 'word' | 'number' | 'string' | 'quoted' | 'param' | 'comment' | 'punct' | 'open' | 'close';

/** What the parser found a token to be. */
export type FxsTokenRole = 'keyword' | 'function' | 'type' | 'alias' | 'attribute' | 'language' | 'subquery' | 'block' | 'column';

export interface FxsToken {
  kind: FxsTokenKind;
  text: string;
  start: number;
  end: number;
  role?: FxsTokenRole;
}

export interface FxsName {
  name: string;
  span: Span;
}

export interface FxsTypeRef {
  code: string;
  span: Span;
  alias?: FxsName;
  /** `Product!`: this type only, no subtypes. */
  exact: boolean;
  query: FxsQuery;
}

export interface FxsColumn {
  /** The whole `{…}`. */
  span: Span;
  alias?: FxsName;
  separator?: { char: '.' | ':'; span: Span };
  attribute?: FxsName;
  language?: FxsName;
  /** `:o`, an outer join on the localized table. */
  outer: boolean;
  /** The letter after a trailing `:` (`o` for an outer join; generic search writes `l` too). */
  suffix?: string;
  /** False while the closing `}` is missing. */
  closed: boolean;
  query: FxsQuery;
}

export interface FxsQuery {
  kind: 'flexibleSearch' | 'polyglot';
  span: Span;
  /** Types of the FROM blocks (GET for Polyglot Query), in order. */
  types: FxsTypeRef[];
  columns: FxsColumn[];
  subqueries: FxsQuery[];
  params: FxsName[];
  parent?: FxsQuery;
  /** Braces of FROM blocks: `{` to `}`. */
  blocks: Span[];
}

export interface FxsParseError {
  message: string;
  span: Span;
}

export interface FxsDocument {
  text: string;
  lines: LineIndex;
  tokens: FxsToken[];
  /** Top-level statements, separated by `;`. */
  queries: FxsQuery[];
  errors: FxsParseError[];
}

export const FXS_KEYWORDS = new Set(
  [
    'select', 'distinct', 'from', 'where', 'and', 'or', 'not', 'in', 'is', 'null', 'like', 'escape', 'as', 'left', 'right', 'inner', 'outer',
    'full', 'cross', 'join', 'on', 'order', 'group', 'by', 'having', 'asc', 'desc', 'union', 'all', 'any', 'some', 'exists', 'between',
    'case', 'when', 'then', 'else', 'end', 'limit', 'offset', 'top', 'true', 'false', 'get', 'with', 'intersect', 'except', 'minus',
  ],
);
/** Keywords that start a clause of a query. */
const CLAUSE_KEYWORDS = new Set(['select', 'from', 'where', 'group', 'having', 'order', 'union', 'limit', 'offset', 'intersect', 'except', 'minus']);
const JOIN_WORDS = new Set(['left', 'right', 'inner', 'outer', 'full', 'cross', 'join']);

export function tokenizeFxs(text: string, errors: FxsParseError[] = []): FxsToken[] {
  const tokens: FxsToken[] = [];
  const length = text.length;
  let i = 0;
  const push = (kind: FxsTokenKind, start: number, end: number) => tokens.push({ kind, text: text.slice(start, end), start, end });
  while (i < length) {
    const c = text[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (c === '-' && text[i + 1] === '-') {
      const end = text.indexOf('\n', i);
      const stop = end < 0 ? length : end;
      push('comment', i, text[stop - 1] === '\r' ? stop - 1 : stop);
      i = stop;
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) errors.push({ message: 'Comment is never closed', span: { start: i, end: i + 2 } });
      const stop = end < 0 ? length : end + 2;
      push('comment', i, stop);
      i = stop;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < length; j++) {
        if (text[j] !== c) continue;
        if (text[j + 1] === c) {
          j++;
          continue;
        }
        break;
      }
      if (j >= length) errors.push({ message: c === "'" ? 'String is never closed' : 'Quoted name is never closed', span: { start: i, end: i + 1 } });
      push(c === "'" ? 'string' : 'quoted', i, Math.min(j + 1, length));
      i = Math.min(j + 1, length);
    } else if (c === '?') {
      let j = i + 1;
      while (j < length && /[\w.]/.test(text[j]!)) j++;
      while (j > i + 1 && text[j - 1] === '.') j--;
      push(j > i + 1 ? 'param' : 'punct', i, j > i + 1 ? j : i + 1);
      i = j > i + 1 ? j : i + 1;
    } else if (c === '{') {
      push('open', i, i + 1);
      i++;
    } else if (c === '}') {
      push('close', i, i + 1);
      i++;
    } else if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < length && /[\w$]/.test(text[j]!)) j++;
      push('word', i, j);
      i = j;
    } else if (/\d/.test(c)) {
      let j = i + 1;
      while (j < length && /[\d.]/.test(text[j]!)) j++;
      while (j < length && /[eE]/.test(text[j]!) && /[\d+-]/.test(text[j + 1] ?? '')) j += 2;
      while (j < length && /\d/.test(text[j]!)) j++;
      push('number', i, j);
      i = j;
    } else {
      const two = text.slice(i, i + 2);
      const n = ['<>', '!=', '<=', '>=', '||', '::'].includes(two) ? 2 : 1;
      push('punct', i, i + n);
      i += n;
    }
  }
  return tokens;
}

export function parseFlexibleSearch(text: string): FxsDocument {
  const errors: FxsParseError[] = [];
  const tokens = tokenizeFxs(text, errors);
  const doc: FxsDocument = { text, lines: new LineIndex(text), tokens, queries: [], errors };
  const parser = new Parser(doc);
  parser.parseDocument();
  return doc;
}

class Parser {
  /** Next token, comments skipped. */
  private pos = 0;
  private readonly tokens: FxsToken[];

  constructor(private readonly doc: FxsDocument) {
    this.tokens = doc.tokens;
  }

  private peek(offset = 0): FxsToken | undefined {
    let index = this.pos;
    for (let seen = 0; index < this.tokens.length; index++) {
      if (this.tokens[index]!.kind === 'comment') continue;
      if (seen === offset) return this.tokens[index];
      seen++;
    }
    return undefined;
  }

  private next(): FxsToken | undefined {
    while (this.pos < this.tokens.length && this.tokens[this.pos]!.kind === 'comment') this.pos++;
    return this.tokens[this.pos++];
  }

  private error(message: string, span: Span): void {
    this.doc.errors.push({ message, span });
  }

  private isWord(token: FxsToken | undefined, ...words: string[]): boolean {
    return token?.kind === 'word' && words.includes(token.text.toLowerCase());
  }

  /** `{` immediately followed by `{`. */
  private isSubqueryOpen(token: FxsToken | undefined): boolean {
    const second = token && this.peek(1);
    return token?.kind === 'open' && second?.kind === 'open' && second.start === token.end;
  }

  private isSubqueryClose(token: FxsToken | undefined): boolean {
    const second = token && this.peek(1);
    return token?.kind === 'close' && second?.kind === 'close' && second.start === token.end;
  }

  parseDocument(): void {
    while (this.peek()) {
      const query = this.parseQuery(undefined);
      if (query.span.end > query.span.start) this.doc.queries.push(query);
      const token = this.peek();
      if (token?.kind === 'punct' && token.text === ';') this.next();
      else if (token) {
        // A stray } at the top: report it and go on.
        this.error(`Unexpected "${token.text}"`, token);
        this.next();
      }
    }
  }

  /** Parses up to `;`, the `}}` closing a subquery, or the end. */
  private parseQuery(parent: FxsQuery | undefined): FxsQuery {
    const first = this.peek();
    const query: FxsQuery = {
      kind: this.isWord(first, 'get') ? 'polyglot' : 'flexibleSearch',
      span: { start: first?.start ?? this.doc.text.length, end: first?.start ?? this.doc.text.length },
      types: [],
      columns: [],
      subqueries: [],
      params: [],
      blocks: [],
      ...(parent ? { parent } : {}),
    };
    let depth = 0;
    let fromDepth = -1;
    // FROM starts the FROM clause only after a SELECT at the same depth, not in EXTRACT(YEAR FROM …).
    const selects = new Set<number>();
    for (let token = this.peek(); token; token = this.peek()) {
      if (parent && this.isSubqueryClose(token) && depth === 0) break;
      if (!parent && token.kind === 'punct' && token.text === ';' && depth === 0) break;
      if (token.kind === 'close') {
        if (parent && this.isSubqueryClose(token)) break; // unbalanced parentheses inside the subquery
        if (!parent) break;
        this.error('Unexpected "}"', token);
        this.next();
        continue;
      }
      query.span.end = token.end;
      if (this.isSubqueryOpen(token)) {
        const open = this.next()!;
        this.next()!.role = 'subquery';
        open.role = 'subquery';
        const sub = this.parseQuery(query);
        query.subqueries.push(sub);
        const close = this.peek();
        if (this.isSubqueryClose(close)) {
          this.next()!.role = 'subquery';
          const last = this.next()!;
          last.role = 'subquery';
          query.span.end = last.end;
        } else {
          this.error('Missing "}}"', { start: open.start, end: open.start + 2 });
          query.span.end = sub.span.end;
        }
        continue;
      }
      if (token.kind === 'open') {
        const inFrom = fromDepth >= 0 && depth >= fromDepth;
        if (inFrom) this.parseBlock(query);
        else this.parseColumn(query);
        query.span.end = Math.max(query.span.end, this.tokens[this.pos - 1]?.end ?? token.end);
        continue;
      }
      this.next();
      if (token.kind === 'param') query.params.push({ name: token.text.slice(1), span: token });
      else if (token.kind === 'punct' && token.text === '(') depth++;
      else if (token.kind === 'punct' && token.text === ')') {
        depth--;
        if (depth < fromDepth) fromDepth = -1;
        if (depth < 0) {
          this.error('Unexpected ")"', token);
          depth = 0;
        }
      } else if (token.kind === 'word') {
        const word = token.text.toLowerCase();
        if (FXS_KEYWORDS.has(word)) token.role = 'keyword';
        else if (this.peek()?.kind === 'punct' && this.peek()!.text === '(' && this.peek()!.start === token.end) token.role = 'function';
        if (word === 'select') selects.add(depth);
        if ((word === 'from' && selects.delete(depth)) || (word === 'get' && query.kind === 'polyglot')) fromDepth = depth;
        else if (CLAUSE_KEYWORDS.has(word) && depth <= fromDepth) fromDepth = -1;
      }
    }
    return query;
  }

  /** `{Type [AS] alias [JOIN Type [AS] alias [ON condition]]…}` in FROM. */
  private parseBlock(query: FxsQuery): void {
    const open = this.next()!;
    open.role = 'block';
    const block = { start: open.start, end: open.end };
    query.blocks.push(block);
    let expectType = true;
    let last: FxsTypeRef | undefined;
    let afterAs = false;
    let depth = 0;
    for (let token = this.peek(); token; token = this.peek()) {
      if (token.kind === 'close' && depth === 0) {
        this.next()!.role = 'block';
        block.end = token.end;
        if (expectType) this.error('Missing type', token);
        return;
      }
      if (this.isSubqueryOpen(token)) {
        // A subquery in an ON condition.
        this.next()!.role = 'subquery';
        this.next()!.role = 'subquery';
        const sub = this.parseQuery(query);
        query.subqueries.push(sub);
        if (this.isSubqueryClose(this.peek())) {
          this.next()!.role = 'subquery';
          this.next()!.role = 'subquery';
        }
        continue;
      }
      if (token.kind === 'open') {
        this.parseColumn(query);
        continue;
      }
      this.next();
      block.end = token.end;
      if (token.kind === 'word') {
        const word = token.text.toLowerCase();
        // After AS any word is the alias, even a keyword: {Order AS or} works, aliases never reach SQL.
        if (afterAs && last && !last.alias) {
          afterAs = false;
          token.role = 'alias';
          last.alias = { name: token.text, span: { start: token.start, end: token.end } };
          continue;
        }
        if (JOIN_WORDS.has(word) && depth === 0) {
          token.role = 'keyword';
          if (word === 'join') expectType = true;
          continue;
        }
        if (word === 'on' && depth === 0) {
          token.role = 'keyword';
          expectType = false;
          last = undefined;
          continue;
        }
        if (word === 'as' && last && !last.alias) {
          token.role = 'keyword';
          afterAs = true;
          continue;
        }
        if (expectType) {
          token.role = 'type';
          const modifier = this.peek();
          const exact = modifier?.kind === 'punct' && (modifier.text === '!' || modifier.text === '*') && modifier.start === token.end;
          if (exact) this.next();
          last = { code: token.text, span: { start: token.start, end: token.end }, exact: exact && modifier!.text === '!', query };
          query.types.push(last);
          expectType = false;
          continue;
        }
        if (last && !last.alias && !FXS_KEYWORDS.has(word)) {
          token.role = 'alias';
          last.alias = { name: token.text, span: { start: token.start, end: token.end } };
          continue;
        }
        if (FXS_KEYWORDS.has(word)) token.role = 'keyword';
      } else if (token.kind === 'punct' && token.text === '(') depth++;
      else if (token.kind === 'punct' && token.text === ')') depth = Math.max(0, depth - 1);
      else if (token.kind === 'punct' && token.text === ',' && depth === 0) {
        // {A AS a, B AS b} lists types too.
        expectType = true;
        last = undefined;
      } else if (token.kind === 'param') query.params.push({ name: token.text.slice(1), span: token });
    }
    this.error('Missing "}"', open);
  }

  /** `{[alias(.|:)]attribute[[lang]][:o]}`. */
  private parseColumn(query: FxsQuery): void {
    const open = this.next()!;
    open.role = 'column';
    const column: FxsColumn = { span: { start: open.start, end: open.end }, outer: false, closed: false, query };
    query.columns.push(column);
    const name = (t: FxsToken): FxsName => ({ name: t.text, span: { start: t.start, end: t.end } });
    const stop = () => {
      // Skip to the closing brace, or give up at the end of the line of tokens that can't be in a column.
      for (let t = this.peek(); t; t = this.peek()) {
        if (t.kind === 'close') {
          this.next()!.role = 'column';
          column.closed = true;
          column.span.end = t.end;
          return;
        }
        if (t.kind === 'open') break;
        this.next();
        column.span.end = t.end;
      }
    };

    let token = this.peek();
    if (token?.kind === 'word') {
      this.next();
      const after = this.peek();
      if (after?.kind === 'punct' && (after.text === '.' || after.text === ':') && !this.isOuterMarker()) {
        token.role = 'alias';
        column.alias = name(token);
        this.next();
        column.separator = { char: after.text as '.' | ':', span: { start: after.start, end: after.end } };
        column.span.end = after.end;
        const attribute = this.peek();
        if (attribute?.kind === 'word') {
          this.next();
          attribute.role = 'attribute';
          column.attribute = name(attribute);
          column.span.end = attribute.end;
        }
      } else {
        token.role = 'attribute';
        column.attribute = name(token);
      }
      column.span.end = Math.max(column.span.end, this.tokens[this.pos - 1]!.end);
    }
    token = this.peek();
    if (token?.kind === 'punct' && token.text === '[') {
      this.next();
      column.span.end = token.end;
      const language = this.peek();
      if (language?.kind === 'word') {
        this.next();
        language.role = 'language';
        column.language = name(language);
        column.span.end = language.end;
      }
      const closeBracket = this.peek();
      if (closeBracket?.kind === 'punct' && closeBracket.text === ']') {
        this.next();
        column.span.end = closeBracket.end;
      } else this.error('Missing "]"', { start: token.start, end: token.end });
    }
    token = this.peek();
    if (token && this.isOuterMarker()) {
      this.next();
      const letter = this.next()!.text.toLowerCase();
      column.suffix = letter;
      column.outer = letter === 'o';
    }
    token = this.peek();
    if (token?.kind === 'close') {
      this.next()!.role = 'column';
      column.closed = true;
      column.span.end = token.end;
      if (!column.attribute) this.error('Missing attribute', column.span);
      return;
    }
    if (token) this.error(`Unexpected "${token.text}" in an attribute`, token);
    else this.error('Missing "}"', open);
    stop();
  }

  /** The next tokens are `:o}` (or another single letter): a marker after the attribute. */
  private isOuterMarker(): boolean {
    const [colon, letter, close] = [this.peek(), this.peek(1), this.peek(2)];
    return colon?.kind === 'punct' && colon.text === ':' && letter?.kind === 'word' && letter.text.length === 1 && close?.kind === 'close';
  }
}

/** Every query of the document, subqueries included, outermost first. */
export function allQueries(doc: FxsDocument): FxsQuery[] {
  const result: FxsQuery[] = [];
  const walk = (q: FxsQuery) => {
    result.push(q);
    q.subqueries.forEach(walk);
  };
  doc.queries.forEach(walk);
  return result;
}
