// Reads Java .properties files: `key=value`, `key: value` or `key value`, `#`/`!` comments,
// `\` line continuations and escapes such as `\:`.
import { existsSync } from 'node:fs';
import { readText } from '../readText';

export function parseProperties(text: string): Map<string, string> {
  const result = new Map<string, string>();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.trimStart();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    while (endsWithContinuation(line) && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i]!.trimStart();
    const separator = findSeparator(line);
    const key = unescape(line.slice(0, separator).trimEnd());
    let value = line.slice(separator).trimStart();
    if (value.startsWith('=') || value.startsWith(':')) value = value.slice(1).trimStart();
    if (key) result.set(key, unescape(value));
  }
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
