// Tokenizes text with our TextMate grammars, the way VS Code does. Used by tests and smoke checks only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

/** The grammars our ImpEx grammar embeds for script lines, from VS Code's built-in extensions. */
export const EMBEDDED_GRAMMARS: Record<string, string> = {
  'source.groovy': 'groovy/syntaxes/groovy.tmLanguage.json',
  'source.java': 'java/syntaxes/java.tmLanguage.json',
  'source.js': 'javascript/syntaxes/JavaScript.tmLanguage.json',
};

/**
 * The built-in extensions folder of the VS Code the extension tests download (.vscode-test),
 * newest first; undefined before they ran once.
 */
export function downloadedVsCodeExtensions(): string | undefined {
  const root = path.resolve(import.meta.dirname, '../../../../.vscode-test');
  if (!existsSync(root)) return undefined;
  const candidates = readdirSync(root)
    .filter((name) => name.startsWith('vscode-'))
    .sort()
    .reverse()
    .flatMap((name) => [
      path.join(root, name, 'Visual Studio Code.app/Contents/Resources/app/extensions'),
      path.join(root, name, 'resources/app/extensions'),
      path.join(root, name, 'VSCode-linux-x64/resources/app/extensions'),
    ]);
  return candidates.find((dir) => existsSync(path.join(dir, EMBEDDED_GRAMMARS['source.java']!)));
}

/**
 * A tokenizer over our grammars and, for the scopes they embed, `embedded`: a raw grammar each,
 * or a folder of VS Code's built-in extensions. Without one, embedded code is left untokenized.
 */
export function createTokenizer(embedded: Record<string, object> | string = {}) {
  let registry: vsctm.Registry | undefined;
  const getRegistry = async (): Promise<vsctm.Registry> => {
    if (registry) return registry;
    await loadOniguruma();
    registry = new vsctm.Registry({
      onigLib: Promise.resolve({
        createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
        createOnigString: (text: string) => new oniguruma.OnigString(text),
      }),
      loadGrammar: async (scopeName: string) => {
        const file = GRAMMAR_FILES[scopeName];
        if (file) {
          const full = path.join(SYNTAXES, file);
          return vsctm.parseRawGrammar(readFileSync(full, 'utf8'), full);
        }
        if (typeof embedded === 'string') {
          const relative = EMBEDDED_GRAMMARS[scopeName];
          if (!relative) return null;
          const full = path.join(embedded, relative);
          return vsctm.parseRawGrammar(readFileSync(full, 'utf8'), full);
        }
        const raw = embedded[scopeName];
        return raw ? vsctm.parseRawGrammar(JSON.stringify(raw), `${scopeName}.json`) : null;
      },
    });
    return registry;
  };
  return async (scopeName: string, text: string): Promise<Token[]> => {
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
  };
}

let onigurumaLoaded: Promise<void> | undefined;

function loadOniguruma(): Promise<void> {
  onigurumaLoaded ??= (async () => {
    const require = createRequire(import.meta.url);
    const wasm = readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
    await oniguruma.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  })();
  return onigurumaLoaded;
}

/** Our grammars alone. */
export const tokenize = createTokenizer();

/** Scopes of the first token whose text is `text` (after trimming), most specific last. */
export function scopesOf(tokens: Token[], text: string, nth = 0): string[] | undefined {
  return tokens.filter((t) => t.text.trim() === text)[nth]?.scopes;
}
