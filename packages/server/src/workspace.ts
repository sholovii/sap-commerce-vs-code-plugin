// What the server knows about each SAP Commerce installation in the workspace,
// kept up to date as files change.
import path from 'node:path';
import {
  BeanIndex,
  beansFilesOf,
  ComponentScanner,
  parseJavaClass,
  dependencyChecker,
  discoverProject,
  isInside,
  itemsFilesOf,
  JavaFiles,
  parseBeansXml,
  projectProperties,
  readProperties,
  parseItemsXml,
  parseSpringXml,
  springContextsOf,
  springResources,
  SpringIndex,
  TypeIndex,
  type BeansFile,
  type HybrisLayout,
  type ItemsFile,
  type CompiledFacts,
  type JavaClassInfo,
  type ProjectModel,
  type SpringFile,
  type SpringResources,
} from '@vscode-hybris/core';
import { FileCache } from './fileCache';
import { ImpexIndex } from './impexIndex';
import { ProcessIndex } from './processIndex';

/** Bump when what the parsers produce changes, so caches written by an older build are dropped. */
const CACHE_FORMAT = 6;

/** Text of files open in the editor, which may differ from what's on disk. */
export type OpenDocumentText = (file: string) => string | undefined;

export interface LoadStats {
  discoveryMs: number;
  typesMs: number;
  beansMs: number;
  springMs: number;
  cacheHits: number;
  cacheMisses: number;
}

interface Caches {
  items: FileCache<ItemsFile>;
  beans: FileCache<BeansFile>;
  spring: FileCache<SpringFile>;
  /** What each Java file in a scanned package declares for component scanning. */
  components: FileCache<JavaClassInfo | null>;
  /** The same for the compiled classes of a jar or class folder without sources. */
  compiled: FileCache<CompiledFacts>;
}

/** How a Java file changed: saved or changed on disk, added, removed, or edited in the editor (not saved). */
export type JavaChange = 'changed' | 'created' | 'deleted' | 'edited';

const emptySpringFile = (file: string, extension: string): SpringFile => ({ file, extension, beans: [], aliases: [], references: [], imports: [], scans: [] });

export class ProjectState {
  model!: ProjectModel;
  types!: TypeIndex;
  beans!: BeanIndex;
  spring!: SpringIndex;
  /** How the Spring contexts find files: for links to the files a location names. */
  springResources!: SpringResources;
  java!: JavaFiles;
  impex!: ImpexIndex;
  processes!: ProcessIndex;
  private scanner!: ComponentScanner;
  private properties?: Map<string, string>;
  private itemsFileOrder: { file: string; extension: string }[] = [];
  private beansFileOrder: { file: string; extension: string }[] = [];
  private readonly itemsFiles = new Map<string, ItemsFile>();
  private readonly beansFiles = new Map<string, BeansFile>();
  private readonly springFiles = new Map<string, SpringFile>();

  constructor(
    readonly layout: HybrisLayout,
    private readonly caches: Caches,
    private readonly openText: OpenDocumentText,
  ) {}

  /** Discovers extensions and builds every index. Also used after extension configuration changes. */
  load(): LoadStats {
    const before = this.cacheCounts();
    this.model = discoverProject(this.layout);
    this.java = new JavaFiles(this.model);
    this.scanner = new ComponentScanner(
      this.model,
      this.java,
      (file) => this.readComponent(file),
      (root, compute) => {
        try {
          return this.caches.compiled.getWith(root, compute);
        } catch {
          return compute();
        }
      },
      // Jars without a cache entry are read after startup: readCompiledInBackground.
      (root) => this.caches.compiled.peek(root),
    );
    this.impex = new ImpexIndex(this.model, this.openText);
    this.processes = new ProcessIndex(this.model, this.openText);
    this.properties = undefined;

    const timed = (build: () => void) => {
      const started = performance.now();
      build();
      return Math.round(performance.now() - started);
    };
    const typesMs = timed(() => {
      this.itemsFileOrder = itemsFilesOf(this.model);
      this.itemsFiles.clear();
      for (const { file, extension } of this.itemsFileOrder) this.itemsFiles.set(file, this.parseItems(file, extension));
      this.rebuildTypes();
    });
    const beansMs = timed(() => {
      this.beansFileOrder = beansFilesOf(this.model);
      this.beansFiles.clear();
      for (const { file, extension } of this.beansFileOrder) this.beansFiles.set(file, this.parseBeans(file, extension));
      this.rebuildBeans();
    });
    const springMs = timed(() => {
      this.springFiles.clear();
      this.rebuildSpring();
    });

    this.caches.items.retainOnly(new Set(this.itemsFileOrder.map((f) => f.file)));
    this.caches.beans.retainOnly(new Set(this.beansFileOrder.map((f) => f.file)));
    this.caches.spring.retainOnly(new Set(this.springFiles.keys()));
    this.caches.components.retainOnly(this.scanner.seen);
    this.caches.compiled.retainOnly(this.scanner.compiledRootsRead);
    this.saveCaches();
    const after = this.cacheCounts();
    return {
      discoveryMs: this.model.durationMs,
      typesMs,
      beansMs,
      springMs,
      cacheHits: after.hits - before.hits,
      cacheMisses: after.misses - before.misses,
    };
  }

  contains(file: string): boolean {
    return isInside(this.layout.hybrisDir, file);
  }

  isItemsFile(file: string): boolean {
    return this.itemsFiles.has(file);
  }

  isBeansFile(file: string): boolean {
    return this.beansFiles.has(file);
  }

  isSpringFile(file: string): boolean {
    return this.springFiles.has(file) || this.isLooseSpringFile(file);
  }

  /**
   * A -spring.xml file of a loaded extension that no context of ours lists: a test context, a
   * Backoffice widget context, an addon's cockpit context. Its names resolve in the core
   * context and in the file itself.
   */
  isLooseSpringFile(file: string): boolean {
    return !this.springFiles.has(file) && file.endsWith('-spring.xml') && this.model.extensions.some((e) => isInside(e.dir, file));
  }

  /**
   * Re-reads a changed file (from the editor if open) and rebuilds what depends on it.
   * Returns false if the file doesn't matter to any index.
   */
  updateFile(file: string): boolean {
    const name = path.basename(file);
    const items = this.itemsFileOrder.find((f) => f.file === file);
    if (items) {
      this.itemsFiles.set(file, this.parseItems(file, items.extension));
      this.rebuildTypes();
    } else if (this.beansFileOrder.some((f) => f.file === file)) {
      const entry = this.beansFileOrder.find((f) => f.file === file)!;
      this.beansFiles.set(file, this.parseBeans(file, entry.extension));
      this.rebuildBeans();
    } else if (this.springFiles.has(file)) {
      this.springFiles.delete(file);
      this.rebuildSpring();
    } else if (name === 'project.properties' || name === 'local.properties' || name === 'web.xml') {
      this.properties = undefined;
      this.rebuildSpring();
    } else {
      return false;
    }
    this.saveCaches();
    return true;
  }

  /** Whether a Java file is in a package a component scan looks at. */
  isScannedJavaFile(file: string): boolean {
    return this.scanner.seen.has(file);
  }

  /**
   * Takes note of a changed Java file; returns whether the Spring index must be rebuilt
   * (by `rebuildSpringIndex`, once for a batch of changes). Edits in the editor count only when
   * they change the bean (name, class, stereotype, supertypes), not where the class name is.
   */
  javaFileChanged(file: string, change: JavaChange): boolean {
    if (this.java.isGenerated(file)) {
      if (change === 'created' || change === 'deleted') this.java.invalidateGenerated();
      return false;
    }
    if (change === 'created') {
      const covered = this.scanner.coversDir(path.dirname(file));
      if (covered) this.scanner.forget();
      return covered;
    }
    if (!this.scanner.seen.has(file)) return false;
    if (change === 'deleted') {
      this.scanner.forget();
      this.caches.components.forget(file);
      return this.scanner.found.has(file);
    }
    const before = this.scanner.found.get(file) ?? null;
    const after = this.readComponent(file);
    // Where names are written doesn't matter while editing; it's read again on save.
    const key = (c: JavaClassInfo | null) => JSON.stringify(c, (k, v) => (change === 'edited' && k === 'nameRange' ? undefined : v));
    return key(before) !== key(after);
  }

  /**
   * Reads the jars and class folders the last index left out (no cache yet: the first start, or
   * SAP's jars changed), one per turn of the event loop, then rebuilds the Spring index.
   * Returns how many were read; 0 when none were left out or the project was loaded again.
   */
  async readCompiledInBackground(): Promise<number> {
    const scanner = this.scanner;
    const pending = scanner.pendingCompiledRoots;
    for (const root of pending) {
      await new Promise((resolve) => setImmediate(resolve));
      if (this.scanner !== scanner) return 0;
      scanner.readPendingCompiled(root);
    }
    if (pending.length) this.rebuildSpringIndex();
    return pending.length;
  }

  rebuildSpringIndex(): void {
    this.rebuildSpring();
    this.saveCaches();
  }

  /** Properties of the platform, the extensions' project.properties and local.properties, later ones winning. */
  propertyMap(): Map<string, string> {
    if (!this.properties) {
      const merged = this.layout.platformDir ? readProperties(path.join(this.layout.platformDir, 'project.properties')) : new Map<string, string>();
      for (const [k, v] of projectProperties(this.model)) merged.set(k, v);
      this.properties = merged;
    }
    return this.properties;
  }

  /** The files propertyMap reads, in order. */
  propertyFiles(): string[] {
    return [
      ...(this.layout.platformDir ? [path.join(this.layout.platformDir, 'project.properties')] : []),
      ...this.model.extensions.map((e) => path.join(e.dir, 'project.properties')),
      path.join(this.layout.configDir, 'local.properties'),
    ];
  }

  private parseItems(file: string, extension: string): ItemsFile {
    return this.parse(this.caches.items, file, (text) => parseItemsXml(text, file, extension), () => ({ file, extension, types: [], attributes: [], references: [] }));
  }

  private parseBeans(file: string, extension: string): BeansFile {
    return this.parse(this.caches.beans, file, (text) => parseBeansXml(text, file, extension), () => ({ file, extension, beans: [], references: [] }));
  }

  private parseSpring(file: string, extension: string): SpringFile {
    let spring = this.springFiles.get(file);
    if (!spring) {
      spring = this.parse(this.caches.spring, file, (text) => parseSpringXml(text, file, extension), () => emptySpringFile(file, extension));
      this.springFiles.set(file, spring);
    }
    return spring;
  }

  private parse<T>(cache: FileCache<T>, file: string, parse: (text: string) => T, empty: () => T): T {
    const open = this.openText(file);
    if (open !== undefined) return parse(open);
    try {
      return cache.get(file, parse);
    } catch {
      cache.forget(file);
      return empty();
    }
  }

  private rebuildTypes(): void {
    this.types = new TypeIndex(this.itemsFileOrder.flatMap((f) => this.itemsFiles.get(f.file) ?? []));
  }

  private rebuildBeans(): void {
    this.beans = new BeanIndex(this.beansFileOrder.flatMap((f) => this.beansFiles.get(f.file) ?? []));
  }

  private rebuildSpring(): void {
    const readImports = (file: string, extension: string) => this.parseSpring(file, extension).imports.map((i) => i.resource);
    const resources = springResources(this.model, readImports);
    this.springResources = resources;
    const contexts = springContextsOf(this.model, readImports, resources);
    this.scanner.reset();
    this.spring = new SpringIndex(contexts, this.springFiles, dependencyChecker(this.model), {
      java: this.scanner,
      resources,
      parse: (file, extension) => this.parseSpring(file, extension),
    });
  }

  /** What a Java file declares for component scanning: from the editor if open, else cached. */
  private readComponent(file: string): JavaClassInfo | null {
    const open = this.openText(file);
    if (open !== undefined) return parseJavaClass(open);
    try {
      return this.caches.components.get(file, parseJavaClass);
    } catch {
      this.caches.components.forget(file);
      return null;
    }
  }

  private saveCaches(): void {
    this.caches.items.save();
    this.caches.beans.save();
    this.caches.spring.save();
    this.caches.components.save();
    this.caches.compiled.save();
  }

  private cacheCounts() {
    const all = [this.caches.items, this.caches.beans, this.caches.spring, this.caches.components, this.caches.compiled];
    return { hits: all.reduce((n, c) => n + c.hits, 0), misses: all.reduce((n, c) => n + c.misses, 0) };
  }
}

export class Workspace {
  readonly projects: ProjectState[];

  constructor(layouts: readonly HybrisLayout[], storageDir: string | undefined, version: string, openText: OpenDocumentText) {
    this.projects = layouts.map((layout, i) => {
      const cache = <T>(kind: string) =>
        new FileCache<T>(storageDir ? path.join(storageDir, `${kind}-cache-${i}.json`) : undefined, `${version}:${CACHE_FORMAT}:${layout.hybrisDir}`);
      return new ProjectState(layout, { items: cache('items'), beans: cache('beans'), spring: cache('spring'), components: cache('components'), compiled: cache('compiled') }, openText);
    });
  }

  projectFor(file: string): ProjectState | undefined {
    return this.projects.find((p) => p.contains(file));
  }
}

/** Files whose change means the extension list must be discovered again. */
export function isExtensionConfigFile(file: string): boolean {
  const name = path.basename(file);
  return name === 'localextensions.xml' || name === 'extensioninfo.xml';
}
