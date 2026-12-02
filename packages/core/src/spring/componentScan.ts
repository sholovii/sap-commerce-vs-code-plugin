// Beans Java declares for Spring: the classes <context:component-scan> registers (with a
// stereotype, in the scanned packages) and what configuration classes add, read from the Java
// sources a context can see, and for classes without sources from compiled classes: `bin/*.jar`
// and `classes` of extensions without `src`, `web/webroot/WEB-INF/classes` of web modules
// without `web/src`. Sources win.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { forEachJarFile, parseClassFile, readJarEntries } from '../java/classFile';
import type { ProjectModel } from '../project/discovery';
import type { JavaFiles, SourceRoot } from '../java/javaFiles';
import { isComponent, parseJavaClass, scanIncludes, type JavaClassInfo } from './javaSpring';
import { isInside } from '../paths';
import { readText } from '../readText';
import type { JavaConfiguration, SpringContext, SpringJava } from './springIndex';
import type { SpringBean, SpringScan } from './springXml';
import type { Range } from '../text';

const START: Range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

/** What the compiled classes of a jar or class folder declare for Spring, by class name. */
export type CompiledFacts = Record<string, JavaClassInfo>;

/** A jar or class folder; `web` for a web module's own classes, seen by its web context only. */
interface CompiledRoot {
  path: string;
  kind: 'jar' | 'folder';
  extension: string;
  web?: string;
}
const simpleName = (className: string) => className.slice(className.lastIndexOf('.') + 1);

const WEB_SOURCES = path.join('web', 'src');
const ADDON_SOURCES = [path.join('acceleratoraddon', 'web', 'src'), path.join('commonweb', 'src')];

/**
 * Finds the components of scans and the configuration classes, per context. Directory listings
 * are kept until `forget`; what a file declares comes from `read`, which can cache it.
 */
export class ComponentScanner implements SpringJava {
  /** Java files under a package folder, by folder, and by source folder and package. */
  private readonly listings = new Map<string, string[]>();
  private readonly packageListings = new Map<string, string[]>();
  /** Subfolder and file names of a folder, for walking down a package's segments. */
  private readonly subfolders = new Map<string, { folders: Set<string>; files: Set<string> }>();
  /** Every file a scan or a configuration looked at, for deciding whether a changed file matters. */
  readonly seen = new Set<string>();
  /** What each file read since the last reset declares. */
  readonly found = new Map<string, JavaClassInfo>();
  private readonly byClass = new Map<string, { file: string; extension: string; info: JavaClassInfo; compiled?: string }>();
  private compiled: CompiledRoot[] | undefined;
  private readonly compiledFacts = new Map<string, CompiledFacts>();
  /** Jars and class folders that weren't read yet, with `peekCompiled` (to read later). */
  private readonly pendingCompiled = new Set<string>();
  /** Source file of each class looked up, or null: a lookup checks every source folder. */
  private readonly sources = new Map<string, string | null>();

  /**
   * `read` gives what a source file declares, `readCompiled` what a jar or class folder does;
   * both can cache (`compute` reads the classes). With `peekCompiled`, a jar or class folder
   * that isn't cached is left out for now and listed in `pendingCompiledRoots`, to be read by
   * `readPendingCompiled` off the startup path: reading all of SAP's jars takes a while.
   */
  constructor(
    private readonly project: ProjectModel,
    private readonly java: JavaFiles,
    private readonly read: (file: string) => JavaClassInfo | null = (file) => parseJavaClass(readText(file)),
    private readonly readCompiled: (root: string, compute: () => CompiledFacts) => CompiledFacts = (_root, compute) => compute(),
    private readonly peekCompiled?: (root: string) => CompiledFacts | undefined,
  ) {}

  get pendingCompiledRoots(): string[] {
    return [...this.pendingCompiled];
  }

  /** Reads a jar or class folder left out before; the next index has its classes. */
  readPendingCompiled(rootPath: string): void {
    const root = this.compiledRoots().find((r) => r.path === rootPath);
    this.pendingCompiled.delete(rootPath);
    if (!root || this.compiledFacts.has(rootPath)) return;
    this.compiledFacts.set(rootPath, this.readCompiled(rootPath, () => (root.kind === 'jar' ? jarFacts(rootPath) : folderFacts(rootPath))));
  }

  /** The jars and class folders read so far. */
  get compiledRootsRead(): ReadonlySet<string> {
    return new Set(this.compiledFacts.keys());
  }

  /** The beans a scan registers in a context, in a stable order. */
  beans(scan: SpringScan, context: SpringContext): SpringBean[] {
    const beans: SpringBean[] = [];
    // Classes with sources in the scanned packages: their compiled copies don't count.
    const withSources = new Set<string>();
    for (const root of this.java.roots.filter((r) => this.visible(r, context))) {
      for (const packageName of scan.packages) {
        for (const file of this.list(root.dir, packageName.split('.'))) {
          withSources.add(path.relative(root.dir, file).slice(0, -'.java'.length).split(path.sep).join('.'));
          const component = this.readFile(file, root.extension ?? '');
          if (!isComponent(component) || !scanIncludes(scan, component)) continue;
          beans.push({
            id: component.name,
            names: [component.name],
            className: component.className,
            abstract: false,
            topLevel: true,
            element: `@${simpleName(component.annotation)}`,
            file,
            extension: root.extension ?? '',
            location: { file, range: component.nameRange ?? START },
            scanned: true,
            supertypes: component.supertypes,
            ...(component.primary ? { primary: true } : {}),
          });
        }
      }
    }
    for (const root of this.compiledRoots().filter((r) => !r.web || (context.kind === 'web' && context.extension === r.web))) {
      for (const [className, info] of Object.entries(this.facts(root))) {
        if (!isComponent(info) || !scan.packages.some((p) => className.startsWith(`${p}.`)) || !scanIncludes(scan, info)) continue;
        if (withSources.has(className)) continue;
        if (!this.byClass.has(className)) this.byClass.set(className, { file: root.path, extension: root.extension, info, compiled: root.path });
        beans.push({
          id: info.name,
          names: [info.name],
          className,
          abstract: false,
          topLevel: true,
          element: `@${simpleName(info.annotation)}`,
          file: root.path,
          extension: root.extension,
          location: { file: root.path, range: START },
          scanned: true,
          compiled: root.path,
          supertypes: info.supertypes,
          ...(info.primary ? { primary: true } : {}),
        });
      }
    }
    return beans;
  }

  /**
   * What a class adds as a configuration class: from its source (in `extension` when given), or
   * else its compiled class.
   */
  configuration(className: string, context: SpringContext, extension?: string): JavaConfiguration | undefined {
    let entry = this.byClass.get(className);
    if (!entry) {
      const file = this.sourceOf(className, extension);
      if (file && !this.java.isGenerated(file)) {
        this.readFile(file, this.java.extensionOf(file) ?? '');
        entry = this.byClass.get(className);
      } else if (!file) {
        for (const root of this.compiledRoots().filter((r) => !r.web || (context.kind === 'web' && context.extension === r.web))) {
          const info = this.facts(root)[className];
          if (info) return this.toConfiguration(className, root.path, root.extension, info, root.path);
        }
      }
    }
    return entry && this.toConfiguration(className, entry.file, entry.extension, entry.info, entry.compiled);
  }

  private toConfiguration(className: string, file: string, extension: string, info: JavaClassInfo, compiled?: string): JavaConfiguration | undefined {
    const config = info.configuration;
    if (!config || info.abstract) return undefined;
    const at = { file, range: info.nameRange ?? START };
    return {
      className,
      beans: config.beanMethods.map((m) => {
        const names = m.names.length ? m.names : [m.method];
        const bean: SpringBean = {
          id: names[0]!,
          names,
          abstract: false,
          topLevel: true,
          element: '@Bean',
          file,
          extension,
          location: { file, range: m.nameRange ?? START },
          beanMethod: `${simpleName(className)}.${m.method}`,
          declaringClass: className,
        };
        if (m.className) bean.className = m.className;
        if (m.primary) bean.primary = true;
        if (compiled) bean.compiled = compiled;
        return bean;
      }),
      scans: config.componentScans.map((packages) => ({ packages, useDefaultFilters: true, includes: [], excludes: [], location: at })),
      imports: config.imports,
      importResources: config.importResources,
    };
  }

  /** Whether a scan of a scanned package could see a file in this folder (for files added). */
  coversDir(dir: string): boolean {
    return [...this.listings.keys()].some((listed) => isInside(listed, dir));
  }

  /** Forget the directory listings, after Java files were added or removed. */
  forget(): void {
    this.listings.clear();
    this.packageListings.clear();
    this.subfolders.clear();
    this.sources.clear();
  }

  /**
   * The source of a class, in the source folders of `extension` only when given: a lookup checks
   * each folder on disk, and there are hundreds.
   */
  private sourceOf(className: string, extension?: string): string | undefined {
    const key = `${extension ?? ''}|${className}`;
    let file = this.sources.get(key);
    if (file === undefined) {
      const relative = `${className.replace(/\$.*$/, '').split('.').join(path.sep)}.java`;
      const root = this.java.roots.find((r) => (extension === undefined || r.extension === extension) && existsSync(path.join(r.dir, relative)));
      file = root ? path.join(root.dir, relative) : null;
      this.sources.set(key, file);
    }
    return file ?? undefined;
  }

  /** Start a new round of scans (a new Spring index): what was seen and found is collected again. */
  reset(): void {
    this.seen.clear();
    this.found.clear();
    this.byClass.clear();
  }

  /** Jars and class folders of extensions without sources. */
  private compiledRoots(): CompiledRoot[] {
    if (this.compiled) return this.compiled;
    const roots: CompiledRoot[] = [];
    for (const e of this.project.extensions) {
      if (!existsSync(path.join(e.dir, 'src'))) {
        const bin = path.join(e.dir, 'bin');
        for (const name of filesIn(bin).filter((n) => n.endsWith('.jar')).sort()) roots.push({ path: path.join(bin, name), kind: 'jar', extension: e.name });
        const classes = path.join(e.dir, 'classes');
        if (existsSync(classes)) roots.push({ path: classes, kind: 'folder', extension: e.name });
      }
      if (e.webModule && !existsSync(path.join(e.dir, 'web', 'src'))) {
        const classes = path.join(e.dir, 'web', 'webroot', 'WEB-INF', 'classes');
        if (existsSync(classes)) roots.push({ path: classes, kind: 'folder', extension: e.name, web: e.name });
      }
    }
    this.compiled = roots;
    return roots;
  }

  /** What a jar's or class folder's classes declare, read once (and cached by `readCompiled`). */
  private facts(root: CompiledRoot): CompiledFacts {
    let facts = this.compiledFacts.get(root.path);
    if (!facts) {
      if (this.peekCompiled) {
        facts = this.peekCompiled(root.path);
        if (!facts) {
          this.pendingCompiled.add(root.path);
          return {};
        }
      } else {
        facts = this.readCompiled(root.path, () => (root.kind === 'jar' ? jarFacts(root.path) : folderFacts(root.path)));
      }
      this.compiledFacts.set(root.path, facts);
    }
    return facts;
  }

  /** What a file declares, read once per round (scans of several contexts share packages). */
  private readFile(file: string, extension: string): JavaClassInfo | null {
    if (this.seen.has(file)) return this.found.get(file) ?? null;
    this.seen.add(file);
    const info = this.read(file);
    if (info) {
      this.found.set(file, info);
      if (!this.byClass.has(info.className)) this.byClass.set(info.className, { file, extension, info });
    }
    return info;
  }

  /**
   * Source folders a context's classes come from: `src` of every extension; for a web context
   * also its own web/src, and the addon and commonweb sources of extensions it requires (ant
   * addoninstall copies them into the storefront) or whose files it reads. No test sources.
   */
  private visible(root: SourceRoot, context: SpringContext): boolean {
    if (root.folder === 'src') return true;
    if (context.kind !== 'web' || !root.extension) return false;
    if (root.folder === WEB_SOURCES) return root.extension === context.extension;
    if (!root.folder || !ADDON_SOURCES.includes(root.folder)) return false;
    const web = this.project.extensions.find((e) => e.name === context.extension);
    if (web?.requires.includes(root.extension)) return true;
    const owner = this.project.extensions.find((e) => e.name === root.extension);
    return Boolean(owner && context.files.some((f) => isInside(owner.dir, f)));
  }

  /**
   * Java files of a package and its subpackages in a source folder, sorted. Walks down the
   * package's segments through cached listings, so packages a folder doesn't have cost little.
   */
  private list(root: string, segments: string[]): string[] {
    const key = `${root}\0${segments.join('.')}`;
    const known = this.packageListings.get(key);
    if (known) return known;
    let dir = root;
    for (const segment of segments) {
      if (!this.subfoldersOf(dir).has(segment)) {
        this.packageListings.set(key, []);
        return [];
      }
      // Plain names under a normalized folder: no need for path.join's normalizing.
      dir = `${dir}${path.sep}${segment}`;
    }
    let files = this.listings.get(dir);
    if (!files) {
      // A package inside one already listed: take its part of that listing.
      let outer: string | undefined;
      for (let parent = path.dirname(dir); !outer && parent.length > root.length; parent = path.dirname(parent)) {
        if (this.listings.has(parent)) outer = parent;
      }
      const prefix = dir + path.sep;
      files = outer ? this.listings.get(outer)!.filter((f) => f.startsWith(prefix)) : javaFilesIn(dir);
      this.listings.set(dir, files);
    }
    this.packageListings.set(key, files);
    return files;
  }

  private subfoldersOf(dir: string): Set<string> {
    return this.entriesOf(dir).folders;
  }

  private filesOf(dir: string): Set<string> {
    return this.entriesOf(dir).files;
  }

  private entriesOf(dir: string): { folders: Set<string>; files: Set<string> } {
    let entries = this.subfolders.get(dir);
    if (!entries) {
      entries = { folders: new Set(), files: new Set() };
      try {
        for (const e of readdirSync(dir, { withFileTypes: true })) (e.isDirectory() ? entries.folders : entries.files).add(e.name);
      } catch {
        // No such folder.
      }
      this.subfolders.set(dir, entries);
    }
    return entries;
  }
}

function javaFilesIn(dir: string): string[] {
  const found: string[] = [];
  const pending = [dir];
  for (let current = pending.pop(); current; current = pending.pop()) {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name.endsWith('.java')) found.push(full);
    }
  }
  return found.sort();
}

function filesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Every top-level class of a jar that declares something for Spring. */
export function jarFacts(jar: string): CompiledFacts {
  const facts: CompiledFacts = {};
  const entries = readJarEntries(jar).filter((e) => e.name.endsWith('.class') && !e.name.includes('$'));
  forEachJarFile(jar, entries, (_name, data) => {
    const info = parseClassFile(data);
    if (info) facts[info.className] = info;
  });
  return facts;
}

/** Every top-level class of a class folder that declares something for Spring. */
export function folderFacts(dir: string): CompiledFacts {
  const facts: CompiledFacts = {};
  const pending = [dir];
  for (let current = pending.pop(); current; current = pending.pop()) {
    for (const entry of (() => {
      try {
        return readdirSync(current, { withFileTypes: true });
      } catch {
        return [];
      }
    })()) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name.endsWith('.class') && !entry.name.includes('$')) {
        try {
          const info = parseClassFile(readFileSync(full));
          if (info) facts[info.className] = info;
        } catch {
          // An unreadable class file.
        }
      }
    }
  }
  return facts;
}
