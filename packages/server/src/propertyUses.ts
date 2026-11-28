// Where a project reads its configuration properties: the Java files of every source folder (not
// the generated ones), the Spring XML files the contexts read, and the own extensions' ImpEx
// files. Each file is read once and kept until it changes (`changed`); an open file is read from
// the editor every time. Read whole in the background after loading (`warmInBackground`), so the
// first Find References and the check don't wait for it.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { impexPropertyUses, isInside, javaPropertyUses, LineIndex, readText, springPropertyUses, type JavaFiles, type ProjectModel, type PropertyUse, type Range, type SourceRoot } from '@vscode-hybris/core';

export type PropertyUseKind = 'java' | 'springXml' | 'impex';

export interface PropertyUseAt {
  file: string;
  kind: PropertyUseKind;
  key: string;
  range: Range;
  hasDefault: boolean;
  /** Through a constant of the class: its name. */
  constant?: string;
}

interface UseFile {
  file: string;
  kind: PropertyUseKind;
  /** The loaded extension it's in. */
  extension: string | undefined;
  /** Under a test source folder. */
  inTests: boolean;
}

export interface PropertyUseSources {
  model: ProjectModel;
  java: JavaFiles;
  /** The Spring XML files of the contexts, on disk (not in jars). */
  springFiles(): Iterable<string>;
  impexFiles(): string[];
}

const SCAN: Record<PropertyUseKind, (text: string) => PropertyUse[]> = { java: javaPropertyUses, springXml: springPropertyUses, impex: impexPropertyUses };

export class PropertyUseIndex {
  private javaFiles?: UseFile[];
  /** The Java files of `checkedFiles`, when they were listed without the others. */
  private checkedJavaFiles?: UseFile[];
  private readonly onDisk = new Map<string, PropertyUseAt[]>();
  /** What `changed` last saw of a file, to tell whether an edit changed its uses. */
  private readonly seen = new Map<string, string>();
  /** Every file was read once (by warmInBackground or a request). */
  warmed = false;
  /** The files of `checkedUses` were read once without the others (warmCheckedInBackground). */
  private checkedWarmed = false;

  constructor(
    private readonly sources: PropertyUseSources,
    private readonly openText: (file: string) => string | undefined,
  ) {}

  /** Every file that can read properties, with its uses. */
  all(): { file: UseFile; uses: PropertyUseAt[] }[] {
    const result = this.files().map((file) => ({ file, uses: this.usesIn(file) }));
    this.warmed = true;
    return result;
  }

  /** Every use of a key. */
  usesOf(key: string): PropertyUseAt[] {
    return this.all().flatMap((f) => f.uses.filter((u) => u.key === key));
  }

  /** The uses of a file as it is now (from the editor if open); undefined when it isn't one of the files read. */
  usesOfFile(file: string): PropertyUseAt[] | undefined {
    const known = this.files().find((f) => f.file === file);
    return known && this.usesIn(known);
  }

  /**
   * The uses the check of reads looks at: those of the own extensions' Java files (not their
   * tests) and Spring XML files, in the order `all` lists them.
   */
  checkedUses(): PropertyUseAt[] {
    return this.checkedFiles().flatMap((file) => this.usesIn(file));
  }

  /** Whether the files of `checkedUses` were all read once: with every file, or on their own. */
  get checkedRead(): boolean {
    return this.warmed || this.checkedWarmed;
  }

  /** A file changed, came or went: read it again next time. Returns whether its uses differ from the last ones seen. */
  changed(file: string, change: 'created' | 'changed' | 'deleted' | 'edited'): boolean {
    if (file.endsWith('.java') && change !== 'changed' && change !== 'edited') {
      this.javaFiles = undefined;
      this.checkedJavaFiles = undefined;
    }
    const before = this.seen.get(file) ?? JSON.stringify(this.onDisk.get(file) ?? []);
    this.onDisk.delete(file);
    const now = JSON.stringify((change === 'deleted' ? undefined : this.usesOfFile(file)) ?? []);
    this.seen.set(file, now);
    return before !== now;
  }

  /** Reads every file, giving way to other work every few dozen milliseconds. */
  async warmInBackground(sliceMs = 40): Promise<void> {
    let slice = performance.now();
    for (const file of this.files()) {
      this.usesIn(file);
      if (performance.now() - slice >= sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        slice = performance.now();
      }
    }
    this.warmed = true;
  }

  /**
   * Reads only the files of `checkedUses`, giving way as warmInBackground does: for the command
   * line, whose checks look at nothing else (the editor reads every file, for Find References).
   */
  async warmCheckedInBackground(sliceMs = 40): Promise<void> {
    let slice = performance.now();
    for (const file of this.checkedFiles()) {
      this.usesIn(file);
      if (performance.now() - slice >= sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        slice = performance.now();
      }
    }
    this.checkedWarmed = true;
  }

  private readonly extensions = new Map<string, string | undefined>();

  private extensionOf(file: string): string | undefined {
    if (!this.extensions.has(file)) this.extensions.set(file, this.sources.model.extensions.find((e) => isInside(e.dir, file))?.name);
    return this.extensions.get(file);
  }

  private files(): UseFile[] {
    const java = (this.javaFiles ??= this.javaFilesOf(this.sources.java.roots.filter((root) => root.extension && !root.folder?.endsWith('gensrc'))));
    const spring = [...this.sources.springFiles()].map((file) => ({ file, kind: 'springXml' as const, extension: this.extensionOf(file), inTests: false }));
    const impex = this.sources.impexFiles().map((file) => ({ file, kind: 'impex' as const, extension: this.extensionOf(file), inTests: false }));
    return [...java, ...spring, ...impex];
  }

  /** The files of `checkedUses`: of `files`, the own extensions' Java files out of tests, and their Spring files; listed without the others. */
  private checkedFiles(): UseFile[] {
    const own = new Set(this.sources.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
    const isChecked = (file: UseFile) => file.kind !== 'impex' && !file.inTests && file.extension !== undefined && own.has(file.extension);
    const java = this.javaFiles?.filter(isChecked) ?? (this.checkedJavaFiles ??= this.javaFilesOf(
      this.sources.java.roots.filter((root) => root.extension && own.has(root.extension) && !root.folder?.endsWith('gensrc') && !root.folder?.endsWith('testsrc')),
    ));
    const spring = [...this.sources.springFiles()].map((file) => ({ file, kind: 'springXml' as const, extension: this.extensionOf(file), inTests: false })).filter(isChecked);
    return [...java, ...spring];
  }

  private javaFilesOf(roots: readonly SourceRoot[]): UseFile[] {
    return roots.flatMap((root) => javaFilesUnder(root.dir).map((file) => ({ file, kind: 'java' as const, extension: root.extension, inTests: Boolean(root.folder?.endsWith('testsrc')) })));
  }

  private usesIn(file: UseFile): PropertyUseAt[] {
    const open = this.openText(file.file);
    if (open !== undefined) return this.scan(file, open);
    let uses = this.onDisk.get(file.file);
    if (!uses) {
      let text: string;
      try {
        text = readText(file.file);
      } catch {
        text = '';
      }
      uses = this.scan(file, text);
      this.onDisk.set(file.file, uses);
    }
    return uses;
  }

  private scan(file: UseFile, text: string): PropertyUseAt[] {
    const found = SCAN[file.kind](text);
    if (!found.length) return [];
    const lines = new LineIndex(text);
    return found.map((u) => ({
      file: file.file,
      kind: file.kind,
      key: u.key,
      range: lines.range(u.span),
      hasDefault: u.hasDefault,
      ...(u.constant ? { constant: u.constant } : {}),
    }));
  }
}

function javaFilesUnder(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) javaFilesUnder(full, found);
    else if (entry.name.endsWith('.java')) found.push(full);
  }
  return found;
}
