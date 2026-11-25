// Where the ImpEx files of custom extensions use each type and attribute. Built on the first
// request, then kept per file (by modification time and size) until the type system changes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { impexUsages, parseImpex, type Location, type ProjectModel, type TypeIndex } from '@vscode-hybris/core';

interface Entry {
  mtimeMs: number;
  size: number;
  /** For a file open in the editor: the text it was read from. */
  openText?: string;
  /** `kind:key` → locations. */
  usages: Map<string, Location[]>;
}

const SKIPPED_DIRS = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin', 'gensrc']);

export class ImpexIndex {
  private files?: string[];
  private readonly entries = new Map<string, Entry>();
  private indexedTypes?: TypeIndex;
  /** Duration of the last full refresh, for the log. */
  lastRefreshMs = 0;

  constructor(
    private readonly model: ProjectModel,
    private readonly openText: (file: string) => string | undefined,
  ) {}

  /** The .impex files under resources/ of the custom extensions. */
  impexFiles(): string[] {
    this.files ??= this.model.extensions
      .filter((e) => e.area === 'custom' || e.area === 'other')
      .flatMap((e) => findImpexFiles(path.join(e.dir, 'resources')));
    return this.files;
  }

  /** Call when .impex files are created or deleted. */
  forgetFileList(): void {
    this.files = undefined;
  }

  /** Reads every file now, so the first find references doesn't wait for it. */
  warm(types: TypeIndex): void {
    this.refresh(types);
  }

  /**
   * Reads every file, giving way to other work every few dozen milliseconds, so the server
   * keeps answering while a large project is read. Stops if the type system changes.
   */
  async warmInBackground(types: TypeIndex, sliceMs = 40): Promise<void> {
    const started = performance.now();
    this.reset(types);
    let slice = performance.now();
    for (const file of this.impexFiles()) {
      if (this.indexedTypes !== types) return;
      this.update(file, types);
      if (performance.now() - slice >= sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        slice = performance.now();
      }
    }
    this.lastRefreshMs = Math.round(performance.now() - started);
  }

  usages(types: TypeIndex, kind: 'type' | 'attribute', key: string): Location[] {
    this.refresh(types);
    const id = `${kind}:${key.toLowerCase()}`;
    return [...this.entries.values()].flatMap((e) => e.usages.get(id) ?? []);
  }

  private reset(types: TypeIndex): void {
    if (types === this.indexedTypes) return;
    this.entries.clear();
    this.indexedTypes = types;
  }

  private refresh(types: TypeIndex): void {
    const started = performance.now();
    this.reset(types);
    const files = new Set(this.impexFiles());
    for (const file of this.entries.keys()) if (!files.has(file)) this.entries.delete(file);
    for (const file of files) this.update(file, types);
    this.lastRefreshMs = Math.round(performance.now() - started);
  }

  /** Reads a file again if it changed: on disk, or in the editor. */
  private update(file: string, types: TypeIndex): void {
    const open = this.openText(file);
    const known = this.entries.get(file);
    if (open !== undefined) {
      // The editor's text, read again only when it changed.
      if (known?.openText !== open) this.entries.set(file, { mtimeMs: -1, size: open.length, openText: open, usages: usagesOf(open, file, types) });
      return;
    }
    let stat;
    try {
      stat = statSync(file);
    } catch {
      this.entries.delete(file);
      return;
    }
    if (known && known.openText === undefined && known.mtimeMs === stat.mtimeMs && known.size === stat.size) return;
    this.entries.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, usages: usagesOf(readText(file), file, types) });
  }
}

const HEADER_OR_MACRO = /^\s*(?:(?:INSERT_UPDATE|INSERT|UPDATE|REMOVE)\s|\$)/i;

/**
 * The text with only headers and macro definitions (and their continuation lines) left;
 * other lines are emptied, keeping line numbers. Usages are all in headers, and data files
 * are mostly rows.
 */
export function headersOnly(text: string): string {
  let continued = false;
  return text
    .split('\n')
    .map((line) => {
      const keep = continued || HEADER_OR_MACRO.test(line);
      continued = keep && /\\\r?$/.test(line);
      return keep ? line : '';
    })
    .join('\n');
}

function usagesOf(text: string, file: string, types: TypeIndex): Map<string, Location[]> {
  const doc = parseImpex(headersOnly(text));
  const result = new Map<string, Location[]>();
  for (const usage of impexUsages(doc, types)) {
    const id = `${usage.kind}:${usage.key}`;
    const list = result.get(id) ?? [];
    list.push({ file, range: doc.lines.range(usage.span) });
    result.set(id, list);
  }
  return result;
}

function readText(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function findImpexFiles(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith('.')) findImpexFiles(full, found);
    } else if (entry.name.endsWith('.impex')) {
      found.push(full);
    }
  }
  return found;
}
