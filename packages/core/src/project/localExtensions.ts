// Reads config/localextensions.xml. Rules follow SAP's extensions.xsd:
// - <extensions autoload> (default true) loads every extension in bin/platform/ext.
// - <path dir autoload depth>: a folder to scan; autoload (default false) loads everything
//   found there, otherwise only extensions listed by name or required by others.
// - <extension name> is looked up in the scanned paths; <extension dir> points at a folder.
// - Relative folders are resolved from the platform folder.
import path from 'node:path';
import { normalizeDrive } from '../paths';
import type { HybrisLayout } from './layout';
import type { Problem } from './problems';
import { LineIndex, type Range } from '../text';
import { attribute, childElement, childElements, findAttribute, parseXml } from '../xml';

export interface ScanPath {
  dir: string;
  autoload: boolean;
  /** Maximum folder depth to scan, if limited. */
  depth?: number;
  range: Range;
}

export interface ListedExtension {
  /** Set for `<extension name="…">`. */
  name?: string;
  /** Set for `<extension dir="…">`, resolved to an absolute path. */
  dir?: string;
  range: Range;
  /** Range of the `name` or `dir` value, for diagnostics and navigation. */
  valueRange: Range;
}

export interface LocalExtensions {
  file: string;
  /** Whether every extension in bin/platform/ext is loaded. */
  platformAutoload: boolean;
  paths: ScanPath[];
  extensions: ListedExtension[];
  problems: Problem[];
}

export function parseLocalExtensions(text: string, file: string, layout: HybrisLayout): LocalExtensions {
  const result: LocalExtensions = { file, platformAutoload: true, paths: [], extensions: [], problems: [] };
  const root = parseXml(text).root;
  const lines = new LineIndex(text);
  const extensions = root && childElement(root, 'extensions');
  if (!extensions) {
    result.problems.push({ severity: 'error', code: 'invalid-file', message: 'No <extensions> element found', file });
    return result;
  }
  result.platformAutoload = attribute(extensions, 'autoload') !== 'false';

  for (const element of childElements(extensions, 'path')) {
    const dirAttribute = findAttribute(element, 'dir');
    const dir = dirAttribute && resolveDir(dirAttribute.value, layout, file, lines.range(dirAttribute.valueRange), result.problems);
    if (!dir) continue;
    const depth = Number.parseInt(attribute(element, 'depth') ?? '', 10);
    result.paths.push({
      dir,
      autoload: attribute(element, 'autoload') === 'true',
      ...(Number.isFinite(depth) ? { depth } : {}),
      range: lines.range(element.startTagRange),
    });
  }

  for (const element of childElements(extensions, 'extension')) {
    const name = findAttribute(element, 'name');
    const dir = findAttribute(element, 'dir');
    if (name?.value) {
      result.extensions.push({
        name: name.value,
        range: lines.range(element.startTagRange),
        valueRange: lines.range(name.valueRange),
      });
    } else if (dir?.value) {
      const resolved = resolveDir(dir.value, layout, file, lines.range(dir.valueRange), result.problems);
      if (resolved) {
        result.extensions.push({ dir: resolved, range: lines.range(element.startTagRange), valueRange: lines.range(dir.valueRange) });
      }
    }
  }
  return result;
}

/** Expands the variables the platform knows and makes the folder absolute. */
export function resolveDir(
  value: string,
  layout: HybrisLayout,
  file: string,
  range: Range,
  problems: Problem[],
): string | undefined {
  const platformHome = layout.platformDir ?? path.join(layout.binDir, 'platform');
  const variables: Record<string, string> = {
    HYBRIS_BIN_DIR: layout.binDir,
    HYBRIS_CONFIG_DIR: layout.configDir,
    HYBRIS_DATA_DIR: path.join(layout.hybrisDir, 'data'),
    HYBRIS_LOG_DIR: path.join(layout.hybrisDir, 'log'),
    HYBRIS_TEMP_DIR: path.join(layout.hybrisDir, 'temp'),
    platformhome: platformHome,
  };
  let unknown: string | undefined;
  const expanded = value.replace(/\$\{([^}]+)\}/g, (match, name: string) => {
    const replacement = variables[name] ?? process.env[name];
    if (replacement === undefined) unknown ??= name;
    return replacement ?? match;
  });
  if (unknown) {
    problems.push({
      severity: 'warning',
      code: 'unknown-variable',
      message: `Unknown variable \${${unknown}} in "${value}"`,
      file,
      range,
    });
    return undefined;
  }
  return normalizeDrive(path.resolve(platformHome, expanded));
}
