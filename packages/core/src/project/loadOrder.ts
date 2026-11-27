// Load order of extensions, as the platform computes it:
// repeatedly take the alphabetically first extension whose requirements are already placed.
// Every extension implicitly requires `core`, and every non-platform extension requires all
// platform extensions. On the reference project (2211) this reproduces the server's
// "Extensions in dependency order" list for all platform extensions and the first half of
// the rest; after that SAP breaks ties between unrelated extensions differently. Extensions
// that depend on each other are always in the right order.

export interface OrderNode {
  name: string;
  requires: readonly string[];
  isPlatform: boolean;
  requiredByAll?: boolean;
}

export interface OrderResult {
  order: string[];
  /** Extensions left over because of a dependency cycle, alphabetically. */
  cyclic: string[];
}

export function computeLoadOrder(nodes: readonly OrderNode[]): OrderResult {
  const names = new Set(nodes.map((n) => n.name));
  const platform = nodes.filter((n) => n.isPlatform).map((n) => n.name);
  const requiredByAll = nodes.filter((n) => n.requiredByAll || n.name === 'core').map((n) => n.name);

  const dependencies = new Map<string, Set<string>>();
  for (const node of nodes) {
    const deps = new Set(node.requires.filter((r) => names.has(r)));
    for (const name of requiredByAll) deps.add(name);
    if (!node.isPlatform) for (const name of platform) deps.add(name);
    deps.delete(node.name);
    // An extension that everything requires can't wait for the others.
    if (requiredByAll.includes(node.name)) for (const name of requiredByAll) deps.delete(name);
    dependencies.set(node.name, deps);
  }

  const dependents = new Map<string, string[]>([...names].map((n) => [n, []]));
  const remaining = new Map<string, number>();
  for (const [name, deps] of dependencies) {
    remaining.set(name, deps.size);
    for (const dep of deps) dependents.get(dep)?.push(name);
  }

  const ready = new MinQueue([...names].filter((n) => remaining.get(n) === 0));
  const order: string[] = [];
  for (let next = ready.pop(); next !== undefined; next = ready.pop()) {
    order.push(next);
    for (const dependent of dependents.get(next) ?? []) {
      const left = (remaining.get(dependent) ?? 0) - 1;
      remaining.set(dependent, left);
      if (left === 0) ready.push(dependent);
    }
  }

  const placed = new Set(order);
  const cyclic = [...names].filter((n) => !placed.has(n)).sort(compareNames);
  return { order: [...order, ...cyclic], cyclic };
}

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Binary heap of names, smallest first. */
class MinQueue {
  private readonly items: string[] = [];

  constructor(initial: string[]) {
    for (const item of initial) this.push(item);
  }

  push(item: string): void {
    const items = this.items;
    items.push(item);
    for (let i = items.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (compareNames(items[parent]!, items[i]!) <= 0) break;
      [items[parent], items[i]] = [items[i]!, items[parent]!];
      i = parent;
    }
  }

  pop(): string | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0 && last !== undefined) {
      items[0] = last;
      for (let i = 0; ; ) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && compareNames(items[left]!, items[smallest]!) < 0) smallest = left;
        if (right < items.length && compareNames(items[right]!, items[smallest]!) < 0) smallest = right;
        if (smallest === i) break;
        [items[smallest], items[i]] = [items[i]!, items[smallest]!];
        i = smallest;
      }
    }
    return top;
  }
}
