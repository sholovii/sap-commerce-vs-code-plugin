# 0002: How extensions are discovered and ordered

Date: 2026-11-25. Chunk 0.3. Code: `packages/core/src/project/discovery.ts`, `loadOrder.ts`,
`localExtensions.ts`, `extensionInfo.ts`.

## Which extensions are loaded

From SAP's `extensions.xsd` (2211) and the platform's own `extensions.xml`:

- Every extension in `bin/platform/ext` is loaded, unless `<extensions autoload="false">`.
- `<path dir>` adds a folder to scan. `autoload` defaults to **false**: only extensions
  listed by name, or required by a loaded one, are loaded from it. With `autoload="true"`
  everything found there is loaded. `depth` limits how deep the scan goes.
- `<extension name>` is looked up in the scanned folders; `<extension dir>` points at
  a folder. Relative folders are resolved from the platform folder.
- An extension required by a loaded one is loaded even if `localextensions.xml` doesn't
  list it.
- Scanning stops at a folder with an `extensioninfo.xml` (extensions aren't nested) and
  skips `bin/platform`, hidden folders and build output. That keeps discovery on the
  reference project at about 150–270 ms.
- Missing extensions are warnings when the platform is installed, and information only
  when it isn't (CCv2 repositories), since there they're expected.

## Load order

Repeatedly take the alphabetically first extension whose requirements are all placed.
Every extension implicitly requires `core`, and every non-platform extension requires
all platform extensions (the server marks them `*`, "auto-required").

## Checked against the server

The server prints "Extensions in dependency order" on startup. On the reference project
(2211-jdk21.18), `npm run smoke` with `HYBRIS_SMOKE_SERVER_LOG` compares against it:

| Check | Result |
|---|---|
| Same set of loaded extensions | Yes: 155, none missing or extra (21 platform, 86 required, 48 listed) |
| Order respects every requirement | Yes |
| Same position | 104 of 155: all platform extensions and the first 78 overall |

After position 78, SAP breaks ties between extensions that don't depend on each other
differently (for example, it places `notificationservices` a few positions later). We
didn't find the rule. It only matters when two unrelated extensions define the same
Spring alias or extend the same type; chunk 2.4 should report those as ambiguous rather
than pick a winner silently.
