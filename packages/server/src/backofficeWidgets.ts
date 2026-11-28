// The Backoffice widgets files of a project and the widget, action and editor definitions, for
// navigation and the widget checks: each file read once and kept until it changes (an open one
// from the editor), the definitions in jars once the jars are read, kept by the jar's size and
// time across loads. The index is built when first asked for, and in the background after the
// jars are read (`warmInBackground`).
import { statSync } from 'node:fs';
import path from 'node:path';
import {
  collectWidgetsFiles,
  definitionEntriesInJars,
  definitionFilesOnDisk,
  forEachJarFile,
  jarEntryPath,
  LineIndex,
  parseComponentDefinition,
  parseWidgetsXml,
  readJarEntries,
  readText,
  WidgetIndex,
  withoutBuiltCopies,
  type IndexedDefinition,
  type JarContents,
  type ProjectModel,
  type WidgetsFile,
} from '@vscode-hybris/core';

/** Definitions read from a jar, by its size and time. */
export type JarDefinitionCache = Map<string, { size: number; mtime: number; definitions: IndexedDefinition[] }>;

interface Parsed<T> {
  mtimeMs: number;
  size: number;
  text?: string;
  value: T | undefined;
  lines: LineIndex;
}

export class BackofficeWidgetFiles {
  private built?: { index: WidgetIndex; jars: JarContents | undefined };
  private readonly files = new Map<string, Parsed<WidgetsFile>>();
  private readonly definitionFiles = new Map<string, Parsed<IndexedDefinition['definition']>>();
  private definitionList?: string[];
  /** How long the last full build took, in ms. */
  lastBuildMs = 0;

  constructor(
    private readonly model: ProjectModel,
    private readonly openText: (file: string) => string | undefined,
    private readonly jars: () => JarContents | undefined,
    private readonly jarDefinitions: JarDefinitionCache,
  ) {}

  /** The widgets files and definitions, built again when one changed or the jars were read. */
  index(): WidgetIndex {
    const jars = this.jars();
    if (this.built && this.built.jars === jars && this.openFilesUnchanged()) return this.built.index;
    const started = performance.now();
    const files = collectWidgetsFiles(this.model, (source) => {
      const parsed = this.read(this.files, source.file, parseWidgetsXml);
      return parsed?.value ? { parsed: parsed.value, lines: parsed.lines } : undefined;
    });
    const definitions: IndexedDefinition[] = [];
    for (const file of (this.definitionList ??= definitionFilesOnDisk(this.model))) {
      const parsed = this.read(this.definitionFiles, file, parseComponentDefinition);
      if (parsed?.value) definitions.push({ file, definition: parsed.value, lines: parsed.lines });
    }
    if (jars) definitions.push(...this.definitionsInJars(jars));
    const index = new WidgetIndex(files, withoutBuiltCopies(definitions), files.some((f) => f.source.role === 'main'), Boolean(jars));
    this.built = { index, jars };
    this.lastBuildMs = Math.round(performance.now() - started);
    return index;
  }

  /** Whether the open files the index was built from still have the text it read. */
  private openFilesUnchanged(): boolean {
    for (const [file, parsed] of [...this.files, ...this.definitionFiles]) {
      const open = this.openText(file);
      if (open !== parsed.text) return false;
    }
    return true;
  }

  private read<T>(cache: Map<string, Parsed<T>>, file: string, parse: (text: string) => T | undefined): Parsed<T> | undefined {
    const open = this.openText(file);
    let stat = { mtimeMs: 0, size: 0 };
    if (open === undefined) {
      try {
        const s = statSync(file);
        stat = { mtimeMs: s.mtimeMs, size: s.size };
      } catch {
        cache.delete(file);
        return undefined;
      }
    }
    const known = cache.get(file);
    if (known && (open !== undefined ? known.text === open : known.text === undefined && known.mtimeMs === stat.mtimeMs && known.size === stat.size)) return known;
    let text = open;
    if (text === undefined) {
      try {
        text = readText(file);
      } catch {
        return undefined;
      }
    }
    const parsed: Parsed<T> = { ...stat, ...(open !== undefined ? { text: open } : {}), value: parse(text), lines: new LineIndex(text) };
    cache.set(file, parsed);
    return parsed;
  }

  private definitionsInJars(jars: JarContents): IndexedDefinition[] {
    const result: IndexedDefinition[] = [];
    const byJar = definitionEntriesInJars(jars.allXml());
    for (const [jar, entries] of byJar) {
      let stat;
      try {
        stat = statSync(jar);
      } catch {
        continue;
      }
      let known = this.jarDefinitions.get(jar);
      if (!known || known.size !== stat.size || known.mtime !== stat.mtimeMs) {
        const definitions: IndexedDefinition[] = [];
        const wanted = new Set(entries);
        forEachJarFile(jar, readJarEntries(jar).filter((e) => wanted.has(e.name)), (name, data) => {
          const text = data.toString('utf8');
          const definition = parseComponentDefinition(text);
          if (definition) definitions.push({ file: jarEntryPath(jar, name), definition, lines: new LineIndex(text) });
        });
        known = { size: stat.size, mtime: stat.mtimeMs, definitions };
        this.jarDefinitions.set(jar, known);
      }
      result.push(...known.definitions);
    }
    for (const jar of this.jarDefinitions.keys()) if (!byJar.has(jar)) this.jarDefinitions.delete(jar);
    return result;
  }

  /** Whether a file is one the index reads or may read: a widgets file or a definition. */
  concerns(file: string): boolean {
    const name = path.basename(file);
    return name.endsWith('widgets.xml') || name === 'definition.xml' || this.files.has(file);
  }

  /** A file changed, came or went on disk. Returns whether it's one the index reads. */
  changed(file: string, change: 'created' | 'changed' | 'deleted'): boolean {
    if (!this.concerns(file)) return false;
    this.files.delete(file);
    this.definitionFiles.delete(file);
    if (change !== 'changed' && path.basename(file) === 'definition.xml') this.definitionList = undefined;
    this.built = undefined;
    return true;
  }

  /** Builds the index, after the jars are read. */
  async warmInBackground(): Promise<void> {
    await new Promise((resolve) => setImmediate(resolve));
    this.index();
  }
}
