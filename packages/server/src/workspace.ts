// What the server knows about each SAP Commerce installation in the workspace,
// kept up to date as files change.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  BeanIndex,
  classFolderListing,
  JarContents,
  jarEntryOf,
  jarListing,
  readJarEntryText,
  projectClassFolders,
  projectJars,
  beansFilesOf,
  ComponentScanner,
  parseJavaClass,
  dependencyChecker,
  discoverProject,
  groovyFilesIn,
  isInside,
  itemsFilesOf,
  JavaFiles,
  parseBeansXml,
  buildPropertyIndex,
  readText,
  type PropertyIndex,
  parseItemsXml,
  parseSpringXml,
  springContextsOf,
  springResources,
  SpringIndex,
  TypeIndex,
  InterceptorIndex,
  interceptorKinds,
  PopulatorIndex,
  MergeDirectiveIndex,
  buildBeanTypeIndex,
  type BeanTypeIndex,
  FieldMappingIndex,
  type InterceptorKinds,
  type BeansFile,
  type HybrisLayout,
  type ItemsFile,
  type CompiledFacts,
  type JarListing,
  type JavaClassInfo,
  type ProjectModel,
  type SpringContext,
  type SpringFile,
  type SpringJava,
  type SpringResources,
} from '@vscode-hybris/core';
import { ClassMembersIndex } from './classMembers';
import { FileCache, parsedFileCodec, SplitCache, type Cache, type CacheCodec } from './fileCache';
import { ImpexIndex } from './impexIndex';
import { BackofficeWidgetFiles, type JarDefinitionCache } from './backofficeWidgets';
import { LocalizationFiles } from './localizations';
import { ProcessIndex } from './processIndex';
import { PropertyUseIndex } from './propertyUses';

/** The files of the optional config folder the platform reads. */
const OPTIONAL_PROPERTIES_FILE = /^\d{2}-local\.properties$/;

/** Bump when what the parsers produce changes, so caches written by an older build are dropped. */
const CACHE_FORMAT = 16;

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
  items: Cache<ItemsFile>;
  beans: Cache<BeansFile>;
  spring: Cache<SpringFile>;
  /** What each Java file in a scanned package declares for component scanning. */
  components: Cache<JavaClassInfo | null>;
  /** The same for the compiled classes of a jar or class folder without sources. */
  compiled: Cache<CompiledFacts>;
}

/** How a Java file changed: saved or changed on disk, added, removed, or edited in the editor (not saved). */
export type JavaChange = 'changed' | 'created' | 'deleted' | 'edited';

/** A file changed on disk, as the client's file watchers report it. */
export interface DiskChange {
  file: string;
  change: 'created' | 'changed' | 'deleted';
  /** Open in the editor: the editor's text counts, and its edits are taken in as they come. */
  open?: boolean;
}

/** What a batch of changes on disk left to do for a project. */
export interface ChangesTaken {
  /** The extensions must be discovered again: load the project. */
  reload: boolean;
  /** What the project's checks (items.xml, beans.xml, Backoffice, Spring) look at may have changed. */
  problems: boolean;
}

/** Where a rebuild of the Spring index spends its time, in ms. */
export interface SpringRebuildProfile {
  /** Finding the files of each context: properties, web.xml, imports, load order (and parsing what isn't parsed yet). */
  contextsMs: number;
  /** Component scans and configuration classes. */
  scansMs: number;
  /** Registering the beans and aliases of the files, in context order, and the lookups by class and name. */
  registrationsMs: number;
}

/** Whether a change on disk means the extension list must be discovered again. */
export function needsReload({ file, change }: DiskChange): boolean {
  return isExtensionConfigFile(file) || (change !== 'changed' && /-(items|beans)\.xml$/.test(file));
}

/** The indexes a changed file can be in. */
type IndexKind = 'types' | 'beans' | 'spring';

/** How the Spring contexts were laid out, and from what. */
interface SpringLayout {
  model: ProjectModel;
  jars: JarContents | undefined;
  resources: SpringResources;
  contexts: SpringContext[];
}

/** Whether two parses of a Spring file import the same locations, in the same order. */
export function sameImports(before: SpringFile, after: SpringFile): boolean {
  return before.imports.length === after.imports.length && before.imports.every((i, n) => i.resource === after.imports[n]!.resource);
}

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
  /** Where the project reads properties: Java, Spring XML, ImpEx. */
  propertyUses!: PropertyUseIndex;
  /** The type localization files of the loaded extensions. */
  localizations!: LocalizationFiles;
  /** The Backoffice widgets files and the widget, action and editor definitions. */
  widgets!: BackofficeWidgetFiles;
  private scanner!: ComponentScanner;
  private properties?: PropertyIndex;
  private propertyValues?: Map<string, string>;
  /** HYBRIS_OPT_CONFIG_DIR from the hybris.tests.environment setting. */
  private optionalConfigDir: string | undefined;
  private itemsFileOrder: { file: string; extension: string }[] = [];
  private beansFileOrder: { file: string; extension: string }[] = [];
  private readonly itemsFiles = new Map<string, ItemsFile>();
  private readonly beansFiles = new Map<string, BeansFile>();
  private readonly springFiles = new Map<string, SpringFile>();
  /** Spring files read again after a change, for the next rebuild to take (not to parse them twice). */
  private readonly rereadSpring = new Map<string, SpringFile>();
  /**
   * The files of each context, kept from one Spring index to the next: they change only with the
   * model, the jars' XML, the properties and web.xml, the imports of a file, or files coming or going.
   */
  private springLayout: SpringLayout | undefined;
  /** The classes and XML files of the project's jars: read after loading (readJarsInBackground). */
  jarContents: JarContents | undefined;
  /** The setters and supertypes of classes, for Spring XML's properties and the kinds of interceptors. */
  classMembers!: ClassMembersIndex;
  /** The interceptor mappings of the Spring index it was made from. */
  private interceptorIndex: InterceptorIndex | undefined;
  /** The converters and populators of the Spring index it was made from. */
  private populatorIndex: PopulatorIndex | undefined;
  /**
   * The beans of each context by type, for the lenses on injected fields: built in the background
   * (buildBeanTypesInBackground) once a lens asks for it, current while the Spring index, the jars'
   * classes and every class it read are the ones it was made from.
   */
  private beanTypeIndex: { index: BeanTypeIndex; members: ClassMembersIndex; jars: JarContents } | undefined;
  /** A lens asked for the beans by type while there was no current index. */
  private beanTypesAsked = false;
  /** OCC's field-level mappings, with what they were made from (the DTOs come from beans.xml and the jars' classes). */
  private fieldMappingIndex: { index: FieldMappingIndex; jars: JarContents | undefined; members: ClassMembersIndex } | undefined;
  /** The classes of every source folder: read in the background after the jars (or when first asked for), kept up to date as Java files come and go. */
  private sourceClasses: SourceClassIndex | undefined;
  /** Spring files inside jars, by the jar's size and time, kept across loads. */
  private readonly jarSpringFiles = new Map<string, { size: number; mtime: number; spring: SpringFile }>();
  /** The Groovy files of the own extensions, for the project-wide checks: found when first asked for, again after one comes or goes. */
  private groovyFileList: string[] | undefined;
  /** The definitions in each jar, by its size and time, kept across loads. */
  private readonly jarDefinitions: JarDefinitionCache = new Map();
  /** Each jar's listing, by its size and time, kept across loads. */
  private readonly jarListings = new Map<string, { size: number; mtime: number; listing: JarListing }>();

  constructor(
    readonly layout: HybrisLayout,
    private readonly caches: Caches,
    private readonly openText: OpenDocumentText,
  ) {}

  /**
   * Discovers extensions and builds every index. Also used after extension configuration changes.
   * If that throws, the project is left with no extensions and empty indexes (so requests on its
   * files answer nothing) and the error is thrown on; a later load can bring it back.
   */
  load(): LoadStats {
    this.groovyFileList = undefined;
    const before = this.cacheCounts();
    let stats;
    try {
      stats = this.build(discoverProject(this.layout));
    } catch (error) {
      // The caches are left as they were, for the next load.
      this.jarContents = undefined;
      this.build({ layout: this.layout, extensions: [], available: [], availableCount: 0, problems: [], durationMs: 0 });
      throw error;
    }
    this.caches.items.retainOnly(new Set(this.itemsFileOrder.map((f) => f.file)));
    this.caches.beans.retainOnly(new Set(this.beansFileOrder.map((f) => f.file)));
    this.caches.spring.retainOnly(new Set(this.springFiles.keys()));
    this.caches.components.retainOnly(this.scanner.seen);
    this.caches.compiled.retainOnly(this.scanner.compiledRootsRead);
    this.saveCaches();
    const after = this.cacheCounts();
    return { ...stats, cacheHits: after.hits - before.hits, cacheMisses: after.misses - before.misses };
  }

  /** Every index of a project model. */
  private build(model: ProjectModel): Omit<LoadStats, 'cacheHits' | 'cacheMisses'> {
    this.model = model;
    this.java = new JavaFiles(this.model);
    this.sourceClasses = undefined;
    this.classMembers = new ClassMembersIndex(
      this.java,
      () => this.jarContents,
      () => this.sourceClassIndex().names,
      (className) => this.sourceFileOf(className),
    );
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
    this.propertyValues = undefined;
    this.localizations = new LocalizationFiles(this.model, this.openText);
    this.widgets = new BackofficeWidgetFiles(this.model, this.openText, () => this.jarContents, this.jarDefinitions);
    this.propertyUses = new PropertyUseIndex(
      {
        model: this.model,
        java: this.java,
        springFiles: () => [...this.springFiles.keys()].filter((f) => !jarEntryOf(f)),
        impexFiles: () => this.impex.impexFiles(),
      },
      this.openText,
    );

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
      this.rereadSpring.clear();
      this.springLayout = undefined;
      this.rebuildSpring();
    });
    return { discoveryMs: model.durationMs, typesMs, beansMs, springMs };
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
   * Returns false if the file doesn't matter to any index. The caches are saved by saveCaches.
   */
  updateFile(file: string): boolean {
    const index = this.reread(file, 'changed');
    if (!index) return false;
    this.rebuild(new Set([index]));
    return true;
  }

  /**
   * Takes in a batch of files changed on disk: re-reads each, then rebuilds each index they
   * change once. Open files are left to their edits. The caches are saved by saveCaches.
   */
  /** The `.groovy` files of the own extensions (an extension inside another's folder gives its files once). */
  groovyFiles(): string[] {
    this.groovyFileList ??= [...new Set(this.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').flatMap((e) => groovyFilesIn(e.dir)))];
    return this.groovyFileList;
  }

  takeChanges(changes: readonly DiskChange[]): ChangesTaken {
    // The project is built again from scratch: the other changes come with it.
    if (changes.some(needsReload)) return { reload: true, problems: true };
    const indexes = new Set<IndexKind>();
    let problems = false;
    for (const { file, change, open } of changes) {
      if (file.endsWith('.java')) {
        // A component scan may find a new class, lose one, or see a bean renamed.
        if (this.javaFileChanged(file, change)) indexes.add('spring');
        // A class the beans by type were read from: its supertypes may be others now.
        this.javaClassChanged(file);
        // A property read or no longer read.
        if (this.propertyUses.changed(file, change)) problems = true;
        continue;
      }
      if (file.endsWith('.groovy')) {
        if (change !== 'changed') this.groovyFileList = undefined;
        continue;
      }
      if (file.endsWith('.impex')) {
        if (change !== 'changed') this.impex.forgetFileList();
        this.propertyUses.changed(file, change);
        continue;
      }
      // A Backoffice widgets file or a widget definition: the widget index, and its checks.
      if (this.widgets.changed(file, change)) {
        problems = true;
        continue;
      }
      // A type localization file: its keys, and what the localization checks report.
      if (this.localizations.changed(file, change)) {
        problems = true;
        continue;
      }
      if (file.endsWith('.xml')) this.propertyUses.changed(file, change);
      // A file added or removed can change what a classpath location or a pattern stands for.
      if (change !== 'changed' && file.endsWith('.xml')) this.springLayout = undefined;
      if (open) continue;
      const index = this.reread(file, change);
      if (index) indexes.add(index);
      if (this.isItemsFile(file) || this.isBeansFile(file) || this.isSpringFile(file) || file.endsWith('-backoffice-config.xml')) problems = true;
    }
    this.rebuild(indexes);
    return { reload: false, problems: problems || indexes.has('spring') };
  }

  /** Reads a changed file again, without rebuilding; returns the index it belongs to. */
  private reread(file: string, change: DiskChange['change']): IndexKind | undefined {
    const items = this.itemsFileOrder.find((f) => f.file === file);
    if (items) {
      this.itemsFiles.set(file, this.parseItems(file, items.extension));
      return 'types';
    }
    const beans = this.beansFileOrder.find((f) => f.file === file);
    if (beans) {
      this.beansFiles.set(file, this.parseBeans(file, beans.extension));
      return 'beans';
    }
    const spring = this.springFiles.get(file);
    if (spring) {
      this.springFiles.delete(file);
      // The contexts read the same files as long as no file's imports changed.
      if (change === 'deleted') this.springLayout = undefined;
      else {
        const now = this.readSpring(file, spring.extension);
        this.rereadSpring.set(file, now);
        if (!sameImports(spring, now)) this.springLayout = undefined;
      }
      return 'spring';
    }
    if (this.isPropertiesFile(file) || path.basename(file) === 'web.xml') {
      this.properties = undefined;
      this.propertyValues = undefined;
      this.springLayout = undefined;
      return 'spring';
    }
    return undefined;
  }

  private rebuild(indexes: ReadonlySet<IndexKind>): void {
    if (indexes.has('types')) this.rebuildTypes();
    if (indexes.has('beans')) this.rebuildBeans();
    if (indexes.has('spring')) this.rebuildSpring();
  }

  /** Drops the beans by type when they were read from the class of a Java file. */
  javaClassChanged(file: string): void {
    const className = this.beanTypeIndex && this.java.qualifiedNameOf(file);
    if (className && this.beanTypeIndex!.index.classes.has(className)) this.beanTypeIndex = undefined;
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
    if (change === 'created' || change === 'deleted') this.sourceClassChanged(file, change === 'created');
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

  /**
   * Reads what the project's jars hold (their central directories), a few jars per turn of the
   * event loop; jars read before and unchanged aren't read again. Then the class folders of
   * extensions that come compiled. Returns false when the project was loaded again meanwhile.
   */
  async readJarsInBackground(): Promise<boolean> {
    const model = this.model;
    const listings: [string, JarListing][] = [];
    const jars = projectJars(model);
    for (let i = 0; i < jars.length; i++) {
      if (i % 20 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
        if (this.model !== model) return false;
      }
      const jar = jars[i]!;
      let stat;
      try {
        stat = statSync(jar);
      } catch {
        continue;
      }
      let known = this.jarListings.get(jar);
      if (!known || known.size !== stat.size || known.mtime !== stat.mtimeMs) {
        known = { size: stat.size, mtime: stat.mtimeMs, listing: jarListing(jar) };
        this.jarListings.set(jar, known);
      }
      listings.push([jar, known.listing]);
    }
    const current = new Set(jars);
    for (const jar of this.jarListings.keys()) if (!current.has(jar)) this.jarListings.delete(jar);
    // Class folders of extensions that come compiled: listed again each time (a build changes them).
    for (const folder of projectClassFolders(model)) {
      await new Promise((resolve) => setImmediate(resolve));
      if (this.model !== model) return false;
      listings.push([folder, classFolderListing(folder)]);
    }
    // And the classes of the source folders, which the Spring checks look in too.
    if (!(await this.readSourceClassesInBackground())) return false;
    this.jarContents = new JarContents(listings);
    // The Spring index again, with the XML files the contexts read from jars.
    this.rebuildSpring();
    // The classes of the own beans that set properties, and their supertypes, for the property check.
    const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
    const classes = new Set<string>();
    for (const file of this.spring.files.values()) {
      if (!own.has(file.extension)) continue;
      for (const bean of file.beans) if (bean.properties && bean.className) classes.add(bean.className);
    }
    // And the interceptors' classes, for their kinds.
    for (const mapping of this.interceptors().mappings) if (mapping.interceptor?.className) classes.add(mapping.interceptor.className);
    let read = 0;
    for (const className of classes) {
      if (++read % 50 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
        if (this.model !== model) return false;
      }
      this.classMembers.warm(className);
    }
    return true;
  }

  /** The classes the source folders have (by their files' paths), and by simple name. */
  sourceClassIndex(): SourceClassIndex {
    if (!this.sourceClasses) {
      const index = emptySourceClassIndex();
      this.java.roots.forEach((root, i) => addSourceClasses(root.dir, i, index));
      this.sourceClasses = index;
    }
    return this.sourceClasses;
  }

  /**
   * The source file of a class as JavaFiles.find gives it, from the source class index without
   * looking at the disk; undefined when the index can't tell (then find has to look).
   */
  sourceFileOf(className: string): string | undefined {
    const root = this.sourceClassIndex().rootOf.get(className);
    return root === undefined ? undefined : path.join(this.java.roots[root]!.dir, `${className.split('.').join(path.sep)}.java`);
  }

  /** The same, read one source folder per turn of the event loop. Returns false when the project was loaded again meanwhile. */
  private async readSourceClassesInBackground(): Promise<boolean> {
    const java = this.java;
    const index = emptySourceClassIndex();
    for (const [i, root] of java.roots.entries()) {
      await new Promise((resolve) => setImmediate(resolve));
      if (this.java !== java) return false;
      addSourceClasses(root.dir, i, index);
    }
    this.sourceClasses ??= index;
    return true;
  }

  private sourceClassChanged(file: string, created: boolean): void {
    const name = this.sourceClasses && file.endsWith('.java') ? this.java.qualifiedNameOf(file) : undefined;
    if (!name) return;
    const simple = name.slice(name.lastIndexOf('.') + 1);
    const { names, bySimpleName, rootOf } = this.sourceClasses!;
    const others = (bySimpleName.get(simple) ?? []).filter((n) => n !== name);
    // Which folder has it first is left to JavaFiles.find again.
    rootOf.delete(name);
    if (created) {
      names.add(name);
      bySimpleName.set(simple, [...others, name]);
    } else {
      names.delete(name);
      bySimpleName.set(simple, others);
    }
  }

  /** The interceptor mappings the platform's registry gets, from the current Spring index. */
  interceptors(): InterceptorIndex {
    if (this.interceptorIndex?.spring !== this.spring) this.interceptorIndex = new InterceptorIndex(this.spring);
    return this.interceptorIndex;
  }

  /** What the converters, populator lists and configurable populators run, from the current Spring index. */
  populators(): PopulatorIndex {
    if (this.populatorIndex?.spring !== this.spring) {
      const supertypes = (name: string) => this.classMembers.supertypesOf(name);
      this.populatorIndex = new PopulatorIndex(this.spring, supertypes, new MergeDirectiveIndex(this.spring, supertypes));
    }
    return this.populatorIndex;
  }

  /** What the list and map merge directives add, from the current Spring index (the populator index's, which applies them to converters too). */
  mergeDirectives(): MergeDirectiveIndex {
    return this.populators().merges!;
  }

  /** OCC's field-level mappings and their fields, from the current Spring index, beans.xml and class files. */
  fieldMappings(): FieldMappingIndex {
    const known = this.fieldMappingIndex;
    if (known && known.index.spring === this.spring && known.index.beans === this.beans && known.jars === this.jarContents && known.members === this.classMembers) return known.index;
    const members = this.classMembers;
    const index = new FieldMappingIndex(this.spring, this.beans, (name) => members.declaredFieldsOf(name));
    this.fieldMappingIndex = { index, jars: this.jarContents, members };
    return index;
  }

  /** The kinds of an interceptor class, from its interfaces and its supertypes'. */
  interceptorKinds(className: string): InterceptorKinds {
    return interceptorKinds(className, (name) => this.classMembers.supertypesOf(name));
  }

  /** A class's direct superclass and interfaces; undefined when it can't be read. */
  supertypesOf(className: string): readonly string[] | undefined {
    return this.classMembers.supertypesOf(className);
  }

  /** The beans by type when the index is current; else undefined, and noted for takeBeanTypesAsked. */
  beanTypes(): BeanTypeIndex | undefined {
    const known = this.beanTypeIndex;
    if (known && known.index.spring === this.spring && known.members === this.classMembers && known.jars === this.jarContents) return known.index;
    this.beanTypesAsked = true;
    return undefined;
  }

  /** Whether a lens asked for the beans by type since the last call, and the jars are read so that it can be built. */
  takeBeanTypesAsked(): boolean {
    const asked = this.beanTypesAsked && this.jarContents !== undefined;
    if (asked) this.beanTypesAsked = false;
    return asked;
  }

  /**
   * Builds the beans by type for the current Spring index, a few classes per turn of the event loop.
   * Returns false when the Spring index, the project or the jars changed meanwhile (the next lens
   * request asks again), or the jars aren't read yet.
   */
  async buildBeanTypesInBackground(): Promise<boolean> {
    const { spring, classMembers: members, jarContents: jars } = this;
    if (!jars) return false;
    const steps = buildBeanTypeIndex(spring, members.supertypesReader());
    for (;;) {
      const step = steps.next();
      if (step.done) {
        this.beanTypeIndex = { index: step.value, members, jars };
        return true;
      }
      await new Promise((resolve) => setImmediate(resolve));
      if (this.spring !== spring || this.classMembers !== members || this.jarContents !== jars) return false;
    }
  }

  rebuildSpringIndex(): void {
    this.rebuildSpring();
    this.saveCaches();
  }

  /** Every property with each file that defines it, in the order the platform reads them (open files as edited). */
  propertyIndex(): PropertyIndex {
    this.properties ??= buildPropertyIndex({
      layout: this.layout,
      extensions: this.model.extensions,
      ...(this.optionalConfigDir ? { optionalConfigDir: this.optionalConfigDir } : {}),
      readText: (file) => {
        const open = this.openText(file);
        if (open !== undefined) return open;
        try {
          return readText(file);
        } catch {
          return undefined;
        }
      },
    });
    return this.properties;
  }

  /** Every property with its winning value. */
  propertyMap(): Map<string, string> {
    return (this.propertyValues ??= this.propertyIndex().map());
  }

  /** The files the properties are read from, in order. */
  propertyFiles(): string[] {
    return this.propertyIndex().files();
  }

  /**
   * A properties file the platform reads, or would once it exists: a project.properties or
   * production.properties of an extension, local.properties, a `NN-local.properties` of the
   * optional config folder, and the platform's advanced.properties and build numbers.
   */
  isPropertiesFile(file: string): boolean {
    if (this.propertyIndex().sources.some((s) => s.file === file)) return true;
    const name = path.basename(file);
    if (name === 'local.properties') return path.dirname(file) === this.layout.configDir;
    if (name === 'project.properties' || name === 'production.properties') return this.model.extensions.some((e) => path.dirname(file) === e.dir) || path.dirname(file) === this.layout.platformDir;
    const optional = this.propertyIndex().optionalConfig?.dir;
    return Boolean(optional) && path.dirname(file) === optional && OPTIONAL_PROPERTIES_FILE.test(name);
  }

  /**
   * HYBRIS_OPT_CONFIG_DIR, from the hybris.tests.environment setting. Returns whether it changed;
   * the properties and the Spring index are read again then.
   */
  setOptionalConfigDir(dir: string | undefined): boolean {
    const value = dir?.trim() || undefined;
    if (value === this.optionalConfigDir) return false;
    this.optionalConfigDir = value;
    this.properties = undefined;
    this.propertyValues = undefined;
    this.springLayout = undefined;
    if (this.model) this.rebuildSpring();
    return true;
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
      spring = this.rereadSpring.get(file) ?? this.readSpring(file, extension);
      this.springFiles.set(file, spring);
    }
    return spring;
  }

  /** A Spring file as it is now: from the editor if open, a jar, or the cache. */
  private readSpring(file: string, extension: string): SpringFile {
    return jarEntryOf(file) ? this.parseJarSpring(file, extension) : this.parse(this.caches.spring, file, (text) => parseSpringXml(text, file, extension), () => emptySpringFile(file, extension));
  }

  /** A Spring file inside a jar, parsed again only when the jar changes. */
  private parseJarSpring(file: string, extension: string): SpringFile {
    const jar = jarEntryOf(file)!.jar;
    let stat;
    try {
      stat = statSync(jar);
    } catch {
      return emptySpringFile(file, extension);
    }
    const known = this.jarSpringFiles.get(file);
    if (known && known.size === stat.size && known.mtime === stat.mtimeMs) return known.spring;
    const text = readJarEntryText(file);
    const spring = text === undefined ? emptySpringFile(file, extension) : parseSpringXml(text, file, extension);
    this.jarSpringFiles.set(file, { size: stat.size, mtime: stat.mtimeMs, spring });
    return spring;
  }

  private parse<T>(cache: Cache<T>, file: string, parse: (text: string) => T, empty: () => T): T {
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

  /** Rebuilds the Spring index and says where the time went (for the performance smoke). */
  profileSpringRebuild(): SpringRebuildProfile {
    const profile = { contextsMs: 0, scansMs: 0, registrationsMs: 0 };
    this.rebuildSpring(profile);
    return profile;
  }

  private rebuildSpring(profile?: SpringRebuildProfile): void {
    const started = performance.now();
    const { resources, contexts } = this.currentSpringLayout();
    this.springResources = resources;
    const laidOut = performance.now();
    this.scanner.reset();
    let java: SpringJava = this.scanner;
    if (profile) {
      const scanner = this.scanner;
      const timed = <T>(work: () => T): T => {
        const at = performance.now();
        try {
          return work();
        } finally {
          profile.scansMs += performance.now() - at;
        }
      };
      java = { beans: (scan, context) => timed(() => scanner.beans(scan, context)), configuration: (name, context, extension) => timed(() => scanner.configuration(name, context, extension)) };
    }
    this.spring = new SpringIndex(contexts, this.springFiles, dependencyChecker(this.model), {
      java,
      resources,
      parse: (file, extension) => this.parseSpring(file, extension),
    });
    // What wasn't taken is no longer read by any context.
    this.rereadSpring.clear();
    if (profile) {
      profile.contextsMs += laidOut - started;
      profile.registrationsMs += performance.now() - laidOut - profile.scansMs;
    }
  }

  /** The files of each context: the last layout while nothing it depends on changed, else laid out again. */
  private currentSpringLayout(): SpringLayout {
    const known = this.springLayout;
    // A file gone without its own event (its folder removed, say) counts too.
    const intact = (layout: SpringLayout) => layout.contexts.every((c) => c.files.every((f) => jarEntryOf(f) !== undefined || existsSync(f)));
    if (known && known.model === this.model && known.jars === this.jarContents && intact(known)) return known;
    return (this.springLayout = this.laySpringContexts());
  }

  private laySpringContexts(): SpringLayout {
    const readImports = (file: string, extension: string) => this.parseSpring(file, extension).imports.map((i) => i.resource);
    // Once the jars are read, classpath locations no resources folder has are looked for in them.
    const resources = springResources(this.model, readImports, this.jarContents);
    return { model: this.model, jars: this.jarContents, resources, contexts: springContextsOf(this.model, readImports, resources, this.propertyMap()) };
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

  /** Whether a cache has changes not written to disk yet. */
  hasUnsavedCaches(): boolean {
    return this.allCaches().some((cache) => cache.unsaved);
  }

  /** Writes what changed in the caches to disk: only the files of the halves (SAP's, own) that changed. */
  saveCaches(): void {
    for (const cache of this.allCaches()) cache.save();
  }

  private allCaches(): Cache<unknown>[] {
    return [this.caches.items, this.caches.beans, this.caches.spring, this.caches.components, this.caches.compiled];
  }

  private cacheCounts() {
    const all = this.allCaches();
    return { hits: all.reduce((n, c) => n + c.hits, 0), misses: all.reduce((n, c) => n + c.misses, 0) };
  }
}

/** Adds the classes under a source folder to an index. */
/** The classes of the source folders, by simple name, and the folder each is in first (its index in JavaFiles.roots). */
export interface SourceClassIndex {
  names: Set<string>;
  bySimpleName: Map<string, string[]>;
  /**
   * Where JavaFiles.find would find the class: the first folder, in the roots' order, whose
   * file has the class name's path. Left out where the files listed may not be what find sees:
   * a name from a folder with a dot in its name, and every folder after a symbolic link or a
   * folder that couldn't be listed.
   */
  rootOf: Map<string, number>;
  /** No symbolic link or unlisted folder seen so far. */
  exact: boolean;
}

function emptySourceClassIndex(): SourceClassIndex {
  return { names: new Set(), bySimpleName: new Map(), rootOf: new Map(), exact: true };
}

function addSourceClasses(dir: string, root: number, index: SourceClassIndex): void {
  const pending = [{ dir, prefix: '', plain: true }];
  for (let current = pending.pop(); current; current = pending.pop()) {
    let entries;
    try {
      entries = readdirSync(current.dir, { withFileTypes: true });
    } catch {
      index.exact = false;
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) index.exact = false;
      if (entry.isDirectory()) pending.push({ dir: path.join(current.dir, entry.name), prefix: `${current.prefix}${entry.name}.`, plain: current.plain && !entry.name.includes('.') });
      else if (entry.name.endsWith('.java')) {
        const simple = entry.name.slice(0, -'.java'.length);
        const name = `${current.prefix}${simple}`;
        if (index.names.has(name)) continue;
        index.names.add(name);
        index.bySimpleName.set(simple, [...(index.bySimpleName.get(simple) ?? []), name]);
        if (index.exact && current.plain && !simple.includes('.')) index.rootOf.set(name, root);
      }
    }
  }
}

export class Workspace {
  readonly projects: ProjectState[];

  constructor(layouts: readonly HybrisLayout[], storageDir: string | undefined, version: string, openText: OpenDocumentText) {
    if (storageDir) removeOldCaches(storageDir);
    this.projects = layouts.map((layout, i) => {
      const sap = isSapFile(layout);
      const format = `${version}:${CACHE_FORMAT}:${layout.hybrisDir}`;
      // SAP's files and the project's own apart: `<kind>-sap-<i>.json` is written again only when SAP's files change.
      const cache = <T>(kind: string, codec?: CacheCodec<T>) => {
        const file = (owner: string) => (storageDir ? path.join(storageDir, `${kind}-${owner}-${i}.json`) : undefined);
        return new SplitCache<T>(new FileCache(file('sap'), format, codec), new FileCache(file('own'), format, codec), sap);
      };
      return new ProjectState(layout, { items: cache('items', parsedFileCodec()), beans: cache('beans', parsedFileCodec()), spring: cache('spring', parsedFileCodec()), components: cache('components'), compiled: cache('compiled') }, openText);
    });
  }

  projectFor(file: string): ProjectState | undefined {
    return this.projects.find((p) => p.contains(file));
  }
}

/**
 * Whether a file is SAP's: in the platform or in bin/modules, as the area of an extension is told
 * (`areaOf`). Everything else is the project's own, and so is a file whose owner can't be told
 * (outside every extension): the own caches are the small ones written on every change.
 */
function isSapFile(layout: HybrisLayout): (file: string) => boolean {
  const dirs = [path.join(layout.binDir, 'platform'), path.join(layout.binDir, 'modules'), ...(layout.platformDir ? [layout.platformDir] : [])];
  return (file) => dirs.some((dir) => isInside(dir, file));
}

/** The caches' names before SAP's files and the project's own were kept apart, and their temporary files. */
const OLD_CACHE_FILE = /^(items|beans|spring|components|compiled)-cache-\d+\.json(\.\d+\.tmp)?$/;

/** Removes cache files under the old names; nothing else in the folder (the packed jars of the classpath live there too). */
function removeOldCaches(storageDir: string): void {
  let names: string[];
  try {
    names = readdirSync(storageDir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!OLD_CACHE_FILE.test(name)) continue;
    try {
      rmSync(path.join(storageDir, name), { force: true });
    } catch {
      // Left for the next start.
    }
  }
}

/** Files whose change means the extension list must be discovered again. */
export function isExtensionConfigFile(file: string): boolean {
  const name = path.basename(file);
  return name === 'localextensions.xml' || name === 'extensioninfo.xml';
}
