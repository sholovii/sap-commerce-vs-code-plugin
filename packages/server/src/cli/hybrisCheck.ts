// hybris-check: the project's checks on a command line, as the editor runs them with
// hybris.checks.scope set to customExtensions. Sends nothing anywhere and runs nothing of the
// project; git runs only for --changed.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CHECKS, checkSettingKey, isInside } from '@vscode-hybris/core';
import { CheckSettings } from '../checkSettings';
import { realPath } from '../changedFiles';
import { TypeSystemReview } from '../typeSystemReview';
import { parseArguments, USAGE, type CheckOptions, type Scope } from './options';
import type { ProjectState } from '../workspace';
import { javaCheckInput, javaQueryProblems, type JavaCheckInput, type JavaFileProblems } from './javaChecks';
import { collectProblems, findProjectLayouts, javaFoundProblems, loadProjects, optionalConfigDirOf, ownJavaFiles, type FoundProblem } from './projectRun';
import { atLeast, jsonReport, relativePath, sarifReport, severityOf, textReport, toReported, type Report } from './reports';
import { readSettings, settingAt, SettingsError } from './settingsFile';

export const TOOL_NAME = 'hybris-check';

export interface CheckIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** The folder relative paths are taken from. */
  cwd: string;
  env: NodeJS.ProcessEnv;
  /**
   * Runs the check of the queries in Java files elsewhere while the project's jars are read: the
   * bundle's main.ts gives a worker thread. Without it (and should it fail), the check runs in
   * this thread after the others.
   */
  javaChecks?: (input: JavaCheckInput) => Promise<JavaFileProblems[]>;
}

export const EXIT_OK = 0;
export const EXIT_PROBLEMS = 1;
export const EXIT_FAILURE = 2;

/** Runs the command line with its arguments; resolves the exit code. */
export async function runCheck(args: readonly string[], version: string, io: CheckIo): Promise<number> {
  const parsed = parseArguments(args);
  switch (parsed.kind) {
    case 'help':
      io.stdout(USAGE);
      return EXIT_OK;
    case 'version':
      io.stdout(`${TOOL_NAME} ${version}\n`);
      return EXIT_OK;
    case 'listChecks':
      io.stdout(checkList());
      return EXIT_OK;
    case 'error':
      io.stderr(`${TOOL_NAME}: ${parsed.message}\n${TOOL_NAME} --help lists the options.\n`);
      return EXIT_FAILURE;
  }
  try {
    return await check(parsed.options, version, io);
  } catch (error) {
    if (error instanceof UsageError || error instanceof SettingsError) {
      io.stderr(`${TOOL_NAME}: ${error.message}\n`);
      return EXIT_FAILURE;
    }
    io.stderr(`${TOOL_NAME}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    return EXIT_FAILURE;
  }
}

class UsageError extends Error {}

async function check(options: CheckOptions, version: string, io: CheckIo): Promise<number> {
  const started = performance.now();
  const log = (line: string) => {
    if (!options.quiet) io.stderr(`${line}\n`);
  };
  const folder = path.resolve(io.cwd, options.folder);
  const { settings, files } = readSettings(folder, options.workspace ? path.resolve(io.cwd, options.workspace) : undefined);
  for (const file of files) log(`Settings from ${file}`);

  const checks = new CheckSettings();
  // As the client sends them: the hybris.checks block; then the options over it.
  checks.update({ hybris: { checks: settingAt(settings, 'hybris.checks') ?? {} } });
  const scopeSetting = checks.value('hybris.checks.scope');
  const scope: Scope = options.scope ?? (scopeSetting === 'openFiles' ? 'openFiles' : 'customExtensions');
  if (options.checks.size) checks.update(withOptions(settingAt(settings, 'hybris.checks'), options.checks));

  const layouts = findProjectLayouts(folder);
  if (!layouts.length) throw new UsageError(`no SAP Commerce installation in ${folder} (looked for hybris/bin/platform/project.properties or hybris/config/localextensions.xml in the folder, hybris/, core-customize/hybris/ and a few levels down)`);
  const cacheDir = options.cacheDir ? path.resolve(io.cwd, options.cacheDir) : undefined;
  const inProject = cacheDir && layouts.find((l) => isInside(l.hybrisDir, cacheDir) || isInside(realPath(l.hybrisDir), realPath(cacheDir)));
  if (inProject) throw new UsageError(`--cache-dir ${cacheDir} is inside the installation ${inProject.hybrisDir}; the command line writes nothing into a project`);
  if (cacheDir) mkdirSync(cacheDir, { recursive: true });
  const optionalConfigDir = optionalConfigDirOf(settingAt(settings, 'hybris.tests.environment'), folder, io.env);
  if (optionalConfigDir) log(`Optional config folder (HYBRIS_OPT_CONFIG_DIR): ${optionalConfigDir}`);

  // The queries of the Java files need only the type index: with a worker thread, they're checked
  // from the moment a project is loaded. With --changed only the changed files are, after the review.
  const javaRuns = new Map<ProjectState, Promise<JavaFileProblems[]>>();
  const inWorker = options.java && options.changed === undefined ? io.javaChecks : undefined;
  const afterLoad = inWorker
    ? (project: ProjectState) => {
        const input = javaCheckInput(project, ownJavaFiles(project));
        javaRuns.set(
          project,
          inWorker(input).catch((error: unknown) => {
            io.stderr(`${TOOL_NAME}: the worker thread for the queries in Java files failed (${error instanceof Error ? error.message : String(error)}); they're checked in this thread\n`);
            return javaQueryProblems(input, project.types);
          }),
        );
      }
    : undefined;
  const { loaded, failed } = await loadProjects(layouts, { checks, version, ...(afterLoad ? { afterLoad } : {}), ...(cacheDir ? { cacheDir } : {}), ...(optionalConfigDir ? { optionalConfigDir } : {}) });
  for (const { layout, error } of failed) io.stderr(`${TOOL_NAME}: the installation in ${layout.hybrisDir} couldn't be loaded: ${error instanceof Error ? error.message : String(error)}\n`);
  if (failed.length) return EXIT_FAILURE;

  const found: FoundProblem[] = [];
  let changed: Report['changed'];
  const changedFiles = new Set<string>();
  for (const { project, stats, readMs } of loaded) {
    log(
      `${project.layout.hybrisDir}: ${project.model.extensions.length} extensions, ${project.types.size} types, ${project.spring.files.size} Spring files; ` +
        `loaded in ${stats.discoveryMs + stats.typesMs + stats.beansMs + stats.springMs} ms (cache: ${stats.cacheHits} hits, ${stats.cacheMisses} misses), jars and the rest read in ${readMs} ms`,
    );
    for (const problem of project.model.problems) if (!problem.file) log(`  ${problem.severity}: ${problem.message}`);
    let review: TypeSystemReview | undefined;
    if (options.changed !== undefined) {
      const configured = options.changed || stringSetting(settingAt(settings, 'hybris.review.baseBranch'));
      review = new TypeSystemReview(project, () => undefined);
      await review.refresh({ allowed: true, ...(configured ? { baseBranch: configured } : {}), baseSource: options.changed ? '--changed' : 'hybris.review.baseBranch', openFiles: [] });
      const state = review.state;
      if (state.state !== 'ready') throw new UsageError(`--changed: ${state.state === 'off' ? state.reason : 'the base branch could not be read'}`);
      changed = { ref: state.ref, mergeBase: state.mergeBase, files: state.changedFiles };
      for (const { file } of review.changedFiles()) changedFiles.add(file);
      log(`Changed against ${state.ref} (merge base ${state.mergeBase.slice(0, 10)}): ${state.changedFiles} files`);
    }
    const checkStarted = performance.now();
    const javaRun = javaRuns.get(project);
    const onlyFiles = review ? (file: string) => changedFiles.has(realPath(file)) : undefined;
    const problems = collectProblems(project, checks, { scope, java: options.java && !javaRun, ...(review ? { review } : {}), ...(onlyFiles ? { onlyFiles } : {}) });
    // Added last, as collectProblems adds them.
    if (javaRun) problems.push(...javaFoundProblems(await javaRun, checks));
    log(`${project.layout.hybrisDir}: ${problems.length} problems found in ${Math.round(performance.now() - checkStarted)} ms`);
    found.push(...problems);
  }

  // git gives real paths (macOS: /private/var for /var): compared as such.
  const kept = found.filter((p) => atLeast(severityOf(p), options.minSeverity) && (options.changed === undefined || changedFiles.has(realPath(p.file.replace(/!\/.*$/, '')))));
  const report: Report = {
    tool: { name: TOOL_NAME, version },
    projects: loaded.map(({ project }) => ({
      hybrisDir: relativePath(folder, project.layout.hybrisDir) || '.',
      platform: Boolean(project.layout.platformDir),
      extensions: project.model.extensions.length,
      ownExtensions: project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').length,
    })),
    scope,
    java: options.java,
    ...(changed ? { changed } : {}),
    minSeverity: options.minSeverity,
    problems: toReported(kept, folder),
    seconds: (performance.now() - started) / 1000,
  };
  const text = options.format === 'json' ? jsonReport(report) : options.format === 'sarif' ? sarifReport(report) : textReport(report);
  if (options.output) {
    const output = path.resolve(io.cwd, options.output);
    const intoProject = loaded.find(({ project }) => isInside(project.layout.hybrisDir, output));
    if (intoProject) throw new UsageError(`--output ${output} is inside the installation ${intoProject.project.layout.hybrisDir}; the command line writes nothing into a project`);
    writeFileSync(output, text);
    log(`Report written to ${output}`);
  } else io.stdout(text);
  const failing = options.failOn !== 'none' && report.problems.some((p) => atLeast(p.severity, options.failOn as Exclude<CheckOptions['failOn'], 'none'>));
  return failing ? EXIT_PROBLEMS : EXIT_OK;
}

/** The hybris.checks block with the --check options over it, as CheckSettings takes it. */
function withOptions(block: unknown, overrides: ReadonlyMap<string, string>): unknown {
  const copy: Record<string, unknown> = block && typeof block === 'object' ? JSON.parse(JSON.stringify(block)) : {};
  for (const [key, value] of overrides) {
    const [kind, name] = key.replace(/^hybris\.checks\./, '').split('.') as [string, string];
    const group = (copy[kind] && typeof copy[kind] === 'object' ? copy[kind] : (copy[kind] = {})) as Record<string, unknown>;
    group[name] = value;
  }
  return { hybris: { checks: copy } };
}

function stringSetting(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** --list-checks: each check, its default severity and what it finds. */
function checkList(): string {
  const width = Math.max(...CHECKS.map((c) => `${c.kind}.${c.code}`.length));
  return `${CHECKS.map((c) => `${`${c.kind}.${c.code}`.padEnd(width)}  ${(c.offByDefault ? 'off' : c.severity).padEnd(7)}  ${checkSettingKey(c.kind, c.code)}\n${' '.repeat(width + 11)}${c.description}`).join('\n')}\n`;
}
