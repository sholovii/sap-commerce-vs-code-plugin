// Reads Java .properties files: `key=value`, `key: value` or `key value`, `#`/`!` comments,
// `\` line continuations and escapes such as `\:`.
import { existsSync } from 'node:fs';
import { readText } from '../readText';

/** One `key=value` line (with its continuation lines), where its key and value are in the text. */
export interface PropertyEntry {
  key: string;
  value: string;
  /** Offsets of the key as written (escapes included). */
  keyStart: number;
  keyEnd: number;
  /** Offsets of the value as written, to the end of its last continuation line. */
  valueStart: number;
  valueEnd: number;
}

/** Every entry of the text, in order; a key defined twice is there twice (the later one wins). */
export function parsePropertyEntries(text: string): PropertyEntry[] {
  const entries: PropertyEntry[] = [];
  const lineBreak = /\r?\n/g;
  const lines: { text: string; start: number }[] = [];
  let at = 0;
  for (const m of text.matchAll(lineBreak)) {
    lines.push({ text: text.slice(at, m.index), start: at });
    at = m.index + m[0].length;
  }
  lines.push({ text: text.slice(at), start: at });
  for (let i = 0; i < lines.length; i++) {
    const first = lines[i]!;
    const indent = first.text.length - first.text.trimStart().length;
    let line = first.text.slice(indent);
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const lineStart = first.start + indent;
    let lineEnd = first.start + first.text.length;
    while (endsWithContinuation(line) && i + 1 < lines.length) {
      const next = lines[++i]!;
      line = line.slice(0, -1) + next.text.trimStart();
      lineEnd = next.start + next.text.length;
    }
    const separator = findSeparator(line);
    const rawKey = line.slice(0, separator).trimEnd();
    let rest = line.slice(separator);
    let valueOffset = separator + (rest.length - rest.trimStart().length);
    rest = rest.trimStart();
    if (rest.startsWith('=') || rest.startsWith(':')) {
      const after = rest.slice(1);
      valueOffset += 1 + (after.length - after.trimStart().length);
      rest = after.trimStart();
    }
    const key = unescape(rawKey);
    if (!key) continue;
    // The key and the start of the value are on the first line (a key is never continued in practice).
    const valueStart = Math.min(lineStart + valueOffset, lineEnd);
    entries.push({ key, value: unescape(rest), keyStart: lineStart, keyEnd: lineStart + rawKey.length, valueStart, valueEnd: Math.max(valueStart, lineEnd) });
  }
  return entries;
}

export function parseProperties(text: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const entry of parsePropertyEntries(text)) result.set(entry.key, entry.value);
  return result;
}

export function readProperties(file: string): Map<string, string> {
  return existsSync(file) ? parseProperties(readText(file)) : new Map();
}

function endsWithContinuation(line: string): boolean {
  let backslashes = 0;
  for (let i = line.length - 1; i >= 0 && line[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 1;
}

function findSeparator(line: string): number {
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') i++;
    else if (c === '=' || c === ':' || c === ' ' || c === '\t') return i;
  }
  return line.length;
}

function unescape(value: string): string {
  return value.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, escape: string) => {
    if (escape.startsWith('u') && escape.length === 5) return String.fromCharCode(Number.parseInt(escape.slice(1), 16));
    return { t: '\t', n: '\n', r: '\r', f: '\f' }[escape] ?? escape;
  });
}
