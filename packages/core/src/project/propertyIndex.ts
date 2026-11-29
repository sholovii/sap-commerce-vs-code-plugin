// Every configuration property of an installation, with each place that defines it, in the order
// the platform reads the files (ConfigUtil.loadRuntimeProperties; the later one wins):
//
// 0. the build's data/build.number (`build.version` and the like; before a build, the platform's
//    build.number with `build.` in front, as the build writes it)
// 1. the platform's resources/advanced.properties, then its project.properties
// 2. each loaded extension's project.properties, in load order (and its production.properties
//    when development.mode isn't true)
// 3. config/local.properties
// 4. the optional config folder: HYBRIS_OPT_CONFIG_DIR, else `hybris.optional.config.dir` as
//    read so far; only its files named `NN-local.properties`, by their number
//
// Not read: HYBRIS_RUNTIME_PROPERTIES, `y_` environment variables, the runtime property files
// and the tenants' own files (`tenant_<id>.properties`, `local_tenant_<id>.properties`), none of
// which the project's files tell. A few names the platform sets itself at startup (the
// `HYBRIS_*_DIR` folders, `platformhome`, `tenantId`) count as defined (`setByPlatform`).
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { readText } from '../readText';
import { LineIndex, type Range } from '../text';
import type { LoadedExtension } from './discovery';
import type { HybrisLayout } from './layout';
import { parsePropertyEntries } from './properties';

export type PropertySourceKind = 'build' | 'advanced' | 'platform' | 'extension' | 'production' | 'local' | 'optional';

export interface PropertySource {
  file: string;
  kind: PropertySourceKind;
  /** For an extension's files: the extension. */
  extension?: string;
}

export interface PropertyDefinition {
  key: string;
  value: string;
  file: string;
  kind: PropertySourceKind;
  extension?: string;
  keyRange: Range;
  valueRange: Range;
}

export interface PropertyIndexInput {
  layout: HybrisLayout;
  /** The loaded extensions in load order; none reads only the platform's and the config folder's files. */
  extensions?: readonly LoadedExtension[];
  /** HYBRIS_OPT_CONFIG_DIR, from the hybris.tests.environment setting. */
  optionalConfigDir?: string;
  /** A file's text (an open editor's, say); undefined when it can't be read. Default: from disk. */
  readText?: (file: string) => string | undefined;
}

/** Names the platform sets at startup, which no properties file of the project defines. */
const SET_BY_PLATFORM = new Set(['platformhome', 'tenantId', 'HYBRIS_BIN_DIR', 'HYBRIS_CONFIG_DIR', 'HYBRIS_DATA_DIR', 'HYBRIS_LOG_DIR', 'HYBRIS_TEMP_DIR', 'HYBRIS_ROLES_DIR', 'HYBRIS_BOOTSTRAP_BIN_DIR']);

export function setByPlatform(key: string): boolean {
  return SET_BY_PLATFORM.has(key);
}

/** `NN-local.properties`, the only files the platform reads from the optional config folder. */
const OPTIONAL_FILE = /^(\d{2})-local\.properties$/;

export class PropertyIndex {
  private readonly byKey = new Map<string, PropertyDefinition[]>();
  private readonly byFile = new Map<string, PropertyDefinition[]>();

  constructor(
    /** The files read, in order (only those that exist). */
    readonly sources: readonly PropertySource[],
    definitions: readonly PropertyDefinition[],
    /** The optional config folder read, and what named it. */
    readonly optionalConfig?: { dir: string; from: 'environment' | 'property' },
  ) {
    for (const d of definitions) {
      this.byKey.set(d.key, [...(this.byKey.get(d.key) ?? []), d]);
      this.byFile.set(d.file, [...(this.byFile.get(d.file) ?? []), d]);
    }
  }

  /** Each definition of the key, in the order they're read: the last one wins. */
  definitions(key: string): readonly PropertyDefinition[] {
    return this.byKey.get(key) ?? [];
  }

  /** The definition that wins. */
  winner(key: string): PropertyDefinition | undefined {
    return this.byKey.get(key)?.at(-1);
  }

  value(key: string): string | undefined {
    return this.winner(key)?.value;
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  keys(): IterableIterator<string> {
    return this.byKey.keys();
  }

  /** Every key with its winning value. */
  map(): Map<string, string> {
    return new Map([...this.byKey].map(([key, definitions]) => [key, definitions.at(-1)!.value]));
  }

  /** The definitions in one file, in its order (a key twice is there twice). */
  definitionsIn(file: string): readonly PropertyDefinition[] {
    return this.byFile.get(file) ?? [];
  }

  files(): string[] {
    return this.sources.map((s) => s.file);
  }

  /**
   * The value with `${key}` replaced by the values of other keys, as the platform expands them;
   * unknown ones stay. So does a key `keep` names (one whose value isn't to be given out), also
   * where a key in between refers to it.
   */
  expanded(key: string, keep?: (name: string) => boolean): string | undefined {
    const value = this.value(key);
    return value === undefined ? undefined : this.expand(value, new Set([key]), keep);
  }

  private expand(value: string, seen: Set<string>, keep?: (name: string) => boolean): string {
    return value.replace(/\$\{([^}]+)\}/g, (whole, name: string) => {
      const inner = this.value(name);
      if (inner === undefined || seen.has(name) || keep?.(name)) return whole;
      return this.expand(inner, new Set([...seen, name]), keep);
    });
  }
}

/** The project's properties: see the top of this file. */
export function buildPropertyIndex(input: PropertyIndexInput): PropertyIndex {
  const { layout } = input;
  const read = input.readText ?? readFromDisk;
  const sources: PropertySource[] = [];
  const definitions: PropertyDefinition[] = [];
  const add = (source: PropertySource, prefix = '') => {
    const text = read(source.file);
    if (text === undefined) return;
    sources.push(source);
    const lines = new LineIndex(text);
    for (const e of parsePropertyEntries(text)) {
      definitions.push({
        key: prefix + e.key,
        value: e.value,
        file: source.file,
        kind: source.kind,
        ...(source.extension ? { extension: source.extension } : {}),
        keyRange: lines.range({ start: e.keyStart, end: e.keyEnd }),
        valueRange: lines.range({ start: e.valueStart, end: e.valueEnd }),
      });
    }
  };
  const valueSoFar = (key: string) => {
    for (let i = definitions.length - 1; i >= 0; i--) if (definitions[i]!.key === key) return definitions[i]!.value;
    return undefined;
  };

  const built = path.join(layout.hybrisDir, 'data', 'build.number');
  if (read(built) !== undefined) add({ file: built, kind: 'build' });
  else if (layout.platformDir) add({ file: path.join(layout.platformDir, 'build.number'), kind: 'build' }, 'build.');
  if (layout.platformDir) {
    add({ file: path.join(layout.platformDir, 'resources', 'advanced.properties'), kind: 'advanced' });
    add({ file: path.join(layout.platformDir, 'project.properties'), kind: 'platform' });
  }
  const local = path.join(layout.configDir, 'local.properties');
  const environmentDir = input.optionalConfigDir?.trim() || undefined;
  // development.mode as the platform decides it: from its project.properties, local.properties and the optional folder.
  const production = isProduction(layout, local, environmentDir, read);
  for (const extension of input.extensions ?? []) {
    add({ file: path.join(extension.dir, 'project.properties'), kind: 'extension', extension: extension.name });
    if (production) add({ file: path.join(extension.dir, 'production.properties'), kind: 'production', extension: extension.name });
  }
  add({ file: local, kind: 'local' });

  const fromProperty = valueSoFar('hybris.optional.config.dir')?.trim();
  const optionalDir = environmentDir ?? (fromProperty ? expandLocation(fromProperty, layout) : undefined);
  if (optionalDir) for (const file of optionalFiles(optionalDir)) add({ file, kind: 'optional' });
  return new PropertyIndex(sources, definitions, optionalDir ? { dir: optionalDir, from: environmentDir ? 'environment' : 'property' } : undefined);
}

/** The `NN-local.properties` files of the optional config folder, by their number (then name). */
export function optionalFiles(dir: string): string[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => OPTIONAL_FILE.test(n))
    .sort((a, b) => Number(a.slice(0, 2)) - Number(b.slice(0, 2)) || a.localeCompare(b))
    .map((n) => path.join(dir, n));
}

function isProduction(layout: HybrisLayout, local: string, optionalDir: string | undefined, read: (file: string) => string | undefined): boolean {
  const files = [...(layout.platformDir ? [path.join(layout.platformDir, 'project.properties')] : []), local, ...(optionalDir ? optionalFiles(optionalDir) : [])];
  let mode: string | undefined;
  for (const file of files) {
    const text = read(file);
    if (text === undefined) continue;
    for (const e of parsePropertyEntries(text)) if (e.key === 'development.mode') mode = e.value.trim();
  }
  return mode !== undefined && mode.toLowerCase() !== 'true';
}

/** `${platformhome}` and the `HYBRIS_*_DIR` folders in a location, as env.properties sets them. */
function expandLocation(value: string, layout: HybrisLayout): string {
  const dirs: Record<string, string> = {
    platformhome: layout.platformDir ?? path.join(layout.binDir, 'platform'),
    HYBRIS_BIN_DIR: layout.binDir,
    HYBRIS_CONFIG_DIR: layout.configDir,
    HYBRIS_DATA_DIR: path.join(layout.hybrisDir, 'data'),
    HYBRIS_LOG_DIR: path.join(layout.hybrisDir, 'log'),
    HYBRIS_TEMP_DIR: path.join(layout.hybrisDir, 'temp', 'hybris'),
  };
  const expanded = value.replace(/\$\{([^}]+)\}/g, (whole, name: string) => dirs[name] ?? whole);
  return path.resolve(layout.platformDir ?? layout.hybrisDir, expanded);
}

function readFromDisk(file: string): string | undefined {
  try {
    return readText(file);
  } catch {
    return undefined;
  }
}
