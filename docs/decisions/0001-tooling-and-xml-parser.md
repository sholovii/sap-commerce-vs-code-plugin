# 0001: Tooling and XML parser

Date: 2026-11-25. Chunk 0.1.

## Tooling

| Choice | Why |
|---|---|
| npm workspaces with `core`, `server`, `client` | Simplest setup that keeps pure logic (`core`) apart from the language server and the extension. Internal packages point straight at their TypeScript sources, so there's no build step between packages |
| TypeScript 6.0 | TypeScript 7.0 (native compiler) is out, but typescript-eslint 8.74 only supports `<6.1`. Move to 7 once it does |
| esbuild | Bundles the extension and the language server into `packages/client/dist`, and the extension tests into `packages/client/out/test`. Type checking is a separate `tsc --noEmit` step |
| Vitest | Unit tests for `core` and `server` |
| `@vscode/test-cli` + `@vscode/test-electron` | Extension tests in a downloaded VS Code. Two profiles: `fixture` (synthetic project) and `smoke` (real project from `HYBRIS_SMOKE_PROJECT`) |
| VS Code `^1.101.0` | Vitest 5 needs Node 22 types; VS Code 1.101 (mid-2025) is the first release whose extension host runs Node 22. `vscode-languageclient` 11 needs at least 1.91 |
| ESLint 10 flat config with typescript-eslint `recommended` | Not the type-aware rule set, to keep linting fast |

## XML parser: htmlparser2 (in XML mode)

We need a fast parser that reports exact element and attribute positions and keeps
going when a file is half-edited. Well-formedness and schema errors come from the
Red Hat XML extension, so our parser doesn't have to report them.

Benchmark on the reference project (SAP Commerce 2211-jdk21.18, 622 extensions),
Node 22, Apple silicon:

| Parser | 555 `*-items.xml` (2.65 MB) | 1,329 `*-spring.xml` (7.15 MB) | Notes |
|---|---|---|---|
| htmlparser2 12 (xmlMode) | 36 ms | 79 ms | Exact UTF-16 offsets for tags and attributes, tolerant, maintained |
| sax-wasm 3.3 | 20 ms | 46 ms | Fastest, but needs a WASM file in the bundle; positions are line/character |
| saxes 6 | 24 ms | 53 ms | Strict; gives only the end position of attributes; last release 2022 |
| @xml-tools/parser + ast | 479 ms | 888 ms | Full AST, but ~15× slower, and its error recovery crashed with a stack overflow on a truncated `core-items.xml` |

htmlparser2 is fast enough (well under 0.2 s for every `items.xml` and Spring file in
the project), gives exact offsets without extra work, and is plain JavaScript. Chunk 1.1
wraps it in a small position-aware tree in `core`.
