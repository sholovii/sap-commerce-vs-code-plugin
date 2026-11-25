// Where the ImpEx files of custom extensions use each type and attribute. Built on the first
// request, then kept per file (by modification time and size) until the type system changes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { impexUsages, parseImpex, type Location, type ProjectModel, type TypeIndex } from '@vscode-hybris/core';

interface Entry {
  mtimeMs: number;
  size: number;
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

  usages(types: TypeIndex, kind: 'type' | 'attribute', key: string): Location[] {
    this.refresh(types);
    const id = `${kind}:${key.toLowerCase()}`;
    return [...this.entries.values()].flatMap((e) => e.usages.get(id) ?? []);
  }

  private refresh(types: TypeIndex): void {
    const started = performance.now();
    if (types !== this.indexedTypes) {
      this.entries.clear();
      this.indexedTypes = types;
    }
    const files = new Set(this.impexFiles());
    for (const file of this.entries.keys()) if (!files.has(file)) this.entries.delete(file);
    for (const file of files) {
      const open = this.openText(file);
      let stat;
      try {
        stat = statSync(file);
      } catch {
        this.entries.delete(file);
        continue;
      }
      const known = this.entries.get(file);
      if (open === undefined && known && known.mtimeMs === stat.mtimeMs && known.size === stat.size) continue;
      const text = open ?? readText(file);
      // Open files are read again on every refresh: their text may differ from the disk.
      this.entries.set(file, { mtimeMs: open === undefined ? stat.mtimeMs : -1, size: stat.size, usages: usagesOf(text, file, types) });
    }
    this.lastRefreshMs = Math.round(performance.now() - started);
  }
}

function usagesOf(text: string, file: string, types: TypeIndex): Map<string, Location[]> {
  const doc = parseImpex(text);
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
