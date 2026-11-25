# vscode-hybris

A VS Code extension for SAP Commerce (Hybris) projects: navigation, ImpEx and
FlexibleSearch support, validation and test running. Work in progress.

- [scope.md](scope.md): what we build and why
- [plan.md](plan.md): how we build it, chunk by chunk
- [docs/decisions](docs/decisions): decisions and their reasons

## Development

Needs Node 22.13 or later.

```bash
npm install
```

| Command | What it does |
|---|---|
| `npm run build` | Bundle the extension and language server into `packages/client/dist` |
| `npm run watch` | Rebuild on change |
| `npm run typecheck` | Type-check all packages |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:extension` | Extension tests in a downloaded VS Code, on `fixtures/minimal` |
| `npm run test:smoke` | The same tests on a real project (see below) |
| `npm run check` | Everything above except the smoke test |

To try the extension, press F5 in VS Code and pick **Run extension (fixture)**. The
status bar shows **SAP Commerce** once the language server is up; click it to see what
the server found.

### Real project

Smoke tests and the **Run extension (real project)** launch configuration use a real
SAP Commerce project. Point `HYBRIS_SMOKE_PROJECT` at its folder (the one that contains
`hybris/`):

```bash
export HYBRIS_SMOKE_PROJECT=/path/to/project
```

Never commit SAP files or paths to real projects.

## Layout

```
packages/core/     project discovery, parsers, indexes (no VS Code imports)
packages/server/   language server
packages/client/   the VS Code extension (its package.json is the extension manifest)
fixtures/          synthetic SAP Commerce projects for tests
scripts/build.mjs  esbuild bundling
```
