// Caches what was computed from a file, keyed by its path, modification time and size,
// and keeps it on disk between sessions.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readText } from '@vscode-hybris/core';

interface Entry<T> {
  mtimeMs: number;
  size: number;
  value: T;
}

interface CacheFile<T> {
  version: string;
  entries: Record<string, Entry<T>>;
}

export class FileCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private dirty = false;
  hits = 0;
  misses = 0;

  /** `cacheFile` undefined keeps everything in memory. `version` invalidates old caches. */
  constructor(
    private readonly cacheFile: string | undefined,
    private readonly version: string,
  ) {
    if (!cacheFile) return;
    try {
      const saved = JSON.parse(readFileSync(cacheFile, 'utf8')) as CacheFile<T>;
      if (saved.version === version) for (const [file, entry] of Object.entries(saved.entries)) this.entries.set(file, entry);
    } catch {
      // No cache yet, or an unreadable one: start empty.
    }
  }

  /** Returns the cached value for `file`, or computes it from the file's text. */
  get(file: string, compute: (text: string) => T): T {
    return this.getWith(file, () => compute(readText(file)));
  }

  /** Returns the cached value for a file or folder, or computes it (for binary files and folders). */
  getWith(file: string, compute: () => T): T {
    const stat = statSync(file);
    const entry = this.entries.get(file);
    if (entry && entry.mtimeMs === stat.mtimeMs && entry.size === stat.size) {
      this.hits++;
      return entry.value;
    }
    this.misses++;
    const value = compute();
    this.entries.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, value });
    this.dirty = true;
    return value;
  }

  /** The cached value for a file or folder if it's still current; nothing is computed. */
  peek(file: string): T | undefined {
    let stat;
    try {
      stat = statSync(file);
    } catch {
      return undefined;
    }
    const entry = this.entries.get(file);
    if (!entry || entry.mtimeMs !== stat.mtimeMs || entry.size !== stat.size) return undefined;
    this.hits++;
    return entry.value;
  }

  forget(file: string): void {
    if (this.entries.delete(file)) this.dirty = true;
  }

  /** Drops entries for files that are no longer used. */
  retainOnly(files: ReadonlySet<string>): void {
    for (const file of this.entries.keys()) {
      if (!files.has(file)) {
        this.entries.delete(file);
        this.dirty = true;
      }
    }
  }

  /** Whether there are changes that save() would write. */
  get unsaved(): boolean {
    return this.cacheFile !== undefined && this.dirty;
  }

  save(): void {
    if (!this.cacheFile || !this.dirty) return;
    const data: CacheFile<T> = { version: this.version, entries: Object.fromEntries(this.entries) };
    mkdirSync(path.dirname(this.cacheFile), { recursive: true });
    const temporary = `${this.cacheFile}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(data));
    renameSync(temporary, this.cacheFile);
    this.dirty = false;
  }
}
