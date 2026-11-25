// What the server knows about each SAP Commerce installation in the workspace,
// kept up to date as files change.
import path from 'node:path';
import {
  discoverProject,
  itemsFilesOf,
  parseItemsXml,
  TypeIndex,
  type HybrisLayout,
  type ItemsFile,
  type ProjectModel,
} from '@vscode-hybris/core';
import { FileCache } from './fileCache';

/** Text of files open in the editor, which may differ from what's on disk. */
export type OpenDocumentText = (file: string) => string | undefined;

export interface LoadStats {
  discoveryMs: number;
  typesMs: number;
  cacheHits: number;
  cacheMisses: number;
}

export class ProjectState {
  model!: ProjectModel;
  types!: TypeIndex;
  private itemsFileOrder: { file: string; extension: string }[] = [];
  private readonly itemsFiles = new Map<string, ItemsFile>();

  constructor(
    readonly layout: HybrisLayout,
    private readonly cache: FileCache<ItemsFile>,
    private readonly openText: OpenDocumentText,
  ) {}

  /** Discovers extensions and builds the type index. Also used after extension configuration changes. */
  load(): LoadStats {
    const hits = this.cache.hits;
    const misses = this.cache.misses;
    this.model = discoverProject(this.layout);
    const started = performance.now();
    this.itemsFileOrder = itemsFilesOf(this.model);
    this.itemsFiles.clear();
    for (const { file, extension } of this.itemsFileOrder) this.itemsFiles.set(file, this.parse(file, extension));
    this.rebuildTypes();
    this.cache.retainOnly(new Set(this.itemsFileOrder.map((f) => f.file)));
    this.cache.save();
    return {
      discoveryMs: this.model.durationMs,
      typesMs: Math.round(performance.now() - started),
      cacheHits: this.cache.hits - hits,
      cacheMisses: this.cache.misses - misses,
    };
  }

  contains(file: string): boolean {
    return file.startsWith(this.layout.hybrisDir + path.sep);
  }

  isItemsFile(file: string): boolean {
    return this.itemsFiles.has(file);
  }

  /** Re-reads one items.xml (from the editor if open) and rebuilds the index. Returns false if it isn't one. */
  updateItemsFile(file: string): boolean {
    const entry = this.itemsFileOrder.find((f) => f.file === file);
    if (!entry) return false;
    this.itemsFiles.set(file, this.parse(file, entry.extension));
    this.rebuildTypes();
    this.cache.save();
    return true;
  }

  private parse(file: string, extension: string): ItemsFile {
    const open = this.openText(file);
    if (open !== undefined) return parseItemsXml(open, file, extension);
    try {
      return this.cache.get(file, (text) => parseItemsXml(text, file, extension));
    } catch {
      this.cache.forget(file);
      return { file, extension, types: [], attributes: [], references: [] };
    }
  }

  private rebuildTypes(): void {
    this.types = new TypeIndex(this.itemsFileOrder.flatMap((f) => this.itemsFiles.get(f.file) ?? []));
  }
}

export class Workspace {
  readonly projects: ProjectState[];

  constructor(layouts: readonly HybrisLayout[], storageDir: string | undefined, version: string, openText: OpenDocumentText) {
    this.projects = layouts.map((layout, i) => {
      const cacheFile = storageDir ? path.join(storageDir, `items-cache-${i}.json`) : undefined;
      return new ProjectState(layout, new FileCache<ItemsFile>(cacheFile, `${version}:${layout.hybrisDir}`), openText);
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
