// What the server knows about each SAP Commerce installation in the workspace,
// kept up to date as files change.
import path from 'node:path';
import {
  BeanIndex,
  beansFilesOf,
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
  SpringIndex,
  TypeIndex,
  type BeansFile,
  type HybrisLayout,
  type ItemsFile,
  type ProjectModel,
  type SpringFile,
} from '@vscode-hybris/core';
import { FileCache } from './fileCache';
import { ImpexIndex } from './impexIndex';

/** Bump when what the parsers produce changes, so caches written by an older build are dropped. */
const CACHE_FORMAT = 4;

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
}

const emptySpringFile = (file: string, extension: string): SpringFile => ({ file, extension, beans: [], aliases: [], references: [], imports: [] });

export class ProjectState {
  model!: ProjectModel;
  types!: TypeIndex;
  beans!: BeanIndex;
  spring!: SpringIndex;
  java!: JavaFiles;
  impex!: ImpexIndex;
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
    this.impex = new ImpexIndex(this.model, this.openText);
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
    } else if (file.endsWith('.java') && this.java.isGenerated(file)) {
      this.java.invalidateGenerated();
      return true;
    } else {
      return false;
    }
    this.saveCaches();
    return true;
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
    const contexts = springContextsOf(this.model, (file, extension) => this.parseSpring(file, extension).imports.map((i) => i.resource));
    this.spring = new SpringIndex(contexts, this.springFiles, dependencyChecker(this.model));
  }

  private saveCaches(): void {
    this.caches.items.save();
    this.caches.beans.save();
    this.caches.spring.save();
  }

  private cacheCounts() {
    const all = [this.caches.items, this.caches.beans, this.caches.spring];
    return { hits: all.reduce((n, c) => n + c.hits, 0), misses: all.reduce((n, c) => n + c.misses, 0) };
  }
}

export class Workspace {
  readonly projects: ProjectState[];

  constructor(layouts: readonly HybrisLayout[], storageDir: string | undefined, version: string, openText: OpenDocumentText) {
    this.projects = layouts.map((layout, i) => {
      const cache = <T>(kind: string) =>
        new FileCache<T>(storageDir ? path.join(storageDir, `${kind}-cache-${i}.json`) : undefined, `${version}:${CACHE_FORMAT}:${layout.hybrisDir}`);
      return new ProjectState(layout, { items: cache('items'), beans: cache('beans'), spring: cache('spring') }, openText);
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
