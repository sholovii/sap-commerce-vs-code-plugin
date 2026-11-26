# vscode-hybris

A VS Code extension for SAP Commerce (Hybris) projects: navigation, ImpEx and
FlexibleSearch support, validation and test running. All planned phases are done; it
hasn't been tried on Windows yet.

- [scope.md](scope.md): what we build and why
- [plan.md](plan.md): how we build it, chunk by chunk
- [docs/decisions](docs/decisions): decisions and their reasons

## Using it

What it does, what it needs, its settings, commands and known limitations are in the user
guide, [packages/client/README.md](packages/client/README.md), which is also the extension's
page in VS Code. What each phase delivered, and what was learned on the way, is in
[plan.md](plan.md).

To install it in your own VS Code, build the package and install it:

```bash
npm run package
```

```bash
code --install-extension vscode-hybris.vsix
```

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
| `npm run test:extension` | Extension tests in a downloaded VS Code, on `fixtures/shop` and `fixtures/custom-only`, and once more with Red Hat XML installed (from the Marketplace, into `.vscode-test/`) |
| `npm run test:smoke` | The same tests on a real project (see below) |
| `npm run smoke` | Reports on a real project: extensions and why they're loaded, the type system, startup and performance, and every parser and check (ImpEx, FlexibleSearch, queries in Java, `items.xml`, `beans.xml`, Backoffice config) on all its files |
| `npm run check` | Typecheck, lint, unit tests and extension tests (not the smoke runs) |
| `npm run package` | Build and package the extension as `vscode-hybris.vsix` |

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

To run one real test class through ant, write a `.code-workspace` file for the project
with the `hybris.tests` settings above (keep it outside the repo), then:

```bash
HYBRIS_SMOKE_ANT_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_TEST_CLASS=com.example.SomeTest npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-ant
```

To check Java navigation through Red Hat Java (installed into `.vscode-test` with Test Runner
for Java), write a `.code-workspace` for the project with only its folder and
`hybris.tests.javaHome`, then run twice: first the setup command, which writes its settings
into that file, then the checks on a fresh Java import. The variables are described in
`packages/client/test/javaNavigation.test.ts`.

```bash
HYBRIS_SMOKE_JAVA_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_JAVA_SETUP=1 npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-java
```

```bash
rm -rf .vscode-test/user-data/User/workspaceStorage/*/redhat.java
```

```bash
HYBRIS_SMOKE_JAVA_WORKSPACE=/path/to/project.code-workspace HYBRIS_SMOKE_JAVA_PROBES='[{"file":"/path/to/Some.java","symbols":["FlexibleSearchService"]}]' npx vscode-test --config packages/client/.vscode-test.mjs --label smoke-java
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
