import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeJar } from './jarWriter';
import { javaSettings } from './javaClasspath';
import {
  emptyLibraryCache,
  fetchLibrarySources,
  guesses,
  knownLibrarySources,
  libraryCandidates,
  libraryFacts,
  namesAndVersions,
  sourcesJarPath,
  type Fetch,
} from './librarySources';

const root = mkdtempSync(path.join(tmpdir(), 'library-sources-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A jar at `jar` with the given files (their content doesn't matter). */
function jarWith(jar: string, files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'jar-'));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.join(dir, path.dirname(name)), { recursive: true });
    writeFileSync(path.join(dir, name), content);
  }
  mkdirSync(path.dirname(jar), { recursive: true });
  writeJar(dir, jar);
  // Only the jar is needed; the folder it was packed from goes.
  rmSync(dir, { recursive: true, force: true });
  return jar;
}

const sha1 = (data: Buffer | string) => createHash('sha1').update(data).digest('hex');
const pom = (g: string, a: string, v: string) => `groupId=${g}\nartifactId=${a}\nversion=${v}\n`;

/** A repository in memory, in Maven's layout, that records what was asked. */
function repository(files: Record<string, Buffer | string>, search: Record<string, string> = {}) {
  const asked: string[] = [];
  const fetch: Fetch = async (url) => {
    asked.push(url);
    const sha = /q=1:([0-9a-f]{40})/.exec(url)?.[1];
    if (sha) return { status: 200, body: Buffer.from(JSON.stringify({ response: { docs: search[sha] ? [JSON.parse(search[sha])] : [] } })) };
    const file = files[url.replace('https://repo.test/maven2/', '')];
    return file === undefined ? { status: 404, body: Buffer.alloc(0) } : { status: 200, body: Buffer.from(file) };
  };
  return { asked, fetch };
}

/** The files of one artifact in a repository: its jar's checksum, and its sources jar unless not. */
function published(g: string, a: string, v: string, jar: string, withSources = true): Record<string, string> {
  const at = `${g.replaceAll('.', '/')}/${a}/${v}/${a}-${v}`;
  const sources = `sources of ${a}`;
  return {
    [`${at}.jar.sha1`]: `${sha1(readFileSync(jar))}  ${a}-${v}.jar`,
    ...(withSources ? { [`${at}-sources.jar`]: sources, [`${at}-sources.jar.sha1`]: sha1(sources) } : {}),
  };
}

describe('library facts', () => {
  it('tell declared jars, bundles and SAP jars apart', () => {
    const plain = libraryFacts(jarWith(path.join(root, 'facts/util-1.0.jar'), { 'org/example/util/Text.class': 'x', 'org/example/util/io/Files.class': 'x', 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\nImplementation-Version: 1.0.1\n' }))!;
    expect(plain).toMatchObject({ bundle: false, sap: false, manifestVersion: '1.0.1' });
    expect(plain.declared).toBeUndefined();
    expect(plain.packages.slice(0, 3)).toEqual(['org.example.util', 'org.example', 'org.example.util.io']);

    const declared = libraryFacts(jarWith(path.join(root, 'facts/lang-3.0.jar'), { 'org/lang/A.class': 'x', 'META-INF/maven/org.lang/lang/pom.properties': pom('org.lang', 'lang', '3.0') }))!;
    expect(declared.declared).toEqual({ group: 'org.lang', artifact: 'lang', version: '3.0' });

    const bundle = libraryFacts(jarWith(path.join(root, 'facts/all-1.0.jar'), { 'a/b/A.class': 'x', 'META-INF/maven/a/a/pom.properties': pom('a', 'a', '1'), 'META-INF/maven/b/b/pom.properties': pom('b', 'b', '1') }))!;
    expect(bundle).toMatchObject({ bundle: true });
    expect(bundle.declared).toBeUndefined();

    expect(libraryFacts(jarWith(path.join(root, 'facts/coreserver.jar'), { 'de/hybris/platform/core/A.class': 'x' }))!.sap).toBe(true);
    const bundleName = libraryFacts(jarWith(path.join(root, 'facts/reactor-core-3.7.19.jar'), { 'reactor/core/A.class': 'x', 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\r\nBundle-SymbolicName: io.projectreactor.reac\r\n tor-core;singleton:=true\r\nBundle-Version: 3.7.19\r\n' }))!;
    expect(bundleName).toMatchObject({ manifestVersion: '3.7.19', manifestGroups: ['io.projectreactor.reactor-core', 'io.projectreactor'] });
    expect(guesses('reactor-core-3.7.19.jar', bundleName).map((g) => g.group).slice(0, 2)).toEqual(['io.projectreactor.reactor-core', 'io.projectreactor']);
  });

  it('read names and versions from file names', () => {
    expect(namesAndVersions('spring-core-6.2.19.jar')).toEqual([{ artifact: 'spring-core', version: '6.2.19' }]);
    expect(namesAndVersions('log4j-1.2-api-2.24.3.jar')).toEqual([
      { artifact: 'log4j', version: '1.2-api-2.24.3' },
      { artifact: 'log4j-1.2-api', version: '2.24.3' },
    ]);
    expect(namesAndVersions('spock-core-2.3-groovy-4.0.jar')[0]).toEqual({ artifact: 'spock-core', version: '2.3-groovy-4.0' });
    expect(namesAndVersions('catalina.jar', '10.1.57')).toEqual([{ artifact: 'catalina', version: '10.1.57' }]);
    expect(namesAndVersions('catalina.jar')).toEqual([]);
  });

  it('guess groups from packages, the artifact id and jars beside them', () => {
    const facts = { bundle: false, sap: false, packages: ['org.springframework.core', 'org.springframework'] };
    expect(guesses('spring-core-6.2.19.jar', facts).map((g) => g.group)).toEqual(['org.springframework.core', 'org.springframework', 'spring-core']);
    const tomcat = guesses('catalina.jar', { bundle: false, sap: false, packages: ['org.apache.catalina'], manifestVersion: '10.1.57' }, [{ group: 'org.apache.tomcat', artifact: 'tomcat-util', version: '10.1.57' }]);
    expect(tomcat[0]).toEqual({ group: 'org.apache.tomcat', artifact: 'tomcat-catalina', version: '10.1.57' });
  });
});

describe('library sources', () => {
  const platformLib = path.join(root, 'project/hybris/bin/platform/lib');
  const customLib = path.join(root, 'project/hybris/bin/custom/shop/lib');
  const springLike = jarWith(path.join(platformLib, 'example-util-1.2.3.jar'), { 'org/example/util/Text.class': 'spring-like' });
  const tomcatUtil = jarWith(path.join(platformLib, 'tomcat/acme-util.jar'), { 'org/acme/util/A.class': 'u', 'META-INF/MANIFEST.MF': 'Implementation-Version: 2.0\n' });
  const tomcatEngine = jarWith(path.join(platformLib, 'tomcat/engine.jar'), { 'com/other/engine/E.class': 'e' });
  const rebuilt = jarWith(path.join(platformLib, 'patched-lib-1.0.jar'), { 'org/patched/P.class': 'ours' });
  const noSources = jarWith(path.join(platformLib, 'bare-1.0.jar'), { 'org/bare/B.class': 'b' });
  const declared = jarWith(path.join(platformLib, 'lang-3.0.jar'), { 'org/lang/A.class': 'x', 'META-INF/maven/org.lang/lang/pom.properties': pom('org.lang', 'lang', '3.0') });
  const sap = jarWith(path.join(platformLib, 'coreserver.jar'), { 'de/hybris/platform/core/A.class': 'x' });
  const own = jarWith(path.join(customLib, 'client-lib-1.0.jar'), { 'com/client/secret/C.class': 'c' });
  const jars = [springLike, tomcatUtil, tomcatEngine, rebuilt, noSources, declared, sap, own];
  const repo = repository(
    {
      ...published('org.example', 'example-util', '1.2.3', springLike),
      ...published('org.acme', 'acme-util', '2.0', tomcatUtil),
      ...published('org.acme', 'acme-engine', '2.0', tomcatEngine),
      'org/patched/patched-lib/1.0/patched-lib-1.0.jar.sha1': sha1('the published build'),
      ...published('org.bare', 'bare', '1.0', noSources, false),
    },
    { [sha1(readFileSync(own))]: JSON.stringify({ g: 'com.vendor', a: 'client-lib', v: '1.0' }) },
  );

  it('look up only the jars Red Hat Java can\'t, and SAP\'s never', () => {
    expect(libraryCandidates(jars).sort()).toEqual([springLike, tomcatUtil, tomcatEngine, rebuilt, noSources, own].sort());
  });

  const storageDir = path.join(root, 'storage/sources');
  const cache = emptyLibraryCache();
  const input = { jars, ownJars: new Set([own]), storageDir, cache, repository: 'https://repo.test/maven2/', search: 'https://search.test/select', fetch: repo.fetch };

  it('identify jars by guesses checked against checksums, download their sources, and keep what was found', async () => {
    const result = await fetchLibrarySources(input);
    expect(result.sources).toEqual({
      [springLike]: sourcesJarPath(storageDir, { group: 'org.example', artifact: 'example-util', version: '1.2.3' }),
      [tomcatUtil]: sourcesJarPath(storageDir, { group: 'org.acme', artifact: 'acme-util', version: '2.0' }),
      [tomcatEngine]: sourcesJarPath(storageDir, { group: 'org.acme', artifact: 'acme-engine', version: '2.0' }),
    });
    expect(readFileSync(result.sources[springLike]!, 'utf8')).toBe('sources of example-util');
    // The own jar was found by its SHA-1, but the repository has no sources for it (in this test).
    expect(result).toMatchObject({ candidates: 6, downloaded: 3, missing: 2, unknown: 1, pending: 0 });
    // The project's own jar is never asked about by name.
    expect(repo.asked.filter((u) => /client|com\/client/.test(u) && !u.includes('com/vendor'))).toEqual([]);
    expect(repo.asked.some((u) => u.includes(`q=1:${sha1(readFileSync(own))}`))).toBe(true);
    // A build that isn't the published one isn't taken for it.
    expect(cache.artifacts[sha1(readFileSync(rebuilt))]?.coordinates).toBeNull();

    // Again: nothing asked, the same sources.
    repo.asked.length = 0;
    const again = await fetchLibrarySources(input);
    expect(repo.asked).toEqual([]);
    expect(again.sources).toEqual(result.sources);
    expect(knownLibrarySources(jars, storageDir, cache)).toEqual(result.sources);
  });

  it('forget a jar that changed, and leave jars the search had no room for to the next run', async () => {
    utimesSync(springLike, new Date(), new Date(Date.now() + 5000));
    expect(Object.keys(knownLibrarySources(jars, storageDir, cache))).not.toContain(springLike);

    const limited = repository({}, {});
    const fresh = emptyLibraryCache();
    const result = await fetchLibrarySources({ ...input, cache: fresh, storageDir: path.join(root, 'storage2'), fetch: async (url) => (url.includes('search.test') ? { status: 404, body: Buffer.alloc(0) } : limited.fetch(url)) });
    expect(result).toMatchObject({ downloaded: 0, pending: 6, unknown: 0 });
    expect(Object.keys(fresh.artifacts)).toEqual([]);
    // Without a search (a mirror), a jar whose guesses miss is done with.
    const mirror = await fetchLibrarySources({ ...input, cache: fresh, storageDir: path.join(root, 'storage2'), search: undefined, fetch: limited.fetch });
    expect(mirror).toMatchObject({ pending: 0, unknown: 6 });
    expect(existsSync(path.join(root, 'storage2'))).toBe(false);
  });

  it('go into the settings next to the other sources', () => {
    const settings = javaSettings({
      workspaceFolder: path.join(root, 'project'),
      classpath: { sourceFolders: [], sapSourceFolders: [], jars: [springLike], classFolders: [], sources: {}, ownJars: [], resourceFolders: [] },
      packed: [],
      librarySources: { [springLike]: path.join(storageDir, 'example-util-1.2.3-sources.jar') },
    }).settings['java.project.referencedLibraries'] as { sources: Record<string, string> };
    expect(settings.sources).toEqual({ 'hybris/bin/platform/lib/example-util-1.2.3.jar': path.join(storageDir, 'example-util-1.2.3-sources.jar').split(path.sep).join('/') });
  });
});
