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
| `npm run test:extension` | Extension tests in a downloaded VS Code, on `fixtures/shop` and `fixtures/custom-only` |
| `npm run test:smoke` | The same tests on a real project (see below) |
| `npm run smoke` | Report of what's found in a real project: installations, loaded extensions and why, problems |
| `npm run check` | Typecheck, lint, unit tests and extension tests (not the smoke runs) |

To try the extension, press F5 in VS Code and pick **Run extension (fixture)**, which
opens `fixtures/shop`. The
status bar shows **SAP Commerce** once the language server is up; click it to see what
the server found.

### Real project

`npm run smoke`, `npm run test:smoke` and the **Run extension (real project)** launch
configuration use a real SAP Commerce project (`npm run smoke` falls back to
`fixtures/shop` when none is set). Point `HYBRIS_SMOKE_PROJECT` at its folder (the one that contains
`hybris/`):

```bash
export HYBRIS_SMOKE_PROJECT=/path/to/project
```

To check discovery against the server, also point `HYBRIS_SMOKE_SERVER_LOG` at a
server console log (`hybris/log/tomcat/console-*.log`) from a run of that project.
`npm run smoke` then compares the loaded extensions and their order with the list the
server printed on startup.

Never commit SAP files or paths to real projects.

## Layout

```
packages/core/     project discovery, parsers, indexes (no VS Code imports)
packages/server/   language server
packages/client/   the VS Code extension (its package.json is the extension manifest)
fixtures/          synthetic SAP Commerce projects for tests
scripts/build.mjs  esbuild bundling
```
