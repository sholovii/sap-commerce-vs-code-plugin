# 0003: Spring contexts and which bean wins

Date: 2026-11-25. Chunks 2.4 and 2.5. Code: `packages/core/src/spring/springXml.ts`,
`springIndex.ts`.

## Contexts

Assembled from what the reference project (2211) configures:

| Context | Files | Parent |
|---|---|---|
| global | every loaded extension's `<ext>.global-context` (26 extensions set it) | none |
| core | every loaded extension's `<ext>.application-context` (536 set it; `core` lists 10 files) | global |
| web, one per web module | `contextConfigLocation` in `web/webroot/WEB-INF/web.xml` (context and servlet params), plus `<webext>.additionalWebSpringConfigs.<addon>` from any loaded extension | core |

- Property values are comma-separated. A plain name is looked up in the extension's
  `resources` folder; `classpath:` paths in the `resources` folders of all loaded
  extensions, the declaring extension first. `web.xml` locations are relative to the
  webroot.
- `config/local.properties` overrides `project.properties`.
- `<import resource>` is followed: relative to the importing file, or `classpath:`.
  `${key:default}` uses the default; wildcards (`classpath*:`, `*`) are skipped. An imported
  file is registered before the file that imports it.

## Resolution

- Within a context, beans and aliases register in order: extension load order, then file
  order, then position in the file. The last registration of a name wins; a name not
  registered in a web context is looked up in core, then global.
- An alias is followed to the bean it points to, again in the same context chain.
- **Uncertain:** when the winner's extension doesn't require (directly or not) the
  extension of a registration it replaces, only the load order decides, and our order
  matches SAP's only where dependencies exist (see [0002](0002-extension-discovery.md)).
  The hover says so instead of presenting the winner as certain.
- References whose value contains `#{` or `${` are expressions, not bean names.

## On the reference project

- 2 of 17,356 references in the core context don't resolve: `messageSource` (registered by
  Spring itself) and `dataMapper`.
- 10 aliases are uncertain. One is in custom code: `calculationService` is declared by
  `customcore` and by SAP's `sapmodel` (also `sappricing` and `c4ccpiquote`). `customcore`
  doesn't require `sapmodel`, and in the server's own load order `sapmodel` (#135) comes
  after `customcore` (#111), so `sapmodel`'s `defaultSapCalculationService` is the one in
  effect unless something else overrides it.
