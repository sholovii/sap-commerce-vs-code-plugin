# Navigation

**Cmd+click** (Ctrl+click) and hover work across the project's files:

- `items.xml`: types, attributes, relations, enum values, and the generated Model classes. A
  type's hover also lists the interceptors that run for it, and its names in each language.
- Spring XML and Java: the bean that wins for a name, in its context; component scans,
  `@Bean` methods and classes in jars count. A converter's hover lists its populators in the
  order they run, and a list or map that merge directives change shows what it holds.
- ImpEx and FlexibleSearch: types, attributes, macros, `$config-` keys; in ImpEx also document
  ids (`&name`), translator and processor classes, and a job's `springId`. Queries in Java and
  Groovy strings work the same.
- Business processes: nodes, action beans. **Show Process Flow** draws the process beside its
  file.
- Configuration properties: from `Config.getParameter("…")`, `@Value("${…}")` and `${…}` to the
  value that wins, with every file that sets the key.
- Type localization files, OCC field-level mappings, Backoffice config and widgets files: the
  types, attributes, DTO properties and widgets they name.

**Show Type Hierarchy** on a type's name shows its supertypes and subtypes. **Find Type** finds
item types and DTO beans; Ctrl+T finds Spring beans too. **Review Type System Changes** lists
what your branch changes in `items.xml` against its base branch.
