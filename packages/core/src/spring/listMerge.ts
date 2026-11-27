// ListMergeDirectiveBeanPostProcessor's two steps on a list (AddListProcessor, then
// SortListProcessor), read in their class files: append `add`; then, when any of the after or
// before properties is set (even to an empty list), take the first place the list has `add` (by
// equals); behind the highest index of the named beans (getBean), of the values and of the
// instances of the classes (searched from the end; a class found wins over the names), insert it
// and take out the old place; then the lowest index of the before ones (a class searched from the
// start, only below the old place): when that is below the old place, the old place is taken out
// (it must be `add` itself, or the platform fails) and `add` goes there, or first when none of them
// is in the list.

type Identity = unknown;

/** How a directive's `add` was placed. */
export interface ListMergeResult {
  moved?: 'after' | 'before' | 'first';
  /** Why where it ends up isn't known. */
  placementUnknown?: string;
  /** Why the platform fails on it. */
  fails?: string;
}

/** afterBeanNames and the like: what `add` goes behind or in front of. */
export interface Placement {
  beanNames?: string[];
  values?: string[];
  classes?: string[];
}

/** What SortListProcessor needs of a list's items. */
export interface ListProbes<T> {
  key(item: T): Identity;
  /** The identity of the bean a name gives (getBean); undefined when there's no such bean. */
  bean(name: string): Identity | undefined;
  value(text: string): Identity;
  /** Whether an item is an instance of a class; undefined when that can't be told. */
  isA(item: T, className: string): boolean | undefined;
}

/**
 * ListMergeDirectiveBeanPostProcessor on a list: append `add`, then move it as the directive's
 * after and before properties say (SortListProcessor). Returns how it went.
 */
export function mergeIntoList<T>(
  list: T[],
  add: T,
  after: Placement | undefined,
  before: Placement | undefined,
  probes: ListProbes<T>,
): ListMergeResult {
  list.push(add);
  if (!after && !before) return {};
  const result: ListMergeResult = {};
  const addKey = probes.key(add);
  const indexOf = (key: Identity) => list.findIndex((t) => probes.key(t) === key);
  const idx = indexOf(addKey);
  const unknown = (className: string) => (result.placementUnknown ??= `whether the list's items are instances of \`${className}\` isn't known (a class that can't be read)`);
  if (after) {
    let h = -1;
    for (const name of after.beanNames ?? []) {
      const key = probes.bean(name);
      if (key !== undefined) h = Math.max(h, indexOf(key));
    }
    if (after.classes?.length) {
      // From the end: the last instance of any of them, whatever the names found.
      found: for (let i = list.length - 1; i >= 0; i--) {
        for (const c of after.classes) {
          const is = probes.isA(list[i]!, c);
          if (is === undefined) unknown(c);
          if (is) {
            h = i;
            break found;
          }
        }
      }
    }
    for (const v of after.values ?? []) h = Math.max(h, indexOf(probes.value(v)));
    if (h > idx) {
      if (h + 1 >= list.length) list.push(add);
      else list.splice(h + 1, 0, add);
      list.splice(idx, 1);
      result.moved = 'after';
    }
  }
  if (before) {
    let l = -1;
    const lower = (i: number) => {
      if (i >= 0 && (l === -1 || i < l)) l = i;
    };
    for (const name of before.beanNames ?? []) {
      const key = probes.bean(name);
      if (key !== undefined) lower(indexOf(key));
    }
    if (before.classes?.length) {
      found: for (let i = 0; i < list.length && i < idx && (l < 0 || i < l); i++) {
        for (const c of before.classes) {
          const is = probes.isA(list[i]!, c);
          if (is === undefined) unknown(c);
          if (is) {
            l = i;
            break found;
          }
        }
      }
    }
    for (const v of before.values ?? []) lower(indexOf(probes.value(v)));
    if (l < idx) {
      const removed = list.splice(idx, 1)[0]!;
      if (probes.key(removed) !== addKey) {
        // Preconditions.checkArgument: what it takes out must be `add`, which the after part moved.
        list.splice(idx, 0, removed);
        result.fails = 'its after and before properties both move `add`, and the platform fails on that';
        return result;
      }
      list.splice(l < 0 ? 0 : l, 0, add);
      result.moved = l < 0 ? 'first' : 'before';
    }
  }
  return result;
}

