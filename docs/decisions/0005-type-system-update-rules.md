# 0005: What `ant updatesystem` does with a changed type system

Date: 2026-11-28. Chunk 19.3. Code: `packages/core/src/typeSystem/typeSystemChanges.ts` (the rules),
`packages/server/src/changedFiles.ts` (the base and the changed files, with git),
`packages/server/src/typeSystemReview.ts` (the review and its summary).

The review of type system changes against the base branch reports what a branch changes in
items.xml that the update of a running system doesn't apply, or applies without touching the data
already there. Each rule below was confirmed before it was built. No started server was available,
so none was confirmed by making the change and running `ant updatesystem`; the sources are SAP's
classes (read with `javap` in the 2211 platform of both reference projects: the Gradle project's
`bootstrap/bin/ybootstrap.jar` and `ext/core/bin/coreserver.jar`; the ant project's are the same
classes) and, where SAP says the same thing, its knowledge base. Messages are worded from what was
confirmed.

## How the update works

`HybrisSchemaGenerator.update()` reads the type system as the database has it
(`DbTypeSystem`), loads items.xml through `PatchedYTypeSystemLoader`, which corrects what
items.xml says with what the database has, builds the database model the type system wants, and
then:

- **DDL**: it reads the schema from the database, clones it, and `DbModelAdjuster.adjust` adds to
  the clone each table the model has and the database hasn't, and to an existing table each column
  the database hasn't (`adjustColumns`: `findColumn` by name, `addColumn` when missing; nothing
  else). Indexes are the one thing it changes on an existing table: those the model has and the
  table hasn't are added, those the table has and the model hasn't are dropped (`adjustIndices`).
  The SQL is ddlutils' `alterDatabase(database, clone)`, so it can only add tables and columns and
  change indexes: it never drops a table or a column, and never alters a column.
- **DML**: `DMLStatementsGenerator.getStatementFor` writes, for each row of the type system the
  new items.xml makes (types, attributes, enumeration values, deployments), an INSERT when the
  database has none and an UPDATE when its hash differs. There is no DELETE; rows of the
  database's type system that items.xml no longer makes are left as they are. No statement
  touches the items themselves.

What `PatchedYTypeSystemLoader` keeps from the database, for a type or attribute that exists
there:

- `loadComposedType`: when items.xml gives an existing type another deployment than the
  database's, the database's is kept (unless the database had the default, GenericItem's, in which
  case the name is cleared). `loadDeployment` matches a deployment by typecode and keeps the
  database's table name; it takes items.xml's values only when table and typecode are the same and
  only the extension changed. `YTypeSystemLoader` logs, for the same case: "Modification of the
  typecode (table name) of deployment … won't be performed, be aware that the old deployment will
  be still used".
- `loadAttribute` (attributes are found by type code and qualifier, in lower case): `unique` set in
  items.xml but not in the database: the database's (not unique) is kept; `dontOptimize` and the
  column name (persistence qualifier) are the database's; the persistence type is the
  database's unless the attribute is redeclared or the change is from `jalo` or `property` to
  `dynamic` (`isLegalPersistenceTypeChange`).

## The rules built

| Check (`hybris.checks.typeSystemChanges.*`) | Severity | What the update does | Confirmed from |
|---|---|---|---|
| `typeRemoved`: a type or relation removed | information | Its table, its items and its type rows stay. | DbModelAdjuster (adds only), DMLStatementsGenerator (no DELETE). SAP Community answers: the update "never removes tables". |
| `attributeRemoved` | information | Its column and the values in it stay, and its attribute descriptor. | adjustColumns, no DELETE. KBA 3305866: orphaned attributes "won't get removed automatically by a changed items.xml". |
| `attributeTypeChanged` | warning | The type system takes the new type; the column keeps its SQL type and values. | adjustColumns (an existing column is never altered). |
| `columnTypeChanged`, compared per database | warning | The column keeps its SQL type and length. | adjustColumns. KBA 3781823: after a change to `HYBRIS.LONG_STRING` and an update, "the wider column definition is not applied". |
| `persistenceChanged` (not to dynamic) | warning | The database's persistence type is kept; only property or jalo to dynamic is taken. | PatchedYTypeSystemLoader.loadAttribute, isLegalPersistenceTypeChange. |
| `localizedChanged` | warning | Localized values go to the type's localized table, the others to its own; the update adds the column it needs and moves no values. | DatabaseModelGenerator (localized columns in the localized table), adjustColumns, no statement on the items. |
| `deploymentChanged`: own deployment's table or typecode changed, or added to a type stored in genericitems, or another one reached through `extends` | warning | No rows move; an existing type keeps the database's table and typecode (from genericitems, its items stay there). | loadComposedType, loadDeployment, YTypeSystemLoader's log message. |
| `madeMandatory`: an existing attribute | information | Nothing is filled in: existing items keep no value; a default applies to new items only. Saving an existing item checks a mandatory attribute only when it changed. | No statement on the items; `MandatoryAttributesValidator.onValidate` skips attributes `isModified` says weren't changed. |
| `madeUnique`: `unique="true"` on an existing attribute | warning | Not taken: the database's descriptor stays not unique. | PatchedYTypeSystemLoader.loadAttribute. |
| `uniqueIndexAdded`: on an existing type (new, or unique now, or keys that aren't a superset of the old unique ones) | warning | The index is created on the existing table; items that share the values make creating it fail. | adjustIndices. A unique index with more keys than before can't fail, so that isn't reported (found on the Gradle project). |
| `enumValueRemoved` | information | The enumeration value stays, and items keep it. | DMLRecordFactory writes enumeration values as type system rows; no DELETE. |
| `cardinalityChanged` (a relation end without `cardinality` is `many`, as items.xsd says) | warning | No link moves: a one-to-many relation keeps its links in a column of the "many" side's table, a many-to-many one in its link table; the old place stays. | items.xsd, DatabaseModelGenerator (`isOneToMany`, link tables), adjustColumns, no DELETE. |
| `qualifierRenamed`: a relation end's qualifier | warning | A new attribute; the links stay under the old one. | Attributes are found by qualifier (loadAttribute); the rest as for a removed attribute. |
| `probableRename`: one attribute removed and one of the same type added to a type | warning | A new, empty column; the values stay in the old one. | As above. |

An attribute removed from a type and now inherited from a supertype (moved up) is listed but not
reported: the type still has an attribute of that qualifier.

Severities: these stay in the Problems view for the life of a branch, and each is a note for its
reviewer, not a mistake in the file. So none is an error. A warning where the update leaves the
database other than the file says, or can fail; information where it applies the change and only
leaves data behind (removals, a new mandatory attribute). Each is a setting.

The problems are reported in the project's own extensions only (an upgrade changes SAP's files
too); the summary lists every extension's changes.

## Left out

- `ordered` added to or removed from a relation end: the update adds the position column it needs
  (adjustColumns), but what the platform does with existing links that have no position wasn't
  found in the classes or SAP's documentation. Listed in the summary, not reported.
- A deployment whose typecode changed: that existing items stay where they were is confirmed; which
  table the type then reads from (the database's deployment or the new one) wasn't, since
  `loadDeployment` finds no database deployment by the new typecode. The message says only that
  no rows move.
- Whether an index creation that fails stops the update: `DefaultDbScriptsExecutor` can be told to
  ignore errors, and how CCv2 and `ant updatesystem` set that wasn't found. The message says that
  creating the index fails, not what happens next.

## git

The base is the merge base of `HEAD` with `hybris.review.baseBranch` (tried locally, then on
origin), else `origin/HEAD`, else `main`, `master` or `develop`, locally then on origin. The
changed files are `git diff --name-status <merge base>` (the working tree, so uncommitted changes
count) and `git ls-files --others --exclude-standard` (untracked files). The files at the base
come from `git show <merge base>:<path>`, read once per merge base.

git runs code the repository can name (its config: an fsmonitor hook, an external diff, a
pager), so it runs only once the client says the workspace is trusted, as test running does, and
`hybris.review.baseBranch` is a restricted setting. git is spawned with an argument list, never a
shell; the branch name must be a plain ref name (no option, no revision syntax) and is checked with
`rev-parse --verify`; each call turns off `core.fsmonitor`, hooks, an external diff and the pager,
and runs with prompts off and optional locks off.

git is off the startup path (it's read 2 s after the server is ready) and no request waits for it:
the summary answers from what was read last, and says so while it's being read. What reads it
again, a moment later: the client's notification when the built-in Git extension reports a change
in a repository (a commit, a switch of branch, a fetch, the index) or the window gets the focus
back (`.git` is outside the file watcher); an edit or a save of an items.xml file; a change of
`hybris.review.baseBranch`; the workspace becoming trusted. An edit of items.xml also recomputes the
comparison at once, against the base as last read.
