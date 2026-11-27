// No two modules of the server, or of core, import each other at runtime, directly or through
// others. Type-only imports (`import type`, `export type`) don't count: they're gone once compiled.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SRC = import.meta.dirname;
const CORE = path.resolve(SRC, '../../core/src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

/** The modules of `src` a file imports at runtime. With verbatimModuleSyntax, `import { type A }` stays as `import 'x'`. */
function runtimeImports(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const found: string[] = [];
  for (const statement of source.statements) {
    let specifier: ts.Expression | undefined;
    if (ts.isImportDeclaration(statement) && !statement.importClause?.isTypeOnly) specifier = statement.moduleSpecifier;
    else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) specifier = statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith('.')) continue;
    const target = path.resolve(path.dirname(file), specifier.text);
    found.push(target.endsWith('.ts') ? target : `${target}.ts`);
  }
  return found;
}

/** Each cycle once, as the modules on it relative to `src`, starting from the first in sort order. */
function findCycles(graph: Map<string, string[]>): string[][] {
  const cycles = new Map<string, string[]>();
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (file: string) => {
    state.set(file, 'visiting');
    stack.push(file);
    for (const next of graph.get(file) ?? []) {
      if (state.get(next) === 'visiting') {
        const cycle = stack.slice(stack.indexOf(next));
        const first = cycle.indexOf([...cycle].sort()[0]!);
        const rotated = [...cycle.slice(first), ...cycle.slice(0, first)];
        cycles.set(rotated.join(' → '), rotated);
      } else if (!state.has(next) && graph.has(next)) visit(next);
    }
    stack.pop();
    state.set(file, 'done');
  };
  for (const file of [...graph.keys()].sort()) if (!state.has(file)) visit(file);
  return [...cycles.values()];
}

describe('imports between the modules of server/src', () => {
  it('finds a cycle through type-only imports only when one is at runtime', () => {
    const a = path.join(SRC, 'a.ts');
    const b = path.join(SRC, 'b.ts');
    expect(runtimeImports(a, "import type { B } from './b';\nexport type { C } from './c';\nimport x from 'vscode-uri';")).toEqual([]);
    expect(runtimeImports(a, "import { type B } from './b';\nimport { c } from './features/c';\nexport * from '../d';")).toEqual([b, path.join(SRC, 'features/c.ts'), path.resolve(SRC, '../d.ts')]);
    expect(findCycles(new Map([[a, [b]], [b, [a]]]))).toEqual([[a, b]]);
    expect(findCycles(new Map([[a, [b]], [b, []]]))).toEqual([]);
  });

  it('has no cycle', () => {
    const graph = new Map(sourceFiles(SRC).map((file) => [file, runtimeImports(file, readFileSync(file, 'utf8'))]));
    expect(graph.size).toBeGreaterThan(30);
    const cycles = findCycles(graph).map((cycle) => cycle.map((file) => path.relative(SRC, file)).join(' → '));
    expect(cycles).toEqual([]);
  });
});

describe('imports between the modules of core/src', () => {
  it('has no cycle', () => {
    const graph = new Map(sourceFiles(CORE).map((file) => [file, runtimeImports(file, readFileSync(file, 'utf8'))]));
    expect(graph.size).toBeGreaterThan(40);
    const cycles = findCycles(graph).map((cycle) => cycle.map((file) => path.relative(CORE, file)).join(' → '));
    expect(cycles).toEqual([]);
  });
});
