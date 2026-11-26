import { describe, expect, it } from 'vitest';
import type { JarEntry } from './classFile';
import { bundledJars } from './classpathBundles';
import { javaSettings } from './javaClasspath';

/** Entries named `prefix0.class` … `prefix<n-1>.class`. */
const classes = (prefix: string, n: number, from = 0) => Array.from({ length: n }, (_v, i) => `${prefix}${from + i}.class`);
const entries = (names: string[]): JarEntry[] => names.map((name) => ({ name, method: 0, compressedSize: 0, offset: 0, size: 0, crc: 0, time: 0, date: 0 }));

describe('bundled jars', () => {
  const jars: Record<string, string[]> = {
    '/lib/jackson-databind.jar': classes('com/fasterxml/jackson/databind/D', 20),
    '/lib/jackson-core.jar': classes('com/fasterxml/jackson/core/C', 30),
    // All of databind, a third of core, and its own.
    '/custom/vendor-all.jar': [...classes('com/fasterxml/jackson/databind/D', 20), ...classes('com/fasterxml/jackson/core/C', 10), ...classes('com/vendor/V', 15), 'META-INF/MANIFEST.MF'],
    // Two copies of one API, one with two classes more.
    '/lib/api.jar': classes('jakarta/annotation/A', 10),
    '/tomcat/api.jar': classes('jakarta/annotation/A', 12),
    // Another bundle with classes only bundles have, and a library's.
    '/custom/other-all.jar': [...classes('com/vendor/V', 15), ...classes('com/fasterxml/jackson/databind/D', 20), ...classes('com/other/O', 12)],
  };
  const found = bundledJars(Object.keys(jars), (jar) => entries(jars[jar]!));

  it("are the jars with nearly all of another jar's classes and their own, without what only bundles have", () => {
    expect(found.map((b) => b.jar)).toEqual(['/custom/vendor-all.jar', '/custom/other-all.jar']);
    const vendor = found[0]!;
    expect(vendor.hides).toEqual(['/lib/jackson-databind.jar', '/lib/jackson-core.jar']);
    // The part of core too; not the classes only the other bundle has.
    expect(vendor.repeated).toHaveLength(30);
    expect(vendor.repeated.some((n) => n.startsWith('com/vendor/'))).toBe(false);
    expect(found[1]!.repeated).toHaveLength(20);
  });

  it('are listed as their copies, which take their sources', () => {
    const settings = javaSettings({
      workspaceFolder: '/ws',
      classpath: { sourceFolders: [], sapSourceFolders: [], jars: ['/ws/custom/vendor-all.jar', '/ws/lib/a.jar'], classFolders: [], sources: {}, ownJars: [], resourceFolders: [] },
      packed: [],
      librarySources: { '/ws/custom/vendor-all.jar': '/storage/vendor-sources.jar' },
      replacedJars: { '/ws/custom/vendor-all.jar': '/storage/bundles/vendor-all.jar' },
    }).settings['java.project.referencedLibraries'] as { include: string[]; sources: Record<string, string> };
    expect(settings.include).toEqual(['/storage/bundles/vendor-all.jar', 'lib/a.jar']);
    expect(settings.sources).toEqual({ '/storage/bundles/vendor-all.jar': '/storage/vendor-sources.jar' });
  });
});
