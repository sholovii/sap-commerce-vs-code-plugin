// Tokenizes text with our TextMate grammars, the way VS Code does. Used by tests only.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as oniguruma from 'vscode-oniguruma';
import vsctm from 'vscode-textmate';

export interface Token {
  line: number;
  text: string;
  scopes: string[];
}

const SYNTAXES = path.resolve(import.meta.dirname, '../../syntaxes');
const GRAMMAR_FILES: Record<string, string> = {
  'source.impex': 'impex.tmLanguage.json',
  'source.flexiblesearch': 'flexiblesearch.tmLanguage.json',
  'source.polyglotquery': 'polyglotquery.tmLanguage.json',
};

let registry: vsctm.Registry | undefined;

async function getRegistry(): Promise<vsctm.Registry> {
  if (registry) return registry;
  const require = createRequire(import.meta.url);
  const wasm = readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
  await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  registry = new vsctm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
      createOnigString: (text: string) => new oniguruma.OnigString(text),
    }),
    loadGrammar: async (scopeName: string) => {
      const file = GRAMMAR_FILES[scopeName];
      if (!file) return null;
      const full = path.join(SYNTAXES, file);
      return vsctm.parseRawGrammar(readFileSync(full, 'utf8'), full);
    },
  });
  return registry;
}

export async function tokenize(scopeName: string, text: string): Promise<Token[]> {
  const grammar = await (await getRegistry()).loadGrammar(scopeName);
  if (!grammar) throw new Error(`No grammar for ${scopeName}`);
  const tokens: Token[] = [];
  let state = vsctm.INITIAL;
  text.split(/\r?\n/).forEach((lineText, line) => {
    const result = grammar.tokenizeLine(lineText, state);
    for (const t of result.tokens) tokens.push({ line, text: lineText.slice(t.startIndex, t.endIndex), scopes: t.scopes });
    state = result.ruleStack;
  });
  return tokens;
}

/** Scopes of the first token whose text is `text` (after trimming), most specific last. */
export function scopesOf(tokens: Token[], text: string, nth = 0): string[] | undefined {
  return tokens.filter((t) => t.text.trim() === text)[nth]?.scopes;
}
