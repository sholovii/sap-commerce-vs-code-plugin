// The Java classpath of a project, from its loaded extensions, for Red Hat Java's "unmanaged
// folder" mode (java.project.sourcePaths and java.project.referencedLibraries):
// - the project's own extensions as source folders (src, testsrc, gensrc, web/src, …);
// - SAP's code as libraries: the jars of the platform and of each loaded extension (bin, lib,
//   web/webroot/WEB-INF/lib), the platform's bootstrap jars with the generated Model sources
//   attached, its JDBC drivers, Tomcat's jars;
// - SAP's module extensions ship compiled `classes` folders with their `src` next to them:
//   those are listed as class folders, with the sources to attach;
// - SAP's web code that ant compiles into each storefront (`commonweb/src`, an addon's
//   `acceleratoraddon/web/src`) ships as sources only: those are source folders too.
// One jar per library: extensions bring their own versions of common libraries, and Red Hat
// Java doesn't keep the order of the list, so the first in load order (the platform's, as in
// SAP's own class loader) is the only one listed.
// And Test Runner for Java's settings for unit tests on that classpath, on the platform's JDK.
// Only loaded extensions count, so the classpath is what the server would see.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { LoadedExtension, ProjectModel } from '../project/discovery';

export interface JavaClassFolder {
  /** The extension's name, for naming a jar made from it. */
  extension: string;
  dir: string;
  /** Sources to attach. */
  sources?: string;
}

export interface JavaClasspath {
  /** Folders with the sources of the project's own extensions. */
  sourceFolders: string[];
  /** SAP's web sources that ship without classes (storefronts compile copies of them). */
  sapSourceFolders: string[];
  /** Jars, one per library (the first in load order wins). */
  jars: string[];
  /** Compiled folders of SAP's extensions. */
  classFolders: JavaClassFolder[];
  /** Jar → sources to attach (a folder or an archive). */
  sources: Record<string, string>;
  /** The jars of the project's own extensions (in `jars` too). */
  ownJars: string[];
  /** The `resources` folders of the project's own extensions, for running tests. */
  resourceFolders: string[];
}

const SOURCE_FOLDERS = ['src', 'testsrc', 'gensrc', 'web/src', 'web/testsrc', 'web/gensrc', 'acceleratoraddon/web/src', 'acceleratoraddon/web/testsrc', 'backoffice/src', 'backoffice/testsrc'];
// resources/backoffice: the classes of SAP's Backoffice extensions (<ext>_bof.jar).
const JAR_FOLDERS = ['bin', 'lib', 'web/webroot/WEB-INF/lib', 'resources/backoffice'];
const SAP_SOURCE_FOLDERS = ['commonweb/src', 'acceleratoraddon/web/src'];
const CLASS_FOLDERS: { classes: string; sources: string }[] = [
  { classes: 'classes', sources: 'src' },
  { classes: 'web/webroot/WEB-INF/classes', sources: 'web/src' },
  { classes: 'backoffice/classes', sources: 'backoffice/src' },
];

const isOwn = (e: LoadedExtension) => e.area === 'custom' || e.area === 'other';

export function javaClasspath(project: ProjectModel): JavaClasspath {
  const result: JavaClasspath = { sourceFolders: [], sapSourceFolders: [], jars: [], classFolders: [], sources: {}, ownJars: [], resourceFolders: [] };
  const seenLibraries = new Set<string>();
  const addJars = (dir: string, own = false) => {
    for (const name of jarsIn(dir)) {
      // The same library often sits in several extensions, in other versions too.
      if (seenLibraries.has(libraryName(name))) continue;
      seenLibraries.add(libraryName(name));
      result.jars.push(path.join(dir, name));
      if (own) result.ownJars.push(path.join(dir, name));
    }
  };

  const platform = project.layout.platformDir;
  if (platform) {
    // Model classes: compiled in models.jar, generated sources in bootstrap/gensrc.
    const bootstrap = path.join(platform, 'bootstrap');
    for (const name of jarsIn(path.join(bootstrap, 'bin'))) {
      if (name === 'yant.jar') continue;
      seenLibraries.add(libraryName(name));
      const jar = path.join(bootstrap, 'bin', name);
      result.jars.push(jar);
      if (name === 'models.jar' && existsSync(path.join(bootstrap, 'gensrc'))) result.sources[jar] = path.join(bootstrap, 'gensrc');
    }
    addJars(path.join(platform, 'lib'));
    // JDBC drivers: tests that open HSQLDB load the driver by name.
    addJars(path.join(platform, 'lib', 'dbdriver'));
    addJars(path.join(platform, 'tomcat', 'lib'));
  }

  for (const extension of project.extensions) {
    if (isOwn(extension)) {
      for (const folder of SOURCE_FOLDERS) {
        const dir = path.join(extension.dir, ...folder.split('/'));
        if (existsSync(dir)) result.sourceFolders.push(dir);
      }
      const resources = path.join(extension.dir, 'resources');
      if (existsSync(resources)) result.resourceFolders.push(resources);
      // Their own jars still count: libraries in lib and WEB-INF/lib, and the compiled classes in
      // bin of an extension that comes without its sources.
      const compiledOnly = !existsSync(path.join(extension.dir, 'src'));
      for (const folder of JAR_FOLDERS.filter((f) => f !== 'bin' || compiledOnly)) addJars(path.join(extension.dir, ...folder.split('/')), true);
      continue;
    }
    for (const folder of JAR_FOLDERS) addJars(path.join(extension.dir, ...folder.split('/')));
    for (const folder of SAP_SOURCE_FOLDERS) {
      const dir = path.join(extension.dir, ...folder.split('/'));
      if (existsSync(dir)) result.sapSourceFolders.push(dir);
    }
    for (const { classes, sources } of CLASS_FOLDERS) {
      const dir = path.join(extension.dir, ...classes.split('/'));
      if (!existsSync(dir) || !hasEntries(dir)) continue;
      const src = path.join(extension.dir, ...sources.split('/'));
      const packed = classes === 'classes' ? extension.name : classes.startsWith('backoffice/') ? `${extension.name}-backoffice` : `${extension.name}-web`;
      result.classFolders.push({ extension: packed, dir, ...(existsSync(src) ? { sources: src } : {}) });
    }
  }
  return result;
}

/**
 * A jar's library, without its version: `commons-lang3-3.18.0.jar` → `commons-lang3`,
 * `log4j-1.2-api-2.24.3.jar` → `log4j-1.2-api`. A name without a dotted version is kept whole.
 */
export function libraryName(file: string): string {
  const base = file.replace(/\.jar$/, '');
  return /^(.+)-\d+\.\d+/.exec(base)?.[1] ?? base;
}

function jarsIn(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith('.jar') && !f.endsWith('-sources.jar') && !f.endsWith('-javadoc.jar'))
      .sort();
  } catch {
    return [];
  }
}

function hasEntries(dir: string): boolean {
  try {
    return readdirSync(dir).length > 0;
  } catch {
    return false;
  }
}

// --- Red Hat Java settings ------------------------------------------------------------------

/** A class folder packed into a jar, with the sources to attach. */
export interface PackedClassFolder {
  jar: string;
  sources?: string;
}

/** What the settings are made from, besides the classpath. */
export interface JavaSettingsInput {
  /** The VS Code workspace folder: source folders must be inside it. */
  workspaceFolder: string;
  classpath: JavaClasspath;
  packed: readonly PackedClassFolder[];
  /** The current java.import.exclusions, to keep. */
  exclusions?: readonly string[];
  /** The current java.jdt.ls.vmargs. */
  vmArgs?: string | undefined;
  /** The current java.project.resourceFilters. */
  resourceFilters?: readonly string[] | undefined;
  /** Jar → the sources jar downloaded for it (librarySources.ts). */
  librarySources?: Readonly<Record<string, string>>;
  /** Jar → the copy listed instead: bundles without the classes other jars have (classpathBundles.ts). */
  replacedJars?: Readonly<Record<string, string>>;
}

export interface JavaSettings {
  settings: Record<string, unknown>;
  /** Source folders outside the workspace folder, which Red Hat Java can't use. */
  skippedSourceFolders: string[];
}

/** Red Hat Java's own defaults, kept when we add to them. */
const DEFAULT_EXCLUSIONS = ['**/node_modules/**', '**/.metadata/**', '**/archetype-resources/**', '**/META-INF/maven/**'];
const DEFAULT_VM_ARGS = '-XX:+UseParallelGC -XX:GCTimeRatio=4 -XX:AdaptiveSizePolicyWeight=90 -Dsun.zip.disableMemoryMapping=true -Xmx2G -Xms100m -Xlog:disable';
/** What a whole SAP Commerce classpath needs: 2 GB runs out on a large project. */
export const JAVA_HEAP = '4G';
/** SAP's Eclipse projects (hybris/bin, hybris/config) aren't imported: the classpath replaces them. */
export const JAVA_IMPORT_EXCLUSION = '**/hybris/**';
/** Red Hat Java's own defaults for java.project.resourceFilters, kept when we add to them. */
const DEFAULT_RESOURCE_FILTERS = ['node_modules', '\\.git'];
/**
 * What Red Hat Java doesn't need to keep track of: SAP's media store (`hybris/data/media/sys_<tenant>`,
 * millions of files on a used system) and log files. Its filters match file and folder names
 * only, anywhere, so `data` or `log` themselves can't be listed: Java packages have those names.
 */
export const JAVA_RESOURCE_FILTERS = ['sys_\\w+', '.+\\.log(\\.\\d+)?'];

/**
 * The workspace settings that give Red Hat Java the classpath as an "unmanaged folder":
 * source paths relative to the workspace folder, libraries relative when inside it and absolute
 * otherwise, the import of SAP's Eclipse projects and of Gradle and Maven builds turned off, and
 * a larger heap if the current one is the default.
 */
export function javaSettings(input: JavaSettingsInput): JavaSettings {
  const root = input.workspaceFolder;
  const inside = (p: string) => insideFolder(root, p);
  const place = (p: string) => settingsPath(root, p);
  const sourceFolders = [...input.classpath.sourceFolders, ...input.classpath.sapSourceFolders];
  const skippedSourceFolders = sourceFolders.filter((f) => !inside(f));
  const replaced = input.replacedJars ?? {};
  const listed = (jar: string) => place(replaced[jar] ?? jar);
  const sources: Record<string, string> = {};
  for (const [jar, src] of Object.entries(input.classpath.sources)) sources[listed(jar)] = place(src);
  for (const p of input.packed) if (p.sources) sources[place(p.jar)] = place(p.sources);
  for (const [jar, src] of Object.entries(input.librarySources ?? {})) sources[listed(jar)] = place(src);
  // A copy doesn't have the original's `-sources.jar` beside it, which Red Hat Java would find.
  for (const jar of Object.keys(replaced)) {
    const beside = jar.replace(/\.jar$/, '-sources.jar');
    if (!sources[listed(jar)] && existsSync(beside)) sources[listed(jar)] = place(beside);
  }
  const exclusions = [...new Set([...(input.exclusions?.length ? input.exclusions : DEFAULT_EXCLUSIONS), JAVA_IMPORT_EXCLUSION])];
  const settings: Record<string, unknown> = {
    'java.import.exclusions': exclusions,
    'java.import.gradle.enabled': false,
    'java.import.maven.enabled': false,
    'java.server.launchMode': 'Standard',
    'java.project.resourceFilters': [...new Set([...(input.resourceFilters?.length ? input.resourceFilters : DEFAULT_RESOURCE_FILTERS), ...JAVA_RESOURCE_FILTERS])],
    'java.project.sourcePaths': sourceFolders.flatMap((f) => inside(f) ?? []),
    'java.project.referencedLibraries': { include: [...input.classpath.jars.map(listed), ...input.packed.map((p) => place(p.jar))], sources },
  };
  const vmArgs = withHeap(input.vmArgs);
  if (vmArgs !== undefined) settings['java.jdt.ls.vmargs'] = vmArgs;
  return { settings, skippedSourceFolders };
}

function insideFolder(root: string, p: string): string | undefined {
  const relative = path.relative(root, p);
  return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative.split(path.sep).join('/') : undefined;
}

/** A path as the settings hold it: relative to the workspace folder when inside it, else absolute; with `/`. */
export function settingsPath(workspaceFolder: string, p: string): string {
  return insideFolder(workspaceFolder, p) ?? p.split(path.sep).join('/');
}

/** The VM arguments with at least JAVA_HEAP of heap; undefined if they have that already. */
export function withHeap(vmArgs: string | undefined, heap = JAVA_HEAP): string | undefined {
  const current = vmArgs?.trim() || DEFAULT_VM_ARGS;
  const match = /-Xmx(\d+)([kKmMgG]?)/.exec(current);
  const bytes = (n: number, unit: string) => n * ({ k: 1 << 10, m: 1 << 20, g: 1 << 30 }[unit.toLowerCase()] ?? 1);
  const wanted = /^(\d+)([kKmMgG]?)$/.exec(heap)!;
  if (match && bytes(Number(match[1]), match[2]!) >= bytes(Number(wanted[1]), wanted[2]!)) return undefined;
  return match ? current.replace(match[0], `-Xmx${heap}`) : `${current} -Xmx${heap}`;
}

/** A short fingerprint of the classpath, to tell when the settings are out of date. */
export function classpathFingerprint(classpath: JavaClasspath): string {
  const text = [...classpath.sourceFolders, ...classpath.sapSourceFolders, '|', ...classpath.jars, '|', ...classpath.classFolders.map((c) => c.dir)].join('\n');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return `${classpath.sourceFolders.length}/${classpath.jars.length}/${classpath.classFolders.length}/${hash.toString(16)}`;
}

// --- Test Runner for Java settings ----------------------------------------------------------

/** The name of the Test Runner for Java configuration that this extension writes. */
export const UNIT_TEST_CONFIG = 'SAP Commerce unit tests';

export interface JavaTestSettingsInput {
  platformDir: string | undefined;
  classpath: JavaClasspath;
  /** The current java.test.config: one configuration or a list. */
  existing?: unknown;
  /** The current java.test.defaultConfig. */
  defaultConfig?: string | undefined;
}

/**
 * Test Runner for Java's settings for SAP's unit tests (`@UnitTest`, mostly JUnit 4 with
 * Mockito): the classpath Red Hat Java resolves, with the `resources` folders of the core
 * extension (SAP finds the platform through `core-items.xml` there, as soon as a test creates
 * a Model) and of our extensions added, run in the platform folder as ant runs them.
 * Integration tests need a started platform with the junit tenant, so they stay with ant. The
 * user's own configurations and default are kept; ours is replaced by name.
 */
export function javaTestSettings(input: JavaTestSettingsInput): Record<string, unknown> {
  const slash = (p: string) => p.split(path.sep).join('/');
  const ours = {
    name: UNIT_TEST_CONFIG,
    ...(input.platformDir ? { workingDirectory: slash(input.platformDir) } : {}),
    // Added in front of the classpath that Red Hat Java resolves for the test.
    classPaths: [...(input.platformDir ? [path.join(input.platformDir, 'ext', 'core', 'resources')] : []), ...input.classpath.resourceFolders].map(slash),
  };
  const existing = Array.isArray(input.existing) ? input.existing : isConfiguration(input.existing) ? [input.existing] : [];
  const others = existing.filter((c) => !(isConfiguration(c) && c.name === UNIT_TEST_CONFIG));
  return {
    'java.test.config': [...others, ours],
    'java.test.defaultConfig': input.defaultConfig || UNIT_TEST_CONFIG,
  };
}

function isConfiguration(value: unknown): value is { name?: unknown } {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
}

// --- The JDK ----------------------------------------------------------------------------------

/**
 * The Java version the platform is built for, from `build.number`: `2211-jdk21` → 21, 2205 and
 * 2211 → 17, 2011 and 2105 → 11 (the versions SAP's own jars are compiled for). Red Hat Java
 * compiles with the Java it runs on unless told otherwise, and SAP's libraries (Byte Buddy
 * under Mockito) don't support newer ones.
 */
export function platformJavaVersion(platformDir: string): number | undefined {
  let text: string;
  try {
    text = readFileSync(path.join(platformDir, 'build.number'), 'utf8');
  } catch {
    return undefined;
  }
  const jdk = /^version(?:\.api)?=.*-jdk(\d+)/m.exec(text);
  if (jdk) return Number(jdk[1]);
  const release = Number(/^version=(\d{4})/m.exec(text)?.[1]);
  if (release >= 2205) return 17;
  return release >= 2011 ? 11 : undefined;
}

/** The major version of the JDK in `home`, from its `release` file. */
export function jdkVersion(home: string): number | undefined {
  try {
    const version = /^JAVA_VERSION="([^"]+)"/m.exec(readFileSync(path.join(home, 'release'), 'utf8'))?.[1];
    const [first, second] = (version ?? '').split('.').map(Number);
    const major = first === 1 ? second : first;
    return major && Number.isFinite(major) ? major : undefined;
  } catch {
    return undefined;
  }
}

export interface JavaRuntime {
  name: string;
  path: string;
  default?: boolean;
}

/** Red Hat Java's name for a Java version: 8 → `JavaSE-1.8`, 21 → `JavaSE-21`. */
export function javaSeName(version: number): string {
  return version <= 8 ? `JavaSE-1.${version}` : `JavaSE-${version}`;
}

/** java.configuration.runtimes with the JDK in `home` as the default; the others stay, without their default. */
export function javaRuntimes(home: string, version: number, existing: unknown): JavaRuntime[] {
  const name = javaSeName(version);
  const others = (Array.isArray(existing) ? existing : [])
    .filter((r): r is JavaRuntime => !!r && typeof r === 'object' && typeof (r as JavaRuntime).name === 'string' && typeof (r as JavaRuntime).path === 'string')
    .filter((r) => r.name !== name)
    .map(({ name: n, path: p }) => ({ name: n, path: p }));
  return [...others, { name, path: home, default: true }];
}
