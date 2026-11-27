// Finds which extensions a SAP Commerce installation loads, and in what order.
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { EXTENSION_INFO_FILE, parseExtensionInfo, type ExtensionInfo } from './extensionInfo';
import type { HybrisLayout } from './layout';
import { computeLoadOrder } from './loadOrder';
import { parseLocalExtensions, type LocalExtensions } from './localExtensions';
import type { Problem } from './problems';
import { readText } from '../readText';

/** Why an extension is loaded. */
export type LoadReason = 'platform' | 'listed' | 'autoload' | 'required';

export interface LoadedExtension extends ExtensionInfo {
  reason: LoadReason;
  /** For `required`: the first loaded extension that requires it. */
  requiredBy?: string;
}

export interface ProjectModel {
  layout: HybrisLayout;
  /** In load order. */
  extensions: LoadedExtension[];
  /** Extensions found on disk, loaded or not. */
  available: ExtensionInfo[];
  availableCount: number;
  problems: Problem[];
  durationMs: number;
}

/** Folders never searched for extensions (besides hidden ones). */
const SKIPPED_DIRS = new Set(['node_modules', 'classes', 'testclasses', 'eclipsebin']);

export function discoverProject(layout: HybrisLayout): ProjectModel {
  const started = performance.now();
  const problems: Problem[] = [];
  const available = new Map<string, ExtensionInfo>();
  const platformInstalled = Boolean(layout.platformDir);
  const missingSeverity = platformInstalled ? 'warning' : 'info';

  const register = (info: ExtensionInfo): ExtensionInfo => {
    const existing = available.get(info.name);
    if (!existing) {
      available.set(info.name, info);
      return info;
    }
    if (existing.dir !== info.dir) {
      problems.push({
        severity: 'warning',
        code: 'duplicate-extension',
        message: `Extension "${info.name}" exists twice: ${existing.dir} is used, ${info.dir} is ignored`,
        file: info.file,
      });
    }
    return existing;
  };
  const readExtension = (dir: string) => readExtensionInfo(dir, layout, problems);

  const config = readLocalExtensions(layout, problems);

  // Platform extensions: every folder in bin/platform/ext.
  const platformExtensions: ExtensionInfo[] = [];
  if (layout.platformDir) {
    for (const dir of listDirs(path.join(layout.platformDir, 'ext'))) {
      const info = readExtension(dir);
      if (info) platformExtensions.push(register(info));
    }
  }

  // Extensions found in the scanned paths, remembering which path found them.
  const foundInPath = new Map<string, ExtensionInfo[]>();
  for (const scanPath of config.paths) {
    const found = findExtensionDirs(scanPath.dir, scanPath.depth, layout.platformDir).flatMap((dir) => {
      const info = readExtension(dir);
      return info ? [register(info)] : [];
    });
    foundInPath.set(scanPath.dir, found);
  }

  const loaded = new Map<string, LoadedExtension>();
  const load = (info: ExtensionInfo, reason: LoadReason, requiredBy?: string) => {
    if (!loaded.has(info.name)) loaded.set(info.name, { ...info, reason, ...(requiredBy ? { requiredBy } : {}) });
  };

  if (config.platformAutoload) for (const info of platformExtensions) load(info, 'platform');

  for (const entry of config.extensions) {
    if (entry.name) {
      const info = available.get(entry.name);
      if (info) load(info, 'listed');
      else {
        problems.push({
          severity: missingSeverity,
          code: 'missing-extension',
          message: `Extension "${entry.name}" isn't in any scanned folder`,
          file: config.file,
          range: entry.valueRange,
        });
      }
    } else if (entry.dir) {
      const info = readExtension(entry.dir);
      if (info) load(register(info), 'listed');
      else {
        problems.push({
          severity: 'warning',
          code: 'missing-extension',
          message: `No extension found in ${entry.dir}`,
          file: config.file,
          range: entry.valueRange,
        });
      }
    }
  }

  for (const scanPath of config.paths) {
    if (scanPath.autoload) for (const info of foundInPath.get(scanPath.dir) ?? []) load(info, 'autoload');
  }

  // Required extensions are loaded even when localextensions.xml doesn't list them.
  const queue = [...loaded.values()];
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const name of current.requires) {
      if (loaded.has(name)) continue;
      const info = available.get(name);
      if (info) {
        load(info, 'required', current.name);
        queue.push(loaded.get(name)!);
      } else {
        const range = current.requiresAt.find((r) => r.name === name)?.range;
        problems.push({
          severity: missingSeverity,
          code: 'missing-required-extension',
          message: `Extension "${name}", required by "${current.name}", isn't in any scanned folder`,
          file: current.file,
          ...(range ? { range } : {}),
        });
      }
    }
  }

  const { order, cyclic } = computeLoadOrder(
    [...loaded.values()].map((e) => ({
      name: e.name,
      requires: e.requires,
      isPlatform: e.reason === 'platform',
      requiredByAll: e.requiredByAll,
    })),
  );
  if (cyclic.length > 0) {
    problems.push({
      severity: 'error',
      code: 'dependency-cycle',
      message: `Extensions require each other in a cycle: ${cyclic.join(', ')}`,
    });
  }

  return {
    layout,
    extensions: order.map((name) => loaded.get(name)!),
    available: [...available.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    availableCount: available.size,
    problems,
    durationMs: Math.round(performance.now() - started),
  };
}

function readLocalExtensions(layout: HybrisLayout, problems: Problem[]): LocalExtensions {
  const file = layout.localExtensionsFile ?? path.join(layout.configDir, 'localextensions.xml');
  if (!existsSync(file)) {
    problems.push({
      severity: 'info',
      code: 'missing-localextensions',
      message: 'No config/localextensions.xml; only platform extensions are loaded',
      file,
    });
    return { file, platformAutoload: true, paths: [], extensions: [], problems: [] };
  }
  const config = parseLocalExtensions(readText(file), file, layout);
  problems.push(...config.problems);
  return config;
}

function readExtensionInfo(dir: string, layout: HybrisLayout, problems: Problem[]): ExtensionInfo | undefined {
  const file = path.join(dir, EXTENSION_INFO_FILE);
  if (!existsSync(file)) return undefined;
  return parseExtensionInfo(readText(file), file, layout, problems);
}

/**
 * Folders below `root` that contain an extensioninfo.xml. Doesn't look inside extensions,
 * inside hidden folders, or inside the platform folder (its extensions are always loaded).
 * Follows links to folders, as SAP's build does (a project may link `bin/custom` to its
 * extensions elsewhere), keeping the path through the link; each real folder is read once.
 */
export function findExtensionDirs(root: string, maxDepth: number | undefined, platformDir: string | undefined): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const pending: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  for (let current = pending.shift(); current !== undefined; current = pending.shift()) {
    const real = realDir(current.dir);
    if (seen.has(real)) continue;
    seen.add(real);
    if (existsSync(path.join(current.dir, EXTENSION_INFO_FILE))) {
      found.push(current.dir);
      continue;
    }
    if (maxDepth !== undefined && current.depth >= maxDepth) continue;
    for (const dir of listDirs(current.dir)) {
      if (dir === platformDir) continue;
      pending.push({ dir, depth: current.depth + 1 });
    }
  }
  return found.sort();
}

function listDirs(dir: string): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((e) => (e.isDirectory() || (e.isSymbolicLink() && isDirectory(path.join(dir, e.name)))) && !e.name.startsWith('.') && !SKIPPED_DIRS.has(e.name))
    .map((e) => path.join(dir, e.name))
    .sort();
}

function isDirectory(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function realDir(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}
