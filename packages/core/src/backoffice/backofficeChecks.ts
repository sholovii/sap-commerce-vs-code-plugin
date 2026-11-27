// Checks of Backoffice config: unknown types and attributes, and merge-by and parent that
// don't fit. Problems are reported only in the files of `context.isOwn` extensions.
import { isFullyKnown, referencedType } from '../impex/analysis';
import type { BackofficeFile, BackofficeReference } from './backofficeConfig';
import type { ProblemData } from '../checks';
import type { Location } from '../text';
import type { TypeIndex, TypeInfo } from '../typeSystem/typeIndex';

export type BackofficeProblemCode = 'unknown-type' | 'unknown-attribute' | 'unknown-merge-by' | 'parent-not-supertype' | 'unknown-parent-module';

export interface BackofficeProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: BackofficeProblemCode;
  message: string;
  location: Location;
  /** For the quick fix: the type of an unknown attribute. */
  data?: ProblemData;
}

export interface BackofficeCheckContext {
  platformInstalled: boolean;
  isOwn(extension: string): boolean;
  /** Names of the loaded extensions, for parent with merge-by="module". */
  extensions: ReadonlySet<string>;
}

/** What contexts are merged by, as SAP's own config uses it. */
export const MERGE_BY_VALUES = ['type', 'module', 'principal', 'source', 'component', 'authority'];
const lower = (s: string) => s.toLowerCase();

export function checkBackoffice(files: readonly BackofficeFile[], types: TypeIndex, context: BackofficeCheckContext): BackofficeProblem[] {
  const problems: BackofficeProblem[] = [];
  for (const file of files) {
    if (!context.isOwn(file.extension)) continue;
    for (const reference of file.references) {
      if (reference.kind === 'type') checkType(problems, reference, types, context);
      else checkAttribute(problems, reference, types);
    }
    for (const c of file.contexts) {
      if (c.mergeBy !== undefined && !MERGE_BY_VALUES.includes(c.mergeBy) && c.mergeByLocation) {
        problems.push({ severity: 'warning', code: 'unknown-merge-by', message: `merge-by is one of ${MERGE_BY_VALUES.join(', ')}`, location: c.mergeByLocation });
      }
      if (!c.parent || c.parent === 'auto' || !c.parentLocation) continue;
      if (c.mergeBy === 'type' && c.type) {
        const type = types.get(c.type);
        const parent = types.get(c.parent);
        if (type && parent && !types.superTypes(type.code).includes(parent)) {
          problems.push({
            severity: 'warning',
            code: 'parent-not-supertype',
            message: `${parent.code} isn't a supertype of ${type.code}${type === parent ? '' : `, which extends ${types.superTypes(type.code).map((t) => t.code).slice(0, 3).join(' → ') || 'nothing known'}`}`,
            location: c.parentLocation,
          });
        }
      } else if (c.mergeBy === 'module' && !context.extensions.has(c.parent) && !types.get(c.parent)) {
        problems.push({ severity: 'warning', code: 'unknown-parent-module', message: `No loaded extension is called ${c.parent}`, location: c.parentLocation });
      }
    }
  }
  return problems;
}

function checkType(problems: BackofficeProblem[], reference: BackofficeReference, types: TypeIndex, context: BackofficeCheckContext): void {
  if (types.get(reference.value) || !context.platformInstalled) return;
  // A context type may also name a component's own context (quicklist) or a wizard.
  if (reference.role === 'context' && (/^[a-z]/.test(reference.value) || /Wizard$/.test(reference.value))) return;
  problems.push({ severity: 'warning', code: 'unknown-type', message: `Unknown type "${reference.value}"`, location: reference.location });
}

function checkAttribute(problems: BackofficeProblem[], reference: BackofficeReference, types: TypeIndex): void {
  let owner: TypeInfo | undefined = reference.owner ? types.get(reference.owner) : undefined;
  let offset = 0;
  for (const segment of reference.value.split('.')) {
    if (!owner) return;
    const found = types.findAttribute(owner.code, segment);
    if (!found) {
      // Fine if a subtype has it: the context applies to subtypes too.
      if (!isFullyKnown(types, owner) || hasOnSubtype(types, owner, segment)) return;
      const start = reference.location.range.start;
      problems.push({
        severity: 'warning',
        code: 'unknown-attribute',
        message: `"${segment}" isn't an attribute of ${owner.code} or its supertypes`,
        data: { owner: owner.code },
        location: {
          file: reference.location.file,
          range: { start: { line: start.line, character: start.character + offset }, end: { line: start.line, character: start.character + offset + segment.length } },
        },
      });
      return;
    }
    owner = referencedType(types, owner, segment);
    offset += segment.length + 1;
  }
}

function hasOnSubtype(types: TypeIndex, type: TypeInfo, qualifier: string): boolean {
  const pending = [...types.subTypes(type.code)];
  for (let t = pending.shift(); t; t = pending.shift()) {
    if (t.attributes.some((a) => lower(a.qualifier) === lower(qualifier))) return true;
    pending.push(...types.subTypes(t.code));
  }
  return false;
}
