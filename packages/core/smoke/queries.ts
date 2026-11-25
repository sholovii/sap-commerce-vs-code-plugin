// Collects FlexibleSearch and Polyglot queries written out in full in a project's Java and XML
// files: string literals (joined when only literals are concatenated), text blocks, and XML
// values. Queries built from constants are skipped.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface FoundQuery {
  file: string;
  line: number;
  text: string;
}

const SKIPPED = new Set(['node_modules', '.git', 'classes', 'testclasses', 'eclipsebin', 'apache-ant', 'tomcat', 'tomcat-6', 'data', 'log', 'temp']);
const LITERALS = /"(?:[^"\\\n]|\\.)*"(?:\s*\+\s*"(?:[^"\\\n]|\\.)*")*/g;
const TEXT_BLOCK = /"""[ \t]*\r?\n([\s\S]*?)"""/g;
// Format templates (%s, {0}) aren't queries yet.
const looksLikeQuery = (text: string) =>
  ((/\bselect\b/i.test(text) && /\bfrom\s*\{/i.test(text)) || /^\s*get\s*\{/i.test(text)) && !/%s|%d|\{\d+\}/.test(text);

function unescapeJava(literal: string): string {
  return literal.slice(1, -1).replace(/\\(.)/g, (_, c: string) => ({ n: '\n', t: '\t', r: '', '"': '"', "'": "'", '\\': '\\' })[c] ?? c);
}

function unescapeXml(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function findQueries(root: string, found: FoundQuery[] = []): FoundQuery[] {
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED.has(entry.name) && !entry.name.startsWith('.')) findQueries(full, found);
    } else if (entry.name.endsWith('.java')) {
      const text = readFileSync(full, 'utf8');
      if (!/select|GET \{/i.test(text)) continue;
      for (const m of text.matchAll(LITERALS)) {
        const before = text.slice(Math.max(0, m.index - 40), m.index).trimEnd();
        const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40).trimStart();
        // Concatenated with something that isn't a literal, or a piece of a StringBuilder.
        if (before.endsWith('+') || after.startsWith('+') || /(append|StringBuilder|StringBuffer)\s*\($/.test(before)) continue;
        const query = m[0].match(/"(?:[^"\\\n]|\\.)*"/g)!.map(unescapeJava).join('');
        if (looksLikeQuery(query)) found.push({ file: full, line: lineOf(text, m.index), text: query });
      }
      for (const m of text.matchAll(TEXT_BLOCK)) {
        if (looksLikeQuery(m[1]!)) found.push({ file: full, line: lineOf(text, m.index), text: m[1]!.replace(/\\\r?\n/g, '') });
      }
    } else if (entry.name.endsWith('.xml') && !entry.name.endsWith('-items.xml')) {
      const text = readFileSync(full, 'utf8');
      if (!/select/i.test(text)) continue;
      for (const m of text.matchAll(/="([^"]*)"|<!\[CDATA\[([\s\S]*?)\]\]>|>([^<]+)</g)) {
        const value = m[2] ?? unescapeXml(m[1] ?? m[3] ?? '');
        if (looksLikeQuery(value)) found.push({ file: full, line: lineOf(text, m.index), text: value });
      }
    }
  }
  return found;
}
