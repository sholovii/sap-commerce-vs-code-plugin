// Sources of the third-party libraries Red Hat Java can't find sources for by itself. It
// identifies a jar by its only META-INF/maven/.../pom.properties, or else by its SHA-1 on
// search.maven.org, which doesn't answer: jars built without Maven (Spring's, Tomcat's,
// Groovy's) open decompiled. These are identified here without that service: name and version
// from the file name (or the manifest), group from the class packages, the artifact id itself,
// or an identified jar in the same folder. Each guess is checked against the repository's
// `<artifact>-<version>.jar.sha1`, so only the exact build counts. Guesses send names, so only
// jars SAP ships get them; the project's own jars are looked up by SHA-1 only, a few per run, on
// Maven Central's search. What was found (and what wasn't) is kept by SHA-1, so each jar is
// asked about once; sources jars are checked against their `.sha1` and kept in one folder that
// workspaces share, in Maven's layout.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { forEachJarFile, readJarEntries } from './classFile';

export interface MavenCoordinates {
  group: string;
  artifact: string;
  version: string;
}

export interface JarFacts {
  /** The coordinates of its only pom.properties: Red Hat Java finds its sources itself. */
  declared?: MavenCoordinates;
  /** pom.properties of several artifacts: a bundle of libraries. */
  bundle: boolean;
  /** It has SAP's classes (de.hybris, com.sap, com.hybris), which have no public sources. */
  sap: boolean;
  /** Package prefixes of 2 to 4 segments, those with the most classes first, then the longer. */
  packages: string[];
  /** The manifest's Implementation-Version or Bundle-Version. */
  manifestVersion?: string;
  /** Groups the manifest suggests: Implementation-Vendor-Id, Bundle-SymbolicName and that without its last part. */
  manifestGroups?: string[];
}

const POM_PROPERTIES = /^META-INF\/maven\/[^/]+\/[^/]+\/pom\.properties$/;
const SAP_PACKAGES = ['de/hybris/', 'com/sap/', 'com/hybris/'];

/** What a jar says about itself. Undefined when it isn't a readable jar. */
export function libraryFacts(jar: string): JarFacts | undefined {
  const entries = readJarEntries(jar);
  if (entries.length === 0) return undefined;
  const poms = entries.filter((e) => POM_PROPERTIES.test(e.name));
  const manifest = entries.find((e) => e.name === 'META-INF/MANIFEST.MF');
  const counts = new Map<string, number>();
  let sap = false;
  for (const { name } of entries) {
    if (!name.endsWith('.class') || name.startsWith('META-INF/') || name.endsWith('module-info.class')) continue;
    if (!sap && SAP_PACKAGES.some((p) => name.startsWith(p))) sap = true;
    const folders = name.split('/').slice(0, -1);
    for (let depth = 2; depth <= Math.min(4, folders.length); depth++) {
      const prefix = folders.slice(0, depth).join('.');
      counts.set(prefix, (counts.get(prefix) ?? 0) + 1);
    }
  }
  const packages = [...counts].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length).map(([p]) => p);
  const facts: JarFacts = { bundle: poms.length > 1, sap, packages: packages.slice(0, 6) };
  const wanted = [...(poms.length === 1 ? poms : []), ...(manifest ? [manifest] : [])];
  forEachJarFile(jar, wanted, (name, data) => {
    const text = data.toString('latin1');
    if (name === 'META-INF/MANIFEST.MF') {
      // Long lines go on after a newline and a space.
      const manifest = text.replace(/\r?\n /g, '');
      const header = (key: string) => new RegExp(`^${key}:\\s*([^;\\s]+)`, 'm').exec(manifest)?.[1];
      const version = header('Implementation-Version') ?? header('Bundle-Version');
      if (version) facts.manifestVersion = version;
      const symbolicName = header('Bundle-SymbolicName');
      const groups = [header('Implementation-Vendor-Id'), symbolicName, symbolicName?.replace(/\.[^.]+$/, '')].filter((g): g is string => !!g && g.includes('.'));
      if (groups.length) facts.manifestGroups = [...new Set(groups)];
      return;
    }
    const value = (key: string) => new RegExp(`^${key}\\s*[=:]\\s*(.+?)\\s*$`, 'm').exec(text)?.[1];
    const group = value('groupId');
    const artifact = value('artifactId');
    const version = value('version');
    if (group && artifact && version) facts.declared = { group, artifact, version };
  });
  return facts;
}

/** Whether Red Hat Java can't find the jar's sources by itself, and they may be public. */
export function needsLookup(facts: JarFacts): boolean {
  return !facts.declared && !facts.sap;
}

/**
 * Artifact ids and versions a jar's file name may stand for: `spring-core-6.2.19.jar` →
 * spring-core 6.2.19; `log4j-1.2-api-2.24.3.jar` also log4j-1.2-api 2.24.3. A name without a
 * version takes the manifest's.
 */
export function namesAndVersions(file: string, manifestVersion?: string): { artifact: string; version: string }[] {
  const base = path.basename(file).replace(/\.jar$/i, '');
  const splits = [...base.matchAll(/-(?=\d)/g)].map((m) => m.index);
  const found = new Map<string, { artifact: string; version: string }>();
  for (const at of [splits[0], splits.at(-1)]) {
    if (at === undefined || at === 0) continue;
    const artifact = base.slice(0, at);
    const version = base.slice(at + 1);
    found.set(`${artifact}:${version}`, { artifact, version });
  }
  if (found.size === 0 && manifestVersion) found.set(base, { artifact: base, version: manifestVersion });
  return [...found.values()];
}

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/;
const MAX_GUESSES = 12;

/**
 * Coordinates a jar may have, most likely first. Groups come from its manifest, its packages and
 * its artifact id; jars identified in the same folder add theirs (and their versions, for names without
 * one), with the artifact id prefixed the way theirs is: Tomcat's `catalina.jar` is
 * org.apache.tomcat:tomcat-catalina.
 */
export function guesses(file: string, facts: JarFacts, neighbours: readonly MavenCoordinates[] = []): MavenCoordinates[] {
  let names = namesAndVersions(file, facts.manifestVersion);
  const base = path.basename(file).replace(/\.jar$/i, '');
  const neighbourVersions = [...new Set(neighbours.map((n) => n.version))];
  if (neighbours.length > 0 && !/-\d/.test(base)) names = [...names, ...neighbourVersions.map((version) => ({ artifact: base, version }))];
  const neighbourGroups = [...new Set(neighbours.map((n) => n.group))];
  const result = new Map<string, MavenCoordinates>();
  const add = (group: string, artifact: string, version: string) => {
    if (![...group.split('.'), artifact, version].every((s) => SEGMENT.test(s))) return;
    result.set(`${group}:${artifact}:${version}`, { group, artifact, version });
  };
  for (const { artifact, version } of names) {
    for (const group of neighbourGroups) {
      const prefix = group.split('.').at(-1)!;
      add(group, artifact.startsWith(`${prefix}-`) ? artifact : `${prefix}-${artifact}`, version);
      add(group, artifact, version);
    }
    for (const group of [...(facts.manifestGroups ?? []), ...facts.packages, artifact]) add(group, artifact, version);
  }
  return [...result.values()].slice(0, MAX_GUESSES);
}

// --- Looking libraries up --------------------------------------------------------------------

/** An HTTP GET: the status and the body (empty unless 200). Status 0 when the request failed. */
export type Fetch = (url: string) => Promise<{ status: number; body: Buffer }>;

/** Maven Central, and its search by SHA-1 (the one that answers; search.maven.org doesn't). */
export const MAVEN_CENTRAL = 'https://repo1.maven.org/maven2';
export const MAVEN_CENTRAL_SEARCH = 'https://central.sonatype.com/solrsearch/select';
/** The search blocks a client for an hour after about 100 queries: a few per run. */
export const SEARCH_BUDGET = 20;
/** A jar nothing was found for is asked about again after this long. */
const RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

export interface LibraryCache {
  version: 1;
  /** By jar: its size and time when hashed, and its SHA-1. */
  files: Record<string, { size: number; mtime: number; sha1: string }>;
  /** By SHA-1: the artifact (null: none found), whether its sources were downloaded or the repository has none, and when. */
  artifacts: Record<string, { coordinates: MavenCoordinates | null; sources?: 'downloaded' | 'missing'; checked: number }>;
}

export function emptyLibraryCache(): LibraryCache {
  return { version: 1, files: {}, artifacts: {} };
}

export function readLibraryCache(file: string): LibraryCache {
  try {
    const cache = JSON.parse(readFileSync(file, 'utf8')) as LibraryCache;
    if (cache.version === 1 && cache.files && cache.artifacts) return cache;
  } catch {
    // None yet, or unreadable: start again.
  }
  return emptyLibraryCache();
}

export function writeLibraryCache(file: string, cache: LibraryCache): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.partial`, JSON.stringify(cache));
  renameSync(`${file}.partial`, file);
}

/** Where an artifact's sources jar is kept under `storageDir`: Maven's layout. */
export function sourcesJarPath(storageDir: string, c: MavenCoordinates): string {
  return path.join(storageDir, ...c.group.split('.'), c.artifact, c.version, `${c.artifact}-${c.version}-sources.jar`);
}

function artifactUrl(repository: string, c: MavenCoordinates, suffix: string): string {
  return `${repository.replace(/\/+$/, '')}/${c.group.split('.').map(encodeURIComponent).join('/')}/${encodeURIComponent(c.artifact)}/${encodeURIComponent(c.version)}/${encodeURIComponent(`${c.artifact}-${c.version}${suffix}`)}`;
}

function sha1Of(data: Buffer): string {
  return createHash('sha1').update(data).digest('hex');
}

/** A jar's SHA-1, hashed again only when its size or time changed. */
function jarSha1(jar: string, cache: LibraryCache): string | undefined {
  try {
    const stat = statSync(jar);
    const known = cache.files[jar];
    if (known && known.size === stat.size && known.mtime === stat.mtimeMs) return known.sha1;
    const hash = createHash('sha1');
    const fd = openSync(jar, 'r');
    try {
      const buffer = Buffer.alloc(1 << 20);
      let read: number;
      while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, read));
    } finally {
      closeSync(fd);
    }
    const sha1 = hash.digest('hex');
    cache.files[jar] = { size: stat.size, mtime: stat.mtimeMs, sha1 };
    return sha1;
  } catch {
    return undefined;
  }
}

/** The first word of a `.sha1` file, if it's a SHA-1. */
function checksumIn(body: Buffer): string | undefined {
  const word = body.toString('latin1').trim().split(/\s+/)[0]?.toLowerCase();
  return word && /^[0-9a-f]{40}$/.test(word) ? word : undefined;
}

/** Runs `each` over `items`, `limit` at a time. */
async function inPool<T>(items: readonly T[], limit: number, each: (item: T) => Promise<void>, cancelled?: () => boolean): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !cancelled?.()) await each(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export interface LibrarySourcesInput {
  /** The classpath's jars. */
  jars: readonly string[];
  /** Those of the project's own extensions: looked up by SHA-1 only. */
  ownJars: ReadonlySet<string>;
  /** Where sources jars are kept. */
  storageDir: string;
  cache: LibraryCache;
  /** A repository in Maven's layout. */
  repository: string;
  /** The search by SHA-1; none for a repository other than Maven Central. */
  search?: string;
  /** SHA-1 searches allowed in this run. */
  searchBudget?: number;
  fetch: Fetch;
  concurrency?: number;
  now?: number;
  /** After each jar looked up or sources jar downloaded. */
  progress?: (message: string) => void;
  cancelled?: () => boolean;
}

export interface LibrarySourcesResult {
  /** Jar → its sources jar, for every jar whose sources are here (downloaded now or before). */
  sources: Record<string, string>;
  /** Jars that needed looking up. */
  candidates: number;
  downloaded: number;
  /** Identified, but the repository has no sources jar. */
  missing: number;
  /** Nothing found. */
  unknown: number;
  /** Not looked up this time: the search allowed no more. */
  pending: number;
}

/** The jars Red Hat Java can't find sources for and that may have public ones. */
export function libraryCandidates(jars: readonly string[]): string[] {
  return jars.filter((jar) => {
    const facts = libraryFacts(jar);
    return facts !== undefined && needsLookup(facts);
  });
}

/** Jar → sources jar from what was downloaded before, without asking anything: for the setup. */
export function knownLibrarySources(jars: readonly string[], storageDir: string, cache: LibraryCache): Record<string, string> {
  const sources: Record<string, string> = {};
  for (const jar of jars) {
    const known = cache.files[jar];
    if (!known) continue;
    try {
      const stat = statSync(jar);
      if (stat.size !== known.size || stat.mtimeMs !== known.mtime) continue;
    } catch {
      continue;
    }
    const artifact = cache.artifacts[known.sha1];
    if (artifact?.coordinates && artifact.sources === 'downloaded') {
      const file = sourcesJarPath(storageDir, artifact.coordinates);
      if (existsSync(file)) sources[jar] = file;
    }
  }
  return sources;
}

/** Identifies the jars that need it, downloads their sources jars, and says which jar has which. */
export async function fetchLibrarySources(input: LibrarySourcesInput): Promise<LibrarySourcesResult> {
  const { cache, fetch } = input;
  const now = input.now ?? Date.now();
  const concurrency = input.concurrency ?? 6;
  const repository = input.repository.replace(/\/+$/, '');
  const facts = new Map<string, JarFacts>();
  const sha1s = new Map<string, string>();
  for (const jar of input.jars) {
    const f = libraryFacts(jar);
    if (!f || !needsLookup(f)) continue;
    const sha1 = jarSha1(jar, cache);
    if (!sha1) continue;
    facts.set(jar, f);
    sha1s.set(jar, sha1);
  }
  const candidates = [...facts.keys()];
  const identified = new Map<string, MavenCoordinates>();
  const fresh = (jar: string) => {
    const known = cache.artifacts[sha1s.get(jar)!];
    return known && (known.coordinates !== null || now - known.checked < RETRY_AFTER_MS) ? known : undefined;
  };
  for (const jar of candidates) {
    const known = fresh(jar)?.coordinates;
    if (known) identified.set(jar, known);
  }
  const toFind = candidates.filter((jar) => !fresh(jar));

  // Guesses, checked against the repository's checksums; only for jars SAP ships.
  const tryGuesses = async (jar: string, neighbours: MavenCoordinates[]) => {
    for (const guess of guesses(jar, facts.get(jar)!, neighbours)) {
      if (input.cancelled?.()) return;
      const { status, body } = await fetch(artifactUrl(repository, guess, '.jar.sha1'));
      if (status === 200 && checksumIn(body) === sha1s.get(jar)) {
        identified.set(jar, guess);
        return;
      }
    }
  };
  const guessable = toFind.filter((jar) => !input.ownJars.has(jar));
  await inPool(guessable, concurrency, async (jar) => {
    await tryGuesses(jar, []);
    input.progress?.(path.basename(jar));
  }, input.cancelled);
  // Again with what was found beside them.
  const neighboursOf = (jar: string) => [...identified].filter(([other]) => other !== jar && path.dirname(other) === path.dirname(jar)).map(([, c]) => c);
  await inPool(guessable.filter((jar) => !identified.has(jar) && neighboursOf(jar).length > 0), concurrency, (jar) => tryGuesses(jar, neighboursOf(jar)), input.cancelled);

  // The rest by SHA-1, a few per run: the project's own jars first.
  let budget = input.search ? (input.searchBudget ?? SEARCH_BUDGET) : 0;
  const searched = new Set<string>();
  const rest = toFind.filter((jar) => !identified.has(jar)).sort((a, b) => Number(input.ownJars.has(b)) - Number(input.ownJars.has(a)));
  for (const jar of rest) {
    if (budget <= 0 || input.cancelled?.()) break;
    budget--;
    const { status, body } = await fetch(`${input.search}?q=1:${sha1s.get(jar)}&rows=1&wt=json`);
    // Limited or failed: no more this run.
    if (status !== 200) break;
    searched.add(jar);
    try {
      const doc = (JSON.parse(body.toString('utf8')) as { response?: { docs?: { g?: string; a?: string; v?: string }[] } }).response?.docs?.[0];
      if (doc?.g && doc.a && doc.v) identified.set(jar, { group: doc.g, artifact: doc.a, version: doc.v });
    } catch {
      // Not the answer expected: nothing found.
    }
    input.progress?.(path.basename(jar));
  }

  // What was found, and what wasn't when everything was tried.
  let pending = 0;
  for (const jar of toFind) {
    const sha1 = sha1s.get(jar)!;
    const coordinates = identified.get(jar);
    if (coordinates) cache.artifacts[sha1] = { coordinates, checked: now };
    // Tried everything there is: the guesses, and the search when there is one.
    else if (!input.cancelled?.() && (!input.search || searched.has(jar))) cache.artifacts[sha1] = { coordinates: null, checked: now };
    else pending++;
  }

  // Sources jars, each artifact once.
  const byArtifact = new Map<string, MavenCoordinates>();
  for (const jar of candidates) {
    const c = identified.get(jar);
    const entry = c && cache.artifacts[sha1s.get(jar)!];
    if (!c || !entry || entry.sources === 'missing') continue;
    if (entry.sources === 'downloaded' && existsSync(sourcesJarPath(input.storageDir, c))) continue;
    byArtifact.set(`${c.group}:${c.artifact}:${c.version}`, c);
  }
  const outcome = new Map<string, 'downloaded' | 'missing'>();
  let downloaded = 0;
  await inPool([...byArtifact.values()], Math.min(concurrency, 4), async (c) => {
    const key = `${c.group}:${c.artifact}:${c.version}`;
    const [jar, checksum] = await Promise.all([fetch(artifactUrl(repository, c, '-sources.jar')), fetch(artifactUrl(repository, c, '-sources.jar.sha1'))]);
    if (jar.status === 404) outcome.set(key, 'missing');
    if (jar.status !== 200) return;
    const expected = checksum.status === 200 ? checksumIn(checksum.body) : undefined;
    // A download that doesn't match its checksum is left for the next run.
    if (expected && sha1Of(jar.body) !== expected) return;
    const file = sourcesJarPath(input.storageDir, c);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.partial`, jar.body);
    renameSync(`${file}.partial`, file);
    outcome.set(key, 'downloaded');
    downloaded++;
    input.progress?.(`${c.artifact}-${c.version}-sources.jar`);
  }, input.cancelled);
  for (const jar of candidates) {
    const c = identified.get(jar);
    const entry = c && cache.artifacts[sha1s.get(jar)!];
    const result = c && outcome.get(`${c.group}:${c.artifact}:${c.version}`);
    if (entry && result) entry.sources = result;
  }

  const sources = knownLibrarySources(candidates, input.storageDir, cache);
  const missing = candidates.filter((jar) => identified.has(jar) && cache.artifacts[sha1s.get(jar)!]?.sources === 'missing').length;
  const unknown = candidates.filter((jar) => !identified.has(jar)).length - pending;
  return { sources, candidates: candidates.length, downloaded, missing, unknown, pending };
}
