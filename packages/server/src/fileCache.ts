// Caches what was computed from a file, keyed by its path, modification time and size,
// and keeps it on disk between sessions.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readText, type Location } from '@vscode-hybris/core';

interface Entry<T> {
  mtimeMs: number;
  size: number;
  value: T;
}

interface CacheFile {
  version: string;
  entries: Record<string, Entry<unknown>>;
}

/** How a value is written to disk and read back. */
export interface CacheCodec<T> {
  /** The value as JSON text. */
  write(value: T): string;
  /** The value from what JSON.parse made of `write`'s text (it may be changed in place). */
  read(stored: unknown): T;
}

const asJson: CacheCodec<never> = { write: (value) => JSON.stringify(value), read: (stored) => stored as never };

/** What a cache does, whether it's one file on disk or SAP's files and the project's own in two. */
export interface Cache<T> {
  readonly hits: number;
  readonly misses: number;
  readonly unsaved: boolean;
  get(file: string, compute: (text: string) => T): T;
  getWith(file: string, compute: () => T): T;
  peek(file: string): T | undefined;
  forget(file: string): void;
  retainOnly(files: { has(file: string): boolean }): void;
  save(): void;
}

export class FileCache<T> implements Cache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private dirty = false;
  hits = 0;
  misses = 0;

  /** `cacheFile` undefined keeps everything in memory. `version` invalidates old caches. */
  constructor(
    private readonly cacheFile: string | undefined,
    private readonly version: string,
    private readonly codec: CacheCodec<T> = asJson,
  ) {
    if (!cacheFile) return;
    try {
      const saved = JSON.parse(readFileSync(cacheFile, 'utf8')) as CacheFile;
      if (saved.version !== version) return;
      // All or nothing: a value that can't be read back means an unreadable cache.
      const read = Object.entries(saved.entries).map(([file, { mtimeMs, size, value }]) => [file, { mtimeMs, size, value: codec.read(value) }] as const);
      for (const [file, entry] of read) this.entries.set(file, entry);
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
  retainOnly(files: { has(file: string): boolean }): void {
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
    // Written entry by entry, so each value goes through the codec; the same document as a CacheFile.
    const entries = [...this.entries].map(([file, { mtimeMs, size, value }]) => `${JSON.stringify(file)}:{"mtimeMs":${JSON.stringify(mtimeMs)},"size":${JSON.stringify(size)},"value":${this.codec.write(value)}}`);
    mkdirSync(path.dirname(this.cacheFile), { recursive: true });
    const temporary = `${this.cacheFile}.${process.pid}.tmp`;
    writeFileSync(temporary, `{"version":${JSON.stringify(this.version)},"entries":{${entries.join(',')}}}`);
    renameSync(temporary, this.cacheFile);
    this.dirty = false;
  }
}

/**
 * SAP's files and the project's own in two caches, so a change in the project rewrites only the
 * small one. `isSap` must give the same answer for a path as long as the cache is used; an entry
 * found in the other half (after a change of that rule) is dropped by `retainOnly`.
 */
export class SplitCache<T> implements Cache<T> {
  constructor(
    readonly sap: FileCache<T>,
    readonly own: FileCache<T>,
    private readonly isSap: (file: string) => boolean,
  ) {}

  private half(file: string): FileCache<T> {
    return this.isSap(file) ? this.sap : this.own;
  }

  get hits(): number {
    return this.sap.hits + this.own.hits;
  }

  get misses(): number {
    return this.sap.misses + this.own.misses;
  }

  get unsaved(): boolean {
    return this.sap.unsaved || this.own.unsaved;
  }

  get(file: string, compute: (text: string) => T): T {
    return this.half(file).get(file, compute);
  }

  getWith(file: string, compute: () => T): T {
    return this.half(file).getWith(file, compute);
  }

  peek(file: string): T | undefined {
    return this.half(file).peek(file);
  }

  forget(file: string): void {
    this.half(file).forget(file);
  }

  retainOnly(files: { has(file: string): boolean }): void {
    this.sap.retainOnly({ has: (file) => files.has(file) && this.isSap(file) });
    this.own.retainOnly({ has: (file) => files.has(file) && !this.isSap(file) });
  }

  save(): void {
    this.sap.save();
    this.own.save();
  }
}

/** What a parsed XML file is: its path and extension at the top, and locations in the file throughout. */
interface ParsedFile {
  file: string;
  extension: string;
}

const isLocationKey = (key: string) => key === 'location' || key.endsWith('Location');

/**
 * Writes a parsed items.xml, beans.xml or Spring XML file without what repeats: the file's path in
 * every location and declaration, its extension, and the field names of each range. A location in
 * the file is `[startLine, startCharacter, endLine, endCharacter]`, the path and the extension
 * elsewhere `0`. Reading puts them back, in the same places and order: the value is equal to the
 * one written, and holds one copy of the path instead of one per location.
 */
export function parsedFileCodec<T extends ParsedFile>(): CacheCodec<T> {
  return {
    write(value) {
      const { file, extension } = value;
      return JSON.stringify(value, function (this: unknown, key: string, v: unknown) {
        // The top level keeps them: they're what the rest is read back from.
        if (this === value || key === '') return v;
        if (key === 'file') return v === file ? 0 : v;
        if (key === 'extension') return v === extension ? 0 : v;
        if (isLocationKey(key) && isLocationIn(v, file)) {
          const { start, end } = v.range;
          return [start.line, start.character, end.line, end.character];
        }
        return v;
      });
    },
    read(stored) {
      const value = stored as T;
      restore(value, value.file, value.extension, true);
      return value;
    },
  };
}

function isLocationIn(v: unknown, file: string): v is Location {
  if (!v || typeof v !== 'object') return false;
  const location = v as Location;
  return location.file === file && Object.keys(location).length === 2 && typeof location.range?.start?.line === 'number' && typeof location.range.end?.line === 'number';
}

function restore(value: unknown, file: string, extension: string, top = false): void {
  if (Array.isArray(value)) {
    for (const item of value) if (item && typeof item === 'object') restore(item, file, extension);
    return;
  }
  const object = value as Record<string, unknown>;
  for (const key in object) {
    const v = object[key];
    if (v === 0 && !top) {
      if (key === 'file') object[key] = file;
      else if (key === 'extension') object[key] = extension;
    } else if (v && typeof v === 'object') {
      if (Array.isArray(v) && isLocationKey(key) && v.length === 4 && typeof v[0] === 'number') {
        object[key] = { file, range: { start: { line: v[0], character: v[1] }, end: { line: v[2], character: v[3] } } };
      } else restore(v, file, extension);
    }
  }
}
