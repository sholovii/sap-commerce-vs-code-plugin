// A project loaded as the language server loads it, without a connection: found from a folder,
// every index built and the background reading done (the jars' classes, where properties are
// read, the localization files, the widget definitions), then its problems collected by the kind
// of check that found them. The command line uses it; so can anything else that runs without VS
// Code.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { detectLayouts, findLayoutsInFolder, readText, type CheckKind, type HybrisLayout } from '@vscode-hybris/core';
import type { Diagnostic } from 'vscode-languageserver';
import type { CheckSettings } from '../checkSettings';
import { projectCheckFiles, savedFileProblems } from '../projectChecks';
import { checksMissingNames, projectProblemsByKind } from '../projectProblems';
import type { TypeSystemReview } from '../typeSystemReview';
import { Workspace, type LoadStats, type ProjectState } from '../workspace';
import { javaCheckInput, javaQueryProblems, type JavaFileProblems } from './javaChecks';

/** How deep below the folder installations are looked for when none is in the usual places. */
const SEARCH_DEPTH = 4;
const MARKERS = [path.join('bin', 'platform', 'project.properties'), path.join('config', 'localextensions.xml')];

/**
 * The installations of a folder, as the editor finds them in a workspace folder: the folder itself,
 * `hybris/` or `core-customize/hybris/` below it; when none is there, every `hybris` folder with a
 * marker up to a few levels down (the editor searches the whole workspace then).
 */
export function findProjectLayouts(folder: string): HybrisLayout[] {
  const direct = findLayoutsInFolder(folder);
  if (direct.length > 0) return direct;
  const markers: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.name === 'hybris') {
        for (const marker of MARKERS) if (existsSync(path.join(full, marker))) markers.push(path.join(full, marker));
        continue;
      }
      if (depth < SEARCH_DEPTH) walk(full, depth + 1);
    }
  };
  walk(folder, 1);
  return detectLayouts(markers);
}

/**
 * HYBRIS_OPT_CONFIG_DIR as the command line takes it: the process environment's, as the platform
 * reads it, else the hybris.tests.environment setting's (with `${workspaceFolder}` as the folder).
 */
export function optionalConfigDirOf(environment: unknown, folder: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const fromProcess = env.HYBRIS_OPT_CONFIG_DIR?.trim();
  if (fromProcess) return path.resolve(fromProcess);
  const raw = environment && typeof environment === 'object' ? (environment as Record<string, unknown>).HYBRIS_OPT_CONFIG_DIR : undefined;
  return typeof raw === 'string' && raw.trim() ? path.resolve(folder, raw.replaceAll('${workspaceFolder}', folder)) : undefined;
}

export interface LoadOptions {
  /** Called once a project is loaded, before the background reading: to start work that needs no more. */
  afterLoad?: (project: ProjectState) => void;
  /**
   * The check settings, to read only what the checks they turn on look at; without them,
   * everything the server reads in the background.
   */
  checks?: CheckSettings;
  /** Where the parsed files are kept between runs; none keeps them in memory. */
  cacheDir?: string;
  /** Part of the caches' key. */
  version: string;
  /** HYBRIS_OPT_CONFIG_DIR, absolute. */
  optionalConfigDir?: string;
}

export interface LoadedProjects {
  workspace: Workspace;
  loaded: { project: ProjectState; stats: LoadStats; readMs: number }[];
  failed: { layout: HybrisLayout; error: unknown }[];
}

/**
 * Loads each installation as the server does on start, then does what the server does in the
 * background after it and the checks look at: the jars and class folders without a cache entry,
 * what every jar holds, the widget definitions, where properties are read, the localization
 * files. The ImpEx index of usages isn't read: no check needs it. With the check settings, only
 * what the checks read: where the own extensions read properties (not every source folder's
 * Java), and every localization file only for the check of missing names (the others read the
 * own files when they run).
 */
export async function loadProjects(layouts: readonly HybrisLayout[], options: LoadOptions): Promise<LoadedProjects> {
  const workspace = new Workspace(layouts, options.cacheDir, options.version, () => undefined);
  const result: LoadedProjects = { workspace, loaded: [], failed: [] };
  for (const project of workspace.projects) {
    project.setOptionalConfigDir(options.optionalConfigDir);
    let stats: LoadStats;
    try {
      stats = project.load();
    } catch (error) {
      result.failed.push({ layout: project.layout, error });
      continue;
    }
    options.afterLoad?.(project);
    const started = performance.now();
    await project.readCompiledInBackground();
    await project.readJarsInBackground();
    await project.widgets.warmInBackground();
    if (options.checks) await project.propertyUses.warmCheckedInBackground();
    else await project.propertyUses.warmInBackground();
    if (!options.checks || checksMissingNames(options.checks)) await project.localizations.warmInBackground();
    if (options.cacheDir) project.saveCaches();
    result.loaded.push({ project, stats, readMs: Math.round(performance.now() - started) });
  }
  return result;
}

/** A problem with the kind of check that found it. */
export interface FoundProblem {
  /** Absolute; a file in a jar is `<jar>!/<entry>`. */
  file: string;
  kind: CheckKind;
  diagnostic: Diagnostic;
}

export interface CollectOptions {
  scope: 'openFiles' | 'customExtensions';
  /** The queries in the strings of own Java files, which the editor checks while a file is open. */
  java: boolean;
  /** The review against the base branch, read. */
  review?: TypeSystemReview;
  /**
   * The files that get the checks of one file (ImpEx, queries, processes, Groovy, the queries of
   * Java files); the others are left out unread. For --changed, which reports no other file's
   * problems: a file's problems don't depend on whether others were checked.
   */
  onlyFiles?: (file: string) => boolean;
}

/** Every problem the server publishes for the project under the scope, and with `java` those of the own Java files. */
export function collectProblems(project: ProjectState, checks: CheckSettings, options: CollectOptions): FoundProblem[] {
  const only = options.onlyFiles ?? (() => true);
  const found: FoundProblem[] = [];
  for (const [kind, byFile] of projectProblemsByKind(project, checks, () => undefined, options.review)) {
    for (const [file, diagnostics] of byFile) for (const diagnostic of diagnostics) found.push({ file, kind, diagnostic });
  }
  const fileProblems = (file: string, check: (text: string) => { kind: CheckKind; diagnostics: Diagnostic[] } | undefined) => {
    let text: string;
    try {
      text = readText(file);
    } catch {
      return;
    }
    const problems = check(text);
    if (problems) for (const diagnostic of problems.diagnostics) found.push({ file, kind: problems.kind, diagnostic });
  };
  if (options.scope === 'customExtensions') {
    for (const file of projectCheckFiles(project)) if (only(file)) fileProblems(file, (text) => savedFileProblems(project, file, text, checks));
  }
  if (options.java) found.push(...javaFoundProblems(javaQueryProblems(javaCheckInput(project, ownJavaFiles(project).filter(only)), project.types), checks));
  return found;
}

/** The problems of the queries in Java files, as the settings want them: what `collectProblems` adds last with `java`. */
export function javaFoundProblems(java: readonly JavaFileProblems[], checks: CheckSettings): FoundProblem[] {
  const found: FoundProblem[] = [];
  for (const { file, diagnostics } of java) for (const diagnostic of checks.apply('flexibleSearch', diagnostics)) found.push({ file, kind: 'flexibleSearch', diagnostic });
  return found;
}

/** The Java files of the source folders of the project's own extensions, generated ones left out. */
export function ownJavaFiles(project: ProjectState): string[] {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const files = new Set<string>();
  for (const root of project.java.roots) {
    if (!root.extension || !own.has(root.extension) || !root.folder || path.basename(root.folder) === 'gensrc') continue;
    const pending = [root.dir];
    for (let dir = pending.pop(); dir !== undefined; dir = pending.pop()) {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) pending.push(full);
        else if (entry.name.endsWith('.java')) files.add(full);
      }
    }
  }
  // A Set: an extension inside another's folder gives its files once.
  return [...files].sort();
}
