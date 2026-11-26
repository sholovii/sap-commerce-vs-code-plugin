// Jars that repeat another library's classes: a vendor's `-all.jar` with Jackson in it, SAP's
// ybootstrap.jar with Jaxen. Red Hat Java doesn't keep the order of the jars it's given, so the
// bundle's copy of a class may win, decompiled, over the library's own jar and its sources. The
// setup lists a copy of such a bundle without those classes instead (in this extension's
// storage), so they come from the library's jar. A jar counts as a bundle when it has nearly all
// of another jar's classes (90%) and at least 10 of its own; then every class it shares with a
// jar that isn't a bundle is left out of its copy (a vendor's jar may carry only part of a
// library). Two jars with nearly the same classes (two copies of one API) are left as they are,
// and so are classes only bundles have.
import { readJarEntries, type JarEntry } from './classFile';

export interface BundledJar {
  jar: string;
  /** The jars whose classes it repeats. */
  hides: string[];
  /** Its entries those jars have, to leave out of the copy. */
  repeated: string[];
}

/** Share of a jar's classes another jar must have to count as bundling it. */
const BUNDLED_SHARE = 0.9;
/** Classes of its own a bundle has, besides those it repeats. */
const OWN_CLASSES = 10;

function classesOf(entries: readonly JarEntry[]): Set<string> {
  const classes = new Set<string>();
  for (const { name } of entries) if (name.endsWith('.class') && !name.startsWith('META-INF/') && !name.endsWith('module-info.class')) classes.add(name);
  return classes;
}

/** The jars of `jars` that repeat others' classes, and which. */
export function bundledJars(jars: readonly string[], entriesOf: (jar: string) => readonly JarEntry[] = readJarEntries): BundledJar[] {
  const classes = jars.map((jar) => classesOf(entriesOf(jar)));
  // Which jars have each class: most classes are in one jar only.
  const owners = new Map<string, number | number[]>();
  classes.forEach((set, index) => {
    for (const name of set) {
      const known = owners.get(name);
      if (known === undefined) owners.set(name, index);
      else if (typeof known === 'number') owners.set(name, [known, index]);
      else known.push(index);
    }
  });
  // Classes two jars share, by pair.
  const shared = new Map<string, number>();
  for (const known of owners.values()) {
    if (typeof known === 'number') continue;
    for (let i = 0; i < known.length; i++) {
      for (let j = i + 1; j < known.length; j++) {
        const key = `${known[i]}:${known[j]}`;
        shared.set(key, (shared.get(key) ?? 0) + 1);
      }
    }
  }
  const bundles = new Set<number>();
  for (const [key, count] of shared) {
    const [a, b] = key.split(':').map(Number) as [number, number];
    const aHasB = count >= BUNDLED_SHARE * classes[b]!.size && classes[a]!.size - count >= OWN_CLASSES;
    const bHasA = count >= BUNDLED_SHARE * classes[a]!.size && classes[b]!.size - count >= OWN_CLASSES;
    if (aHasB && !bHasA) bundles.add(a);
    if (bHasA && !aHasB) bundles.add(b);
  }
  return [...bundles].sort((a, b) => a - b).map((bundle) => {
    const libraries = new Set<number>();
    const repeated: string[] = [];
    for (const name of classes[bundle]!) {
      const known = owners.get(name);
      if (typeof known === 'number' || !known) continue;
      const others = known.filter((i) => i !== bundle && !bundles.has(i));
      if (others.length === 0) continue;
      repeated.push(name);
      for (const i of others) libraries.add(i);
    }
    return { jar: jars[bundle]!, hides: [...libraries].sort((a, b) => a - b).map((l) => jars[l]!), repeated };
  }).filter((b) => b.repeated.length > 0);
}
