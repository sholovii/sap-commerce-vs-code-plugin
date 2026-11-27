import { existsSync } from 'node:fs';
import path from 'node:path';
import { normalizeDrive } from '../paths';

/** Marker for an installed platform, relative to the `hybris` folder. */
const PLATFORM_MARKER = path.join('bin', 'platform', 'project.properties');

/** Marker for a project configuration, relative to the `hybris` folder. */
const CONFIG_MARKER = path.join('config', 'localextensions.xml');

/**
 * Glob for finding marker files in a workspace. The last pattern covers a workspace
 * opened directly at the `hybris` folder.
 */
export const MARKER_GLOB =
  '{**/hybris/bin/platform/project.properties,**/hybris/config/localextensions.xml,bin/platform/project.properties}';

/** Where the parts of one SAP Commerce installation live on disk. */
export interface HybrisLayout {
  /** The `hybris` folder. */
  hybrisDir: string;
  binDir: string;
  customDir: string;
  configDir: string;
  /** Set when `bin/platform` exists. CCv2 repositories often don't include the platform. */
  platformDir?: string;
  /** Set when `config/localextensions.xml` exists. */
  localExtensionsFile?: string;
}

/**
 * Groups marker files (absolute paths matched by {@link MARKER_GLOB}) into one layout
 * per `hybris` folder. Files that aren't markers are ignored.
 */
export function detectLayouts(markerFiles: readonly string[]): HybrisLayout[] {
  const layouts = new Map<string, HybrisLayout>();
  for (const file of markerFiles) {
    const match = matchMarker(path.normalize(file));
    if (!match) continue;
    let layout = layouts.get(match.hybrisDir);
    if (!layout) {
      layout = emptyLayout(match.hybrisDir);
      layouts.set(match.hybrisDir, layout);
    }
    if (match.kind === 'platform') {
      layout.platformDir = path.join(match.hybrisDir, 'bin', 'platform');
    } else {
      layout.localExtensionsFile = path.join(match.hybrisDir, CONFIG_MARKER);
    }
  }
  return [...layouts.values()].sort((a, b) => a.hybrisDir.localeCompare(b.hybrisDir));
}

/** Where the `hybris` folder usually is, relative to a workspace folder. */
const USUAL_HYBRIS_DIRS = ['hybris', path.join('core-customize', 'hybris'), '.'];

/**
 * Looks for an installation in the usual places below `folder` without searching the
 * whole tree: `hybris/`, `core-customize/hybris/` (CCv2), or `folder` itself.
 */
export function findLayoutsInFolder(folder: string): HybrisLayout[] {
  const markers = USUAL_HYBRIS_DIRS.flatMap((dir) =>
    [PLATFORM_MARKER, CONFIG_MARKER].map((marker) => path.join(folder, dir, marker)),
  ).filter((file) => existsSync(file));
  return detectLayouts(markers);
}

function matchMarker(file: string): { kind: 'platform' | 'config'; hybrisDir: string } | undefined {
  const markers = [
    ['platform', PLATFORM_MARKER],
    ['config', CONFIG_MARKER],
  ] as const;
  for (const [kind, marker] of markers) {
    const suffix = path.sep + marker;
    if (file.endsWith(suffix)) {
      return { kind, hybrisDir: file.slice(0, -suffix.length) };
    }
  }
  return undefined;
}

function emptyLayout(dir: string): HybrisLayout {
  // One spelling of the drive (c:), as VS Code gives it, so paths compare as equal.
  const hybrisDir = normalizeDrive(dir);
  const binDir = path.join(hybrisDir, 'bin');
  return {
    hybrisDir,
    binDir,
    customDir: path.join(binDir, 'custom'),
    configDir: path.join(hybrisDir, 'config'),
  };
}
