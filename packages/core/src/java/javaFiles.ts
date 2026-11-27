// Finds Java source files of a project by class name, without the Java extension:
// fully qualified name → file in an extension's source folders or the generated sources.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '../paths';
import type { ProjectModel } from '../project/discovery';

/** Source folders of an extension, in the order they're searched. */
// Also an addon's web code and SAP's commonweb code, which ant compiles into the storefronts.
const SOURCE_DIRS = [
  'src',
  'testsrc',
  'gensrc',
  path.join('web', 'src'),
  path.join('web', 'testsrc'),
  path.join('web', 'gensrc'),
  path.join('acceleratoraddon', 'web', 'src'),
  path.join('acceleratoraddon', 'web', 'testsrc'),
  path.join('commonweb', 'src'),
  // A Backoffice extension's code, which the Backoffice loads.
  path.join('backoffice', 'src'),
  path.join('backoffice', 'testsrc'),
];

export interface SourceRoot {
  dir: string;
  /** Owning extension; undefined for bootstrap/gensrc. */
  extension?: string;
  /** The folder in the extension, such as `src` or `web/src` (with the platform's separator). */
  folder?: string;
}

export class JavaFiles {
  readonly roots: SourceRoot[];
  readonly generatedDir: string | undefined;
  private generatedByName: Map<string, string[]> | undefined;

  constructor(project: ProjectModel) {
    const roots: SourceRoot[] = [];
    for (const extension of project.extensions) {
      for (const dir of SOURCE_DIRS) {
        const full = path.join(extension.dir, dir);
        if (existsSync(full)) roots.push({ dir: full, extension: extension.name, folder: dir });
      }
    }
    const platform = project.layout.platformDir;
    this.generatedDir = platform ? path.join(platform, 'bootstrap', 'gensrc') : undefined;
    if (this.generatedDir && existsSync(this.generatedDir)) roots.push({ dir: this.generatedDir });
    this.roots = roots;
  }

  /** The source file of a class; nested classes (`a.B$C`) map to their outer class. */
  find(qualifiedName: string): string | undefined {
    const outer = qualifiedName.replace(/\$.*$/, '');
    const relative = `${outer.split('.').join(path.sep)}.java`;
    for (const root of this.roots) {
      const file = path.join(root.dir, relative);
      if (existsSync(file)) return file;
    }
    return undefined;
  }

  /** Generated files (bootstrap/gensrc) with this simple class name. */
  findGenerated(simpleName: string): string[] {
    if (!this.generatedByName) this.generatedByName = indexByName(this.generatedDir);
    return this.generatedByName.get(simpleName) ?? [];
  }

  /** Forget the generated-file index, after a build changed bootstrap/gensrc. */
  invalidateGenerated(): void {
    this.generatedByName = undefined;
  }

  isGenerated(file: string): boolean {
    return Boolean(this.generatedDir && isInside(this.generatedDir, file));
  }

  /** The fully qualified name a file has by its location in a source folder. */
  qualifiedNameOf(file: string): string | undefined {
    const root = this.roots.find((r) => isInside(r.dir, file));
    if (!root || !file.endsWith('.java')) return undefined;
    return path.relative(root.dir, file).slice(0, -'.java'.length).split(path.sep).join('.');
  }

  /** The extension whose source folders contain the file. */
  extensionOf(file: string): string | undefined {
    return this.roots.find((r) => isInside(r.dir, file))?.extension;
  }
}

function indexByName(dir: string | undefined): Map<string, string[]> {
  const index = new Map<string, string[]>();
  if (!dir || !existsSync(dir)) return index;
  const pending = [dir];
  for (let current = pending.pop(); current; current = pending.pop()) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name.endsWith('.java')) {
        const name = entry.name.slice(0, -'.java'.length);
        index.set(name, [...(index.get(name) ?? []), full]);
      }
    }
  }
  return index;
}
