# Navigation

**Cmd+click** (Ctrl+click) and hover work across the project's files:

- `items.xml`: types, attributes, relations, enum values, and the generated Model classes.
- Spring XML and Java: the bean that wins for a name, in its context; component scans,
  `@Bean` methods and classes in jars count.
- ImpEx and FlexibleSearch: types, attributes, macros, `$config-` keys; in ImpEx also document
  ids (`&name`), translator and processor classes, and a job's `springId`.
- Business processes: nodes, action beans.
- Configuration properties: from `Config.getParameter("…")`, `@Value("${…}")` and `${…}` to the
  value that wins, with every file that sets the key.

**Find Type** (Ctrl+T works too) finds item types, DTO beans and Spring beans.
