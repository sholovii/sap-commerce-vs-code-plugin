// The projects the MCP server answers for: found and loaded as the command line loads them, in
// the background from the start, each stage of the reading awaited by the tools that need it;
// kept up to date by a file watcher whose changes are taken in before each tool call.
import { existsSync, watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import { isInside, type HybrisLayout } from '@vscode-hybris/core';
import { CheckSettings } from '../checkSettings';
import { findProjectLayouts, optionalConfigDirOf } from '../cli/projectRun';
import { relativePath } from '../cli/reports';
import { readSettings, settingAt } from '../cli/settingsFile';
import { Workspace, type DiskChange, type ProjectState } from '../workspace';

/**
 * What a tool needs read before it answers, in the order the reading reaches them: the indexes
 * of the files (types, DTOs, Spring from the project's XML); the jars (the Spring index with the
 * XML inside jars, compiled components, the classes); where properties are read; the type
 * localization files; the ImpEx usages of types and attributes.
 */
export type Stage = 'loaded' | 'jars' | 'properties' | 'localizations' | 'impex';
const STAGES: readonly Stage[] = ['loaded', 'jars', 'properties', 'localizations', 'impex'];

/** Files whose changes the indexes take in, as the editor's file watchers pick them. */
const WATCHED_FILE = /\.(xml|properties|impex|java|groovy|fxs|flexsearch|pgq)$/i;
/** Folders below an installation the platform writes into at runtime, and build output. */
const RUNTIME_DIRS = new Set(['data', 'log', 'temp', 'roles']);
const SKIPPED_DIRS = new Set(['node_modules', '.git', 'classes', 'testclasses', 'eclipsebin']);

export interface HostOptions {
  /** The project folder, absolute. */
  folder: string;
  version: string;
  cacheDir?: string;
  /** A .code-workspace file whose settings are read too. */
  workspaceFile?: string;
  /** Watch the files for changes (off in some tests). */
  watch: boolean;
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  done: boolean;
}

function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // A stage nobody waits for may fail; that isn't an unhandled rejection.
  promise.catch(() => {});
  const d: Deferred = { promise, resolve: () => ((d.done = true), resolve()), reject: (e) => ((d.done = true), reject(e)), done: false };
  return d;
}

/** One reading of a project, from load to the last stage. A reload starts another. */
interface Reading {
  stages: Map<Stage, Deferred>;
  started: number;
}

export class ProjectHost {
  readonly folder: string;
  layouts: HybrisLayout[] = [];
  workspace: Workspace | undefined;
  readonly checks = new CheckSettings();
  /** What went wrong reading the settings, said in every answer. */
  settingsProblem: string | undefined;
  optionalConfigDir: string | undefined;
  /** Why changes aren't taken in by themselves, when they aren't; said in every answer. */
  watchProblem: string | undefined;
  /** Changes since the last call; true when one can't be told (the watcher gave no name). */
  private pending = new Map<string, true>();
  private unknownChange = false;
  private readonly readings = new Map<ProjectState, Reading>();
  private readonly watchers: FSWatcher[] = [];
  /** Raised by every change taken in, so answers worked out before can be told stale. */
  generation = 0;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: HostOptions) {
    this.folder = options.folder;
  }

  log(line: string): void {
    this.options.log(line);
  }

  /** A path relative to the project folder, with `/`; '.' for the folder itself. */
  relative(file: string): string {
    return relativePath(this.folder, file) || '.';
  }

  /** Finds the installations and starts reading them; returns at once. */
  start(): void {
    this.readSettings();
    this.layouts = findProjectLayouts(this.folder);
    if (!this.layouts.length) return;
    this.workspace = new Workspace(this.layouts, this.options.cacheDir, this.options.version, () => undefined);
    for (const project of this.workspace.projects) this.startReading(project);
    if (this.options.watch) this.watch();
  }

  private readSettings(): void {
    this.settingsProblem = undefined;
    let settings: Record<string, unknown> = {};
    try {
      settings = readSettings(this.folder, this.options.workspaceFile).settings;
    } catch (error) {
      this.settingsProblem = `The settings couldn't be read, so the checks use their defaults: ${error instanceof Error ? error.message : String(error)}`;
      this.options.log(this.settingsProblem);
    }
    this.checks.update({ hybris: { checks: settingAt(settings, 'hybris.checks') ?? {} } });
    this.optionalConfigDir = optionalConfigDirOf(settingAt(settings, 'hybris.tests.environment'), this.folder, this.options.env);
  }

  /** Reads a project from the start, after what's being read now. */
  private startReading(project: ProjectState): void {
    const previous = this.readings.get(project);
    if (previous) supersede(previous);
    const reading: Reading = { stages: new Map(STAGES.map((s) => [s, deferred()])), started: performance.now() };
    this.readings.set(project, reading);
    const current = () => this.readings.get(project) === reading && !this.closed;
    const step = async (stage: Stage, work: () => Promise<unknown> | void) => {
      if (!current()) throw new Superseded();
      await work();
      if (!current()) throw new Superseded();
      reading.stages.get(stage)!.resolve();
    };
    this.queue = this.queue.then(async () => {
      const name = relativePath(this.folder, project.layout.hybrisDir) || '.';
      try {
        await step('loaded', () => {
          project.setOptionalConfigDir(this.optionalConfigDir);
          const stats = project.load();
          this.options.log(`${name}: ${project.model.extensions.length} extensions, ${project.types.size} types, ${project.spring.files.size} Spring files, loaded in ${stats.discoveryMs + stats.typesMs + stats.beansMs + stats.springMs} ms`);
        });
        await step('jars', async () => {
          await project.readCompiledInBackground();
          if (!(await project.readJarsInBackground())) throw new Superseded();
          await project.widgets.warmInBackground();
        });
        await step('properties', () => project.propertyUses.warmInBackground());
        await step('localizations', () => project.localizations.warmInBackground());
        await step('impex', () => project.impex.warmInBackground(project.types));
        if (this.options.cacheDir) project.saveCaches();
        this.options.log(`${name}: read in ${Math.round(performance.now() - reading.started)} ms`);
      } catch (error) {
        if (error instanceof Superseded) return;
        this.options.log(`${name} couldn't be loaded: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        for (const d of reading.stages.values()) if (!d.done) d.reject(error);
      }
    });
  }

  /** Waits until the project has read what a stage needs; throws when loading it failed. Resolves to the ms waited. */
  async ready(project: ProjectState, stage: Stage): Promise<number> {
    const started = performance.now();
    for (;;) {
      const reading = this.readings.get(project);
      if (!reading) throw new ProjectGone();
      try {
        await reading.stages.get(stage)!.promise;
      } catch (error) {
        // Read again meanwhile: wait for the new reading.
        if (error instanceof Superseded) continue;
        throw error;
      }
      if (this.readings.get(project) === reading) return performance.now() - started;
    }
  }

  /** Whether a stage is read already, without waiting. */
  isReady(project: ProjectState, stage: Stage): boolean {
    return Boolean(this.readings.get(project)?.stages.get(stage)?.done);
  }

  /**
   * The project a tool's `project` argument names: the hybris folder relative to the project
   * folder (or absolute); without one the first. Undefined with the reason when there's none.
   */
  projectFor(argument: string | undefined): { project: ProjectState } | { problem: string } {
    const projects = this.workspace?.projects ?? [];
    if (!projects.length) return { problem: `No SAP Commerce installation in the project folder (looked for hybris/bin/platform/project.properties or hybris/config/localextensions.xml in the folder, hybris/, core-customize/hybris/ and a few levels down).` };
    if (argument === undefined) return { project: projects[0]! };
    const wanted = path.resolve(this.folder, argument);
    const found = projects.find((p) => p.layout.hybrisDir === wanted || relativePath(this.folder, p.layout.hybrisDir) === argument.replaceAll('\\', '/').replace(/\/$/, ''));
    return found ? { project: found } : { problem: `No installation at ${argument}. The project folder has ${projects.map((p) => relativePath(this.folder, p.layout.hybrisDir) || '.').join(', ')}.` };
  }

  /** The notes every answer carries: what may make it incomplete or stale. */
  notes(project: ProjectState): string[] {
    const notes: string[] = [];
    if ((this.workspace?.projects.length ?? 0) > 1 && project === this.workspace!.projects[0]) {
      notes.push(`The project folder has ${this.workspace!.projects.length} installations; this answer is for the first. Others: ${this.workspace!.projects.slice(1).map((p) => relativePath(this.folder, p.layout.hybrisDir)).join(', ')} (the "project" argument).`);
    }
    if (!project.layout.platformDir) notes.push("SAP's platform (bin/platform) isn't in the project folder: what SAP's extensions declare is unknown here.");
    if (this.watchProblem) notes.push(this.watchProblem);
    if (this.settingsProblem) notes.push(this.settingsProblem);
    return notes;
  }

  // --- Freshness ---------------------------------------------------------------------

  /** Watches each installation (and an optional config folder outside it) for changed files. */
  private watch(): void {
    const roots = new Set<string>();
    for (const layout of this.layouts) {
      if (process.platform === 'linux') {
        // Linux's recursive watch puts a watch on every folder: SAP's are left out (they change with an upgrade, and reload reads them).
        roots.add(layout.configDir);
        for (const dir of ownExtensionRoots(layout)) roots.add(dir);
      } else roots.add(layout.hybrisDir);
    }
    if (this.optionalConfigDir && ![...roots].some((r) => isInside(r, this.optionalConfigDir!))) roots.add(this.optionalConfigDir);
    for (const root of roots) {
      if (!existsSync(root)) continue;
      try {
        const watcher = watch(root, { recursive: true, persistent: false }, (_event, name) => this.changed(root, name));
        watcher.on('error', (error) => this.watchFailed(error));
        this.watchers.push(watcher);
      } catch (error) {
        this.watchFailed(error);
        return;
      }
    }
  }

  private watchFailed(error: unknown): void {
    this.watchProblem = `Changed files aren't noticed (the file watcher failed: ${error instanceof Error ? error.message : String(error)}): call reload after changing files.`;
    this.options.log(this.watchProblem);
    for (const w of this.watchers.splice(0)) w.close();
  }

  private changed(root: string, name: string | Buffer | null): void {
    if (name === null) {
      this.unknownChange = true;
      return;
    }
    const file = path.join(root, name.toString());
    if (!WATCHED_FILE.test(file)) return;
    const layout = this.layouts.find((l) => isInside(l.hybrisDir, file));
    const relative = layout ? path.relative(layout.hybrisDir, file).split(path.sep) : [];
    if (relative.length > 1 && RUNTIME_DIRS.has(relative[0]!)) return;
    if (file.split(path.sep).some((part) => SKIPPED_DIRS.has(part))) return;
    this.pending.set(file, true);
  }

  /** Whether changes are waiting to be taken in. */
  get hasChanges(): boolean {
    return this.pending.size > 0 || this.unknownChange;
  }

  /**
   * Takes in the files changed since the last call, each project's in one go, as the language
   * server takes in what VS Code's watcher reports. Returns how many files were taken in.
   */
  takeChanges(): number {
    if (!this.workspace || !this.hasChanges) return 0;
    if (this.unknownChange) {
      this.unknownChange = false;
      this.pending.clear();
      this.reloadAll();
      return 1;
    }
    const files = [...this.pending.keys()];
    const byProject = new Map<ProjectState, DiskChange[]>();
    let taken = 0;
    for (const file of files) {
      const project = this.workspace.projectFor(file) ?? (this.optionalConfigDir && isInside(this.optionalConfigDir, file) ? this.workspace.projects : []).at(0);
      if (!project) {
        this.pending.delete(file);
        continue;
      }
      // Until a project's files are loaded its changes wait: the load may have read them before or after.
      if (!this.isReady(project, 'loaded')) continue;
      this.pending.delete(file);
      taken++;
      // The watcher doesn't tell a new file from a changed one (macOS says "rename" for both): what the indexes know decides.
      const change: DiskChange['change'] = !existsSync(file) ? 'deleted' : knownTo(project, file) ? 'changed' : 'created';
      byProject.set(project, [...(byProject.get(project) ?? []), { file, change }]);
    }
    // As the language server does, also while the jars and the rest are still read in the background.
    for (const [project, changes] of byProject) if (project.takeChanges(changes).reload) this.startReading(project);
    if (!taken) return 0;
    this.generation++;
    return taken;
  }

  /** Reads the settings and every project again; installations that came or went too. */
  reloadAll(): void {
    for (const w of this.watchers.splice(0)) w.close();
    this.watchProblem = undefined;
    this.pending.clear();
    this.unknownChange = false;
    // What is being read now stops at its next step; who waits for it asks again.
    for (const reading of this.readings.values()) supersede(reading);
    this.readings.clear();
    this.generation++;
    this.start();
  }

  close(): void {
    this.closed = true;
    for (const w of this.watchers.splice(0)) w.close();
  }
}

/** A reading another one replaced. */
class Superseded extends Error {}

/** The project was dropped by a reload (its installation may still be there, as a new project). */
export class ProjectGone extends Error {}

function supersede(reading: Reading): void {
  for (const d of reading.stages.values()) if (!d.done) d.reject(new Superseded());
}

/** Whether the indexes have read this file before, so a change to it is a change, not a new file. */
function knownTo(project: ProjectState, file: string): boolean {
  if (file.endsWith('.java')) return project.isScannedJavaFile(file);
  if (file.endsWith('.impex')) return project.impex.impexFiles().includes(file);
  return project.isItemsFile(file) || project.isBeansFile(file) || project.isSpringFile(file) || (file.endsWith('.properties') && project.isPropertiesFile(file)) || path.basename(file) === 'extensioninfo.xml' || path.basename(file) === 'localextensions.xml';
}

/** The folders holding the own extensions (bin/custom and other folders outside SAP's), for watching on Linux. */
function ownExtensionRoots(layout: HybrisLayout): string[] {
  return existsSync(layout.customDir) ? [layout.customDir] : [];
}
