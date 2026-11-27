// The port the server listens on for a debugger when started with `hybrisserver.sh debug`.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { HybrisLayout } from '../project/layout';
import { readProperties } from '../project/properties';

export const DEFAULT_DEBUG_PORT = 8000;

/** The JDWP `address` in `tomcat.debugjavaoptions`, for example `address=8000` or `address=*:8000`. */
export function debugPortOf(debugJavaOptions: string | undefined): number {
  const match = /address=(?:[^,\s]*:)?(\d+)/.exec(debugJavaOptions ?? '');
  return match ? Number.parseInt(match[1]!, 10) : DEFAULT_DEBUG_PORT;
}

/** Reads the platform's project.properties and config/local.properties (and the optional config folder). */
export function debugPort(layout: HybrisLayout, optionalConfigDir?: string): number {
  const files = [
    layout.platformDir && path.join(layout.platformDir, 'project.properties'),
    path.join(layout.configDir, 'local.properties'),
  ].filter((f): f is string => Boolean(f));
  let options: string | undefined;
  for (const file of files) options = readProperties(file).get('tomcat.debugjavaoptions') ?? options;
  if (optionalConfigDir) {
    for (const [key, value] of readPropertiesFolder(optionalConfigDir)) if (key === 'tomcat.debugjavaoptions') options = value;
  }
  return debugPortOf(options);
}

/** HYBRIS_OPT_CONFIG_DIR: every *.properties file, in name order, later ones winning. */
function readPropertiesFolder(dir: string): [string, string][] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => n.endsWith('.properties'))
    .sort()
    .flatMap((n) => [...readProperties(path.join(dir, n))]);
}
