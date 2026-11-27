// The review of a project's type system changes against the base branch: the items.xml files the
// branch changes, as they were at the merge base (read with git, in the background), compared
// with the project's type system now (the editor's text where a file is open). The problems go to
// the Problems view as the typeSystemChanges checks; the summary is a Markdown page.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { compareTypeSystems, isInside, LineIndex, parseItemsXml, readText, type ItemsFile, type Location, type TypeSystemDifference } from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { changedFiles, fileAtCommit, resolveBase, type ChangedFile, type GitBase } from './changedFiles';
import type { ReviewStatus } from './protocol';
import type { OpenDocumentText, ProjectState } from './workspace';

const ITEMS_FILE = /[\\/]resources[\\/]([^\\/]+)-items\.xml$/;

export interface ReviewRefresh {
  /** Whether the workspace is trusted, so git may run. */
  allowed: boolean;
  /** hybris.review.baseBranch. */
  baseBranch?: string;
  /** The items.xml files open in the editor: compared even when git sees no change in them. */
  openFiles: readonly string[];
}

export class TypeSystemReview {
  private status: ReviewStatus = { state: 'off', reason: 'the workspace is not trusted, so git is not run' };
  private base: GitBase | undefined;
  private changed: ChangedFile[] = [];
  /** By the file's path in the project: what it was at the merge base (null: not there). */
  private baseFiles = new Map<string, ItemsFile | null>();
  /** Texts read with git, by merge base and path: they never change. */
  private readonly texts = new Map<string, string | undefined>();
  private version = 0;
  private computed: { types: unknown; version: number; differences: TypeSystemDifference[] } | undefined;

  constructor(
    private readonly project: ProjectState,
    private readonly openText: OpenDocumentText,
  ) {}

  get state(): ReviewStatus {
    return this.status;
  }

  /** Reads the base and the changed files with git again. Returns whether anything the review shows changed. */
  async refresh({ allowed, baseBranch, openFiles }: ReviewRefresh): Promise<boolean> {
    const before = this.fingerprint();
    if (!allowed) {
      this.clear({ state: 'off', reason: 'the workspace is not trusted, so git is not run' });
      return this.fingerprint() !== before;
    }
    if (this.status.state === 'off') this.status = { state: 'reading' };
    const result = await resolveBase(this.project.layout.hybrisDir, baseBranch);
    if (!result.ok) {
      this.clear({ state: 'off', reason: result.reason });
      return this.fingerprint() !== before;
    }
    const base = result.base;
    const changed = await changedFiles(base);
    const toProject = this.pathMapper(base.root);
    const headFiles = new Map(this.project.types.files.map((f) => [f.file, f]));
    const baseFiles = new Map<string, ItemsFile | null>();
    const wanted = new Map<string, string>();
    for (const { file } of changed) {
      const projectFile = toProject(file);
      if (projectFile && ITEMS_FILE.test(projectFile) && this.project.contains(projectFile)) wanted.set(projectFile, file);
    }
    const changedItems = new Set(wanted.keys());
    for (const open of openFiles) if (headFiles.has(open) && !wanted.has(open)) wanted.set(open, this.realPath(open));
    for (const [projectFile, gitFile] of wanted) {
      const extension = headFiles.get(projectFile)?.extension ?? ITEMS_FILE.exec(projectFile)?.[1];
      if (!extension) continue;
      // A deleted file of no loaded extension, or a file of an extension that isn't loaded: not this project's.
      if (!headFiles.has(projectFile) && !this.project.model.available.some((e) => isInside(e.dir, projectFile))) continue;
      let text = await this.textAtBase(base, gitFile);
      // Moved in this branch (a CCv2 restructuring, say): the file of the same name it was moved from.
      const movedFrom = text === undefined ? changed.find((c) => c.change === 'deleted' && path.basename(c.file) === path.basename(gitFile)) : undefined;
      if (movedFrom) text = await this.textAtBase(base, movedFrom.file);
      baseFiles.set(projectFile, text === undefined ? null : parseItemsXml(text, projectFile, extension));
    }
    this.base = base;
    this.changed = changed;
    this.baseFiles = baseFiles;
    this.version++;
    this.status = {
      state: 'ready',
      root: base.root,
      ref: base.ref,
      mergeBase: base.mergeBase,
      head: base.head,
      changedFiles: changed.length,
      changedItemsFiles: [...baseFiles.keys()].filter((f) => changedItems.has(f)).length,
    };
    return this.fingerprint() !== before;
  }

  private async textAtBase(base: GitBase, gitFile: string): Promise<string | undefined> {
    const key = `${base.mergeBase}:${gitFile}`;
    if (!this.texts.has(key)) this.texts.set(key, await fileAtCommit(base, base.mergeBase, gitFile));
    return this.texts.get(key);
  }

  /** The differences now, against the base as last read; none before it's read. */
  differences(): TypeSystemDifference[] {
    if (this.status.state !== 'ready') return [];
    const types = this.project.types;
    if (this.computed && this.computed.types === types && this.computed.version === this.version) return this.computed.differences;
    const head = types.files;
    const inHead = new Set(head.map((f) => f.file));
    const base: ItemsFile[] = head.flatMap((f) => {
      if (!this.baseFiles.has(f.file)) return [f];
      const before = this.baseFiles.get(f.file);
      return before ? [before] : [];
    });
    for (const [file, before] of this.baseFiles) if (before && !inHead.has(file)) base.push(before);
    // Problems in the project's own extensions only (an upgrade changes SAP's files too); the summary lists them all.
    const own = new Set(this.project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
    const differences = compareTypeSystems(base, head, { anchor: (file) => this.rootElement(file), isOwn: (extension) => own.has(extension) });
    this.computed = { types, version: this.version, differences };
    return differences;
  }

  /** The problems by file, for the Problems view. */
  diagnosticsByFile(): Map<string, Diagnostic[]> {
    const result = new Map<string, Diagnostic[]>();
    for (const difference of this.differences()) {
      for (const p of difference.problems) {
        const diagnostic: Diagnostic = {
          severity: p.severity === 'warning' ? DiagnosticSeverity.Warning : DiagnosticSeverity.Information,
          range: p.location.range,
          message: p.message,
          source: 'SAP Commerce',
          code: p.code,
        };
        result.set(p.location.file, [...(result.get(p.location.file) ?? []), diagnostic]);
      }
    }
    return result;
  }

  /** The changed files as last read (all of them, not only items.xml), for whatever needs them. */
  changedFiles(): readonly ChangedFile[] {
    return this.changed;
  }

  get gitBase(): GitBase | undefined {
    return this.base;
  }

  private clear(status: ReviewStatus): void {
    this.status = status;
    this.base = undefined;
    this.changed = [];
    this.baseFiles = new Map();
    this.version++;
  }

  /** What the review shows depends on: to tell whether a refresh changed it. */
  private fingerprint(): string {
    const files = [...this.baseFiles].map(([file, parsed]) => `${file}=${parsed ? 'y' : 'n'}`).join(',');
    return JSON.stringify(this.status) + files;
  }

  /** git gives real paths (macOS: /private/var for /var); the project has its own. */
  private pathMapper(root: string): (file: string) => string | undefined {
    const hybrisDir = this.project.layout.hybrisDir;
    const realHybris = this.realPath(hybrisDir);
    return (file) => {
      if (isInside(realHybris, file)) return path.join(hybrisDir, path.relative(realHybris, file));
      return isInside(root, file) ? file : undefined;
    };
  }

  private realPath(file: string): string {
    try {
      return realpathSync.native(file);
    } catch {
      const parent = path.dirname(file);
      return parent === file ? file : path.join(this.realPath(parent), path.basename(file));
    }
  }

  private rootElement(file: string): Location | undefined {
    let text: string;
    try {
      text = this.openText(file) ?? readText(file);
    } catch {
      return undefined;
    }
    const offset = Math.max(0, text.indexOf('<items'));
    const lines = new LineIndex(text);
    const start = offset + (text.startsWith('<items', offset) ? 1 : 0);
    return { file, range: { start: lines.positionAt(start), end: lines.positionAt(start + (text.startsWith('<items', offset) ? 5 : 0)) } };
  }
}

const ELEMENTS: [TypeSystemDifference['element'], string][] = [
  ['type', 'Types'],
  ['relation', 'Relations'],
  ['attribute', 'Attributes'],
  ['enum-value', 'Enum values'],
  ['index', 'Indexes'],
];

/** The summary of every project's review, as Markdown a reviewer reads top to bottom: each change a link. */
export function reviewMarkdown(projects: readonly { hybrisDir: string; review: TypeSystemReview; loadOrder: readonly string[] }[]): string {
  const out: string[] = ['# Type system changes against the base branch', ''];
  for (const { hybrisDir, review, loadOrder } of projects) {
    const status = review.state;
    if (projects.length > 1) out.push(`## ${hybrisDir}`, '');
    if (status.state !== 'ready') {
      out.push(status.state === 'reading' ? 'The base branch is being read.' : `Not available: ${status.reason}.`, '');
      continue;
    }
    const differences = review.differences();
    const heavy = differences.flatMap((d) => d.problems.filter((p) => p.severity === 'warning'));
    const notes = differences.flatMap((d) => d.problems.filter((p) => p.severity !== 'warning'));
    out.push(
      `Compared with \`${status.ref}\` where this branch left it (${status.mergeBase.slice(0, 10)}); HEAD is ${status.head.slice(0, 10)}, and uncommitted changes count. ` +
        `${status.changedItemsFiles} items.xml ${status.changedItemsFiles === 1 ? 'file differs' : 'files differ'}.`,
      '',
    );
    if (differences.length === 0) {
      out.push('No type, attribute, relation, enum value or index differs.', '');
      continue;
    }
    out.push(
      heavy.length === 0
        ? `**An update is enough**: \`ant updatesystem\` applies every change${notes.length ? `. ${count(notes.length, 'note')} below say${notes.length === 1 ? 's' : ''} what it leaves in the database` : ''}.`
        : `**An update is not enough** for ${count(heavy.length, 'change')}, marked below${notes.length ? `; ${count(notes.length, 'more note')} say${notes.length === 1 ? 's' : ''} what it leaves in the database` : ''}.`,
      '',
    );
    const order = new Map(loadOrder.map((e, i) => [e, i]));
    const extensions = [...new Set(differences.map((d) => d.extension))].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b));
    for (const extension of extensions) {
      out.push(`${projects.length > 1 ? '###' : '##'} ${extension}`, '');
      for (const [element, title] of ELEMENTS) {
        const list = differences.filter((d) => d.extension === extension && d.element === element);
        if (!list.length) continue;
        out.push(`**${title}**`, '');
        for (const d of list) {
          const name = d.location ? `[${escape(d.name)}](${link(d.location)})` : escape(d.name);
          out.push(`- ${capital(d.change)} ${name}${d.details.length ? `: ${escape(d.details.join('; '))}` : ''}`);
          for (const p of d.problems) out.push(`  - ${p.severity === 'warning' ? '**Needs more than an update.**' : 'Note:'} ${p.message}`);
        }
        out.push('');
      }
    }
  }
  return out.join('\n');
}

function link(location: Location): string {
  return `${URI.file(location.file).toString()}#L${location.range.start.line + 1}`;
}

function escape(text: string): string {
  return text.replace(/([\\[\]*_<>])/g, '\\$1');
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
