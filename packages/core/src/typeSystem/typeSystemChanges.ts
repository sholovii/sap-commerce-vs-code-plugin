// What a branch changes in the type system, against its base: two sets of parsed items.xml files
// (the whole type system on each side, in load order) to a list of differences, each with what
// `ant updatesystem` doesn't do about it. Where the rules come from: docs/decisions/0005.
//
// The two sides share the files that didn't change, as the same objects: only the types and
// attributes the other files declare are compared.
import type { Location } from '../text';
import type { AttributeDeclaration, IndexDeclaration, ItemsFile, RelationEnd, TypeDeclaration } from './itemsXml';
import { TypeIndex, type TypeInfo } from './typeIndex';

export type TypeSystemProblemCode =
  | 'type-removed'
  | 'attribute-removed'
  | 'attribute-type-changed'
  | 'column-type-changed'
  | 'persistence-changed'
  | 'localized-changed'
  | 'deployment-changed'
  | 'made-mandatory'
  | 'made-unique'
  | 'unique-index-added'
  | 'enum-value-removed'
  | 'cardinality-changed'
  | 'qualifier-renamed'
  | 'probable-rename';

export interface TypeSystemProblem {
  code: TypeSystemProblemCode;
  severity: 'warning' | 'info';
  message: string;
  location: Location;
}

export type ChangedElement = 'type' | 'relation' | 'attribute' | 'enum-value' | 'index';

export interface TypeSystemDifference {
  element: ChangedElement;
  change: 'added' | 'changed' | 'removed';
  /** `Warranty`, `Warranty.code`, `WarrantyType.STANDARD`, `Warranty warrantyCodeIdx`. */
  name: string;
  /** Of the declaration now (on the base, for something removed). */
  extension: string;
  /** Where it is now; for something removed, where its parent is. None when its file is gone. */
  location?: Location;
  /** What changed, in words. */
  details: string[];
  /** What `ant updatesystem` leaves undone about it. */
  problems: TypeSystemProblem[];
}

export interface CompareOptions {
  /** Extensions whose changes get problems (usually the project's own); every difference is listed either way. Default: all. */
  isOwn?(extension: string): boolean;
  /** Where to report a type removed from a file that's still there: its root element. Default: the file's start. */
  anchor?(file: string): Location | undefined;
}

const lower = (s: string) => s.toLowerCase();
const LOCALIZED = /^localized:/i;
const UPDATE = '`ant updatesystem`';

export function compareTypeSystems(base: readonly ItemsFile[], head: readonly ItemsFile[], options: CompareOptions = {}): TypeSystemDifference[] {
  const shared = new Set(base.filter((f) => head.includes(f)));
  const changedBase = base.filter((f) => !shared.has(f));
  const changedHead = head.filter((f) => !shared.has(f));
  if (changedBase.length === 0 && changedHead.length === 0) return [];
  const before = new TypeIndex(base);
  const after = new TypeIndex(head);
  const headFiles = new Set(head.map((f) => f.file));
  const anchor = (file: string): Location | undefined =>
    headFiles.has(file) ? (options.anchor?.(file) ?? { file, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } }) : undefined;

  const differences: TypeSystemDifference[] = [];
  const touched = new Set<string>();
  const touchedAttributes = new Set<string>();
  for (const file of [...changedBase, ...changedHead]) {
    for (const t of file.types) touched.add(lower(t.code));
    for (const a of file.attributes) touchedAttributes.add(`${lower(a.owner)}.${lower(a.qualifier)}`);
  }

  for (const code of [...touched].sort()) {
    const was = before.get(code);
    const now = after.get(code);
    const wasCreated = was?.creator;
    const nowCreated = now?.creator;
    const element: ChangedElement = (now ?? was)?.kind === 'relation' ? 'relation' : 'type';
    if (wasCreated && !nowCreated) {
      const location = anchor(wasCreated.location.file);
      const what = element === 'relation' ? `The relation \`${wasCreated.code}\`` : `The type \`${wasCreated.code}\``;
      const store = element === 'relation' ? 'its link table and links' : 'its table and its items';
      differences.push({
        element,
        change: 'removed',
        name: wasCreated.code,
        extension: wasCreated.extension,
        ...(location ? { location } : {}),
        details: [],
        problems: location
          ? [problem('type-removed', 'info', `${what} is removed. ${UPDATE} deletes nothing: ${store} stay in the database, and so does the type itself, until they're removed by hand.`, location)]
          : [],
      });
      continue;
    }
    if (!wasCreated && nowCreated) {
      differences.push({ element, change: 'added', name: nowCreated.code, extension: nowCreated.extension, location: nowCreated.location, details: [], problems: [] });
      continue;
    }
    if (!was || !now || !wasCreated || !nowCreated) continue;
    differences.push(...compareType(was, now, wasCreated, nowCreated, element));
  }

  for (const key of [...touchedAttributes].sort()) {
    const [owner] = key.split('.');
    if (!owner) continue;
    differences.push(...compareAttribute(key, owner));
  }
  markProbableRenames(differences);
  if (options.isOwn) for (const d of differences) if (!options.isOwn(d.extension)) d.problems = [];
  return differences;

  function compareType(was: TypeInfo, now: TypeInfo, wasCreated: TypeDeclaration, nowCreated: TypeDeclaration, element: ChangedElement): TypeSystemDifference[] {
    const result: TypeSystemDifference[] = [];
    const details: string[] = [];
    const problems: TypeSystemProblem[] = [];
    const at = nowCreated.location;

    if ((wasCreated.extends ?? '') !== (nowCreated.extends ?? '')) details.push(`extends ${wasCreated.extends ?? 'its default'} → ${nowCreated.extends ?? 'its default'}`);
    if (Boolean(wasCreated.abstract) !== Boolean(nowCreated.abstract)) details.push(nowCreated.abstract ? 'now abstract' : 'no longer abstract');

    let cardinalityChanged = false;
    if (wasCreated.relation && nowCreated.relation) {
      const ends: ['source' | 'target', RelationEnd, RelationEnd][] = [
        ['source', wasCreated.relation.source, nowCreated.relation.source],
        ['target', wasCreated.relation.target, nowCreated.relation.target],
      ];
      const shape = (r: NonNullable<TypeDeclaration['relation']>) => `${cardinality(r.source)}-to-${cardinality(r.target)}`;
      const shapeBefore = shape(wasCreated.relation);
      const shapeAfter = shape(nowCreated.relation);
      if (shapeBefore !== shapeAfter) {
        cardinalityChanged = true;
        details.push(`${shapeBefore} → ${shapeAfter}`);
        problems.push(
          problem(
            'cardinality-changed',
            'warning',
            `\`${nowCreated.code}\` was ${shapeBefore} and is now ${shapeAfter}. ${UPDATE} moves no links: a one-to-many relation keeps them in a column of the "many" side's table, a many-to-many one in a link table of its own, and the links stored the old way stay there.`,
            at,
          ),
        );
      }
      for (const [side, before, after] of ends) {
        if (lower(before.type) !== lower(after.type)) details.push(`${side} type ${before.type} → ${after.type}`);
        if (before.ordered !== after.ordered) details.push(`${side} ${after.ordered ? 'now ordered' : 'no longer ordered'}`);
        if (before.qualifier && after.qualifier && before.qualifier !== after.qualifier) {
          details.push(`${side} qualifier ${before.qualifier} → ${after.qualifier}`);
          const owner = (side === 'source' ? nowCreated.relation.target : nowCreated.relation.source).type;
          const qualifierAt = attributeLocation(after.qualifier, owner, nowCreated.code) ?? after.location;
          problems.push(
            problem(
              'qualifier-renamed',
              'warning',
              `The ${side} end of \`${nowCreated.code}\` was \`${before.qualifier}\`. ${UPDATE} matches attributes by qualifier, so \`${after.qualifier}\` is a new attribute of \`${owner}\` and the links stored under \`${before.qualifier}\` stay where they are.`,
              qualifierAt,
            ),
          );
        }
      }
    }

    if (!cardinalityChanged && (now.kind === 'item' || now.kind === 'relation')) {
      const deploymentBefore = effectiveDeployment(before, was);
      const deploymentAfter = effectiveDeployment(after, now);
      if (deploymentBefore && deploymentAfter && !sameDeployment(deploymentBefore, deploymentAfter)) {
        const viaExtends = deploymentAfter.of !== lower(now.code) || deploymentBefore.of !== lower(was.code);
        details.push(`stored in ${describe(deploymentBefore)} → ${describe(deploymentAfter)}`);
        const keeps =
          deploymentBefore.table === 'genericitems'
            ? 'its existing items stay in genericitems'
            : `an existing type keeps the table and typecode it has in the database (the platform logs that the change "won't be performed"), so its items stay in ${deploymentBefore.table}`;
        problems.push(
          problem(
            'deployment-changed',
            'warning',
            `\`${now.code}\` is stored in ${describe(deploymentBefore)} on the base branch and in ${describe(deploymentAfter)} now${viaExtends ? ' (through `extends`)' : ''}. ${UPDATE} moves no rows: ${keeps}.`,
            (viaExtends ? nowCreated.location : nowCreated.deployment?.location) ?? nowCreated.location,
          ),
        );
      }
    }

    if (now.kind === 'enum') {
      const values = new Set(now.enumValues.map((v) => lower(v.code)));
      const valuesBefore = new Set(was.enumValues.map((v) => lower(v.code)));
      const removed = new Set<string>();
      for (const value of was.enumValues) {
        if (values.has(lower(value.code)) || removed.has(lower(value.code))) continue;
        removed.add(lower(value.code));
        const parent = now.declarations.find((d) => d.extension === value.extension) ?? nowCreated;
        result.push({
          element: 'enum-value',
          change: 'removed',
          name: `${now.code}.${value.code}`,
          extension: value.extension,
          location: parent.location,
          details: [],
          problems: [
            problem(
              'enum-value-removed',
              'info',
              `The value \`${value.code}\` of \`${now.code}\` is removed. ${UPDATE} deletes no enumeration value: it stays in the database, and the items that have it keep it.`,
              parent.location,
            ),
          ],
        });
      }
      const added = new Set<string>();
      for (const value of now.enumValues) {
        if (valuesBefore.has(lower(value.code)) || added.has(lower(value.code))) continue;
        added.add(lower(value.code));
        result.push({ element: 'enum-value', change: 'added', name: `${now.code}.${value.code}`, extension: value.extension, location: value.location, details: [], problems: [] });
      }
    }

    const indexesBefore = indexesOf(was);
    for (const index of indexesOf(now).values()) {
      const old = indexesBefore.get(lower(index.name));
      const name = `${now.code} ${index.name}`;
      const extension = now.declarations.find((d) => d.indexes?.includes(index))?.extension ?? nowCreated.extension;
      if (old && old.unique === index.unique && sameList(old.keys, index.keys)) continue;
      const indexDetails = old ? [old.unique !== index.unique ? (index.unique ? 'now unique' : 'no longer unique') : '', !sameList(old.keys, index.keys) ? `keys ${old.keys.join(', ')} → ${index.keys.join(', ')}` : ''].filter(Boolean) : [];
      const indexProblems =
        // Rows unique on the old keys stay unique with more keys: only a new or narrower unique index can fail.
        index.unique && !(old?.unique && containsAll(index.keys, old.keys))
          ? [
              problem(
                'unique-index-added',
                'warning',
                `A unique index on \`${now.code}\` (${index.keys.join(', ')}), which has items already. ${UPDATE} creates it on the existing table; items that already share these values make creating the index fail.`,
                index.location,
              ),
            ]
          : [];
      result.push({ element: 'index', change: old ? 'changed' : 'added', name, extension, location: index.location, details: indexDetails, problems: indexProblems });
    }
    for (const [key, index] of indexesBefore) {
      if (!indexesOf(now).has(key)) result.push({ element: 'index', change: 'removed', name: `${now.code} ${index.name}`, extension: nowCreated.extension, location: nowCreated.location, details: [], problems: [] });
    }

    if (details.length || problems.length) result.unshift({ element, change: 'changed', name: nowCreated.code, extension: nowCreated.extension, location: at, details, problems });
    return result;
  }

  function attributeLocation(qualifier: string, owner: string, relation: string): Location | undefined {
    return after.get(owner)?.attributes.find((a) => a.relation === relation && a.qualifier === qualifier)?.location;
  }

  function compareAttribute(key: string, owner: string): TypeSystemDifference[] {
    const qualifier = key.slice(owner.length + 1);
    const ownerBefore = before.get(owner);
    const ownerAfter = after.get(owner);
    // A type added or removed is one difference; its attributes aren't listed apart.
    if (!ownerBefore?.creator || !ownerAfter?.creator) return [];
    const was = effectiveAttribute(ownerBefore, qualifier);
    const now = effectiveAttribute(ownerAfter, qualifier);
    if (!was && !now) return [];
    const name = `${ownerAfter.code}.${(now ?? was)!.qualifier}`;
    // A relation's ends come and go with the relation, and are compared there.
    if ((was?.relation && !now) || (now?.relation && !was)) return [];
    if (was && !now) {
      const parent = ownerAfter.declarations.find((d) => d.extension === was.extension && d.kind === 'item') ?? ownerAfter.creator;
      // Moved up to a supertype: the type still has it, by the same qualifier, so the same column.
      const inherited = after.findAttribute(ownerAfter.code, qualifier);
      if (inherited && !inherited.attribute.relation) {
        return [{ element: 'attribute', change: 'removed', name, extension: was.extension, location: parent.location, details: [`type ${was.type}`, `now inherited from ${inherited.declaredOn}`], problems: [] }];
      }
      return [
        {
          element: 'attribute',
          change: 'removed',
          name,
          extension: was.extension,
          location: parent.location,
          details: [`type ${was.type}`],
          problems: [
            problem('attribute-removed', 'info', `\`${name}\` is removed. ${UPDATE} drops no column: the column and the values in it stay in the database, and so does the attribute's descriptor.`, parent.location),
          ],
        },
      ];
    }
    if (!was && now) return [{ element: 'attribute', change: 'added', name, extension: now.extension, location: now.location, details: [`type ${now.type}`], problems: [] }];
    if (!was || !now || was.relation || now.relation) return [];

    const details: string[] = [];
    const problems: TypeSystemProblem[] = [];
    const at = now.location;
    const typeBefore = was.type.replace(LOCALIZED, '');
    const typeAfter = now.type.replace(LOCALIZED, '');
    const localizedBefore = LOCALIZED.test(was.type);
    const localizedAfter = LOCALIZED.test(now.type);
    if (lower(typeBefore) !== lower(typeAfter)) {
      details.push(`type ${typeBefore} → ${typeAfter}`);
      problems.push(
        problem(
          'attribute-type-changed',
          'warning',
          `The type of \`${name}\` was \`${typeBefore}\`. ${UPDATE} changes the type in the type system but doesn't alter the existing column: it keeps its SQL type and the values in it. The column needs an ALTER TABLE by hand (or a new qualifier).`,
          at,
        ),
      );
    }
    if (localizedBefore !== localizedAfter) {
      details.push(localizedAfter ? 'now localized' : 'no longer localized');
      problems.push(
        problem(
          'localized-changed',
          'warning',
          `\`${name}\` is ${localizedAfter ? 'now localized' : 'no longer localized'}. Localized values are stored in the type's localized table, the others in its own table; ${UPDATE} adds the column it needs there and moves no values, so the existing ones stay where they were.`,
          at,
        ),
      );
    }
    // By database: a value added for one database changes nothing on the others.
    const columnsBefore = columnTypes(was);
    const columnsAfter = columnTypes(now);
    const columnChanges = [...new Set([...columnsBefore.keys(), ...columnsAfter.keys()])]
      .filter((database) => columnsBefore.get(database) !== columnsAfter.get(database))
      .sort()
      .map((database) => `${database ? `${database}: ` : ''}${columnsBefore.get(database) ?? 'default'} → ${columnsAfter.get(database) ?? 'default'}`);
    if (columnChanges.length) {
      details.push(`column type ${columnChanges.join(', ')}`);
      problems.push(
        problem(
          'column-type-changed',
          'warning',
          `The column type of \`${name}\` changed (${columnChanges.join(', ')}). ${UPDATE} doesn't alter an existing column: it keeps its SQL type and length until it's altered by hand.`,
          at,
        ),
      );
    }
    const persistenceBefore = lower(was.persistence ?? 'property');
    const persistenceAfter = lower(now.persistence ?? 'property');
    if (persistenceBefore !== persistenceAfter) {
      details.push(`persistence ${persistenceBefore} → ${persistenceAfter}`);
      // The platform takes a change from property or jalo to dynamic; for any other it keeps what the database has.
      const taken = persistenceAfter === 'dynamic' && (persistenceBefore === 'property' || persistenceBefore === 'jalo');
      if (!taken && !now.redeclare) {
        problems.push(
          problem(
            'persistence-changed',
            'warning',
            `The persistence of \`${name}\` was \`${persistenceBefore}\`. ${UPDATE} keeps the persistence type the database has for an existing attribute: of the changes, it takes only one from property or jalo to dynamic.`,
            at,
          ),
        );
      }
    }
    if (was.modifiers.optional !== 'false' && now.modifiers.optional === 'false') {
      details.push('now mandatory');
      problems.push(
        problem(
          'made-mandatory',
          'info',
          `\`${name}\` is now mandatory. ${UPDATE} fills in nothing: existing items keep no value (a default value applies to new items only), and saving one checks a mandatory attribute only when that attribute changes.`,
          at,
        ),
      );
    } else if (was.modifiers.optional === 'false' && now.modifiers.optional !== 'false') details.push('no longer mandatory');
    if (was.modifiers.unique !== 'true' && now.modifiers.unique === 'true') {
      details.push('now unique');
      problems.push(
        problem(
          'made-unique',
          'warning',
          `\`${name}\` is now unique. ${UPDATE} doesn't take that for an attribute that exists: the database keeps it as not unique, so the platform doesn't check it.`,
          at,
        ),
      );
    } else if (was.modifiers.unique === 'true' && now.modifiers.unique !== 'true') details.push('no longer unique');
    for (const modifier of new Set([...Object.keys(was.modifiers), ...Object.keys(now.modifiers)])) {
      if (modifier === 'optional' || modifier === 'unique') continue;
      if (was.modifiers[modifier] !== now.modifiers[modifier]) details.push(`${modifier} ${was.modifiers[modifier] ?? '–'} → ${now.modifiers[modifier] ?? '–'}`);
    }
    if ((was.defaultValue ?? '') !== (now.defaultValue ?? '')) details.push('default value changed');
    if ((was.attributeHandler ?? '') !== (now.attributeHandler ?? '')) details.push(`attribute handler ${was.attributeHandler ?? '–'} → ${now.attributeHandler ?? '–'}`);
    if (!details.length) return [];
    return [{ element: 'attribute', change: 'changed', name, extension: now.extension, location: at, details, problems }];
  }

  /** An attribute removed and one of the same type added to the same type: the second carries the warning, the first loses its own. */
  function markProbableRenames(found: TypeSystemDifference[]): void {
    const byOwner = new Map<string, { removed: TypeSystemDifference[]; added: TypeSystemDifference[] }>();
    for (const d of found) {
      if (d.element !== 'attribute' || d.change === 'changed') continue;
      const owner = lower(d.name.slice(0, d.name.lastIndexOf('.')));
      const entry = byOwner.get(owner) ?? { removed: [], added: [] };
      (d.change === 'removed' ? entry.removed : entry.added).push(d);
      byOwner.set(owner, entry);
    }
    for (const { removed, added } of byOwner.values()) {
      for (const gone of removed) {
        const type = lower(gone.details[0] ?? '');
        const sameType = added.filter((a) => lower(a.details[0] ?? '') === type);
        const othersOfType = removed.filter((r) => lower(r.details[0] ?? '') === type);
        if (sameType.length !== 1 || othersOfType.length !== 1) continue;
        const candidate = sameType[0]!;
        if (!candidate.location) continue;
        gone.problems = [];
        candidate.problems.push(
          problem(
            'probable-rename',
            'warning',
            `\`${gone.name}\` of the same type is removed: if this is a rename, the data stays in the old column. ${UPDATE} matches attributes by qualifier, so this one gets a new, empty column; the values need moving by hand.`,
            candidate.location,
          ),
        );
      }
    }
  }
}

/** All problems of the differences, in order. */
export function typeSystemProblems(differences: readonly TypeSystemDifference[]): TypeSystemProblem[] {
  return differences.flatMap((d) => d.problems);
}

function problem(code: TypeSystemProblemCode, severity: 'warning' | 'info', message: string, location: Location): TypeSystemProblem {
  return { code, severity, message, location };
}

/** The attribute as it ends up: the last declaration for the qualifier (a redeclare lower down wins). */
function effectiveAttribute(owner: TypeInfo, qualifier: string): AttributeDeclaration | undefined {
  return owner.attributes.filter((a) => lower(a.qualifier) === qualifier).at(-1);
}

/** An attribute's column types by database ('' for the one without a database). */
function columnTypes(attribute: AttributeDeclaration): Map<string, string> {
  const result = new Map<string, string>();
  for (const value of attribute.columnTypes ?? []) {
    const match = /^([^:\s]+): (.*)$/.exec(value);
    result.set(match ? lower(match[1]!) : '', match ? match[2]! : value);
  }
  return result;
}

function cardinality(end: RelationEnd): string {
  return lower(end.cardinality ?? 'many') === 'one' ? 'one' : 'many';
}

interface Deployment {
  table: string;
  typecode?: string;
  /** The type whose deployment it is. */
  of: string;
}

/** Where a type's items are stored: its own deployment, else the nearest supertype's, else genericitems. */
function effectiveDeployment(index: TypeIndex, type: TypeInfo): Deployment | undefined {
  for (const info of [type, ...index.superTypes(type.code)]) {
    const deployment = (info.creator?.deployment ?? info.declarations.find((d) => d.deployment)?.deployment) as TypeDeclaration['deployment'];
    if (deployment) return { table: lower(deployment.table), typecode: deployment.typecode.trim(), of: lower(info.code) };
    if (info.kind === 'relation') return undefined;
  }
  return type.kind === 'item' ? { table: 'genericitems', of: 'genericitem' } : undefined;
}

function sameDeployment(a: Deployment, b: Deployment): boolean {
  return a.table === b.table && (a.typecode ?? '') === (b.typecode ?? '');
}

function describe(d: Deployment): string {
  return d.typecode ? `${d.table} (typecode ${d.typecode})` : d.table;
}

function indexesOf(type: TypeInfo): Map<string, IndexDeclaration> {
  const result = new Map<string, IndexDeclaration>();
  for (const d of type.declarations) for (const index of d.indexes ?? []) result.set(lower(index.name), index);
  return result;
}

function containsAll(keys: readonly string[], of: readonly string[]): boolean {
  const set = new Set(keys.map(lower));
  return of.every((k) => set.has(lower(k)));
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => lower(v) === lower(b[i] ?? ''));
}
