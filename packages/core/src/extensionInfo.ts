// Reads an extension's extensioninfo.xml.
import path from 'node:path';
import type { HybrisLayout } from './layout';
import type { Problem } from './problems';
import { attribute, childElement, childElements, parseXml } from './xml';

/** Where an extension lives, which decides whether it's SAP's code or the project's. */
export type ExtensionArea = 'platform' | 'modules' | 'custom' | 'other';

export interface ExtensionInfo {
  name: string;
  dir: string;
  /** The extensioninfo.xml file. */
  file: string;
  area: ExtensionArea;
  /** Names from <requires-extension>, in file order. */
  requires: string[];
  /** Every other extension implicitly requires this one. */
  requiredByAll: boolean;
  coreModule?: { packageRoot?: string; manager?: string };
  webModule?: { webRoot?: string };
  /** <meta key value> entries, for example `backoffice-module`. */
  meta: Record<string, string>;
}

export const EXTENSION_INFO_FILE = 'extensioninfo.xml';

export function parseExtensionInfo(
  text: string,
  file: string,
  layout: HybrisLayout,
  problems: Problem[],
): ExtensionInfo | undefined {
  const root = parseXml(text).root;
  const extension = root && childElement(root, 'extension');
  const name = extension && attribute(extension, 'name');
  if (!extension || !name) {
    problems.push({ severity: 'warning', code: 'invalid-file', message: 'No <extension name="…"> found', file });
    return undefined;
  }

  const dir = path.dirname(file);
  const core = childElement(extension, 'coremodule');
  const web = childElement(extension, 'webmodule');
  const info: ExtensionInfo = {
    name,
    dir,
    file,
    area: areaOf(layout, dir),
    requires: childElements(extension, 'requires-extension')
      .map((e) => attribute(e, 'name'))
      .filter((n): n is string => Boolean(n)),
    requiredByAll: attribute(extension, 'requiredbyall') === 'true',
    meta: Object.fromEntries(
      childElements(extension, 'meta').flatMap((m) => {
        const key = attribute(m, 'key');
        return key ? [[key, attribute(m, 'value') ?? '']] : [];
      }),
    ),
  };
  if (core) info.coreModule = withoutUndefined({ packageRoot: attribute(core, 'packageroot'), manager: attribute(core, 'manager') });
  if (web) info.webModule = withoutUndefined({ webRoot: attribute(web, 'webroot') });
  return info;
}

export function areaOf(layout: HybrisLayout, dir: string): ExtensionArea {
  const isInside = (parent: string) => dir.startsWith(parent + path.sep);
  if (isInside(path.join(layout.binDir, 'platform', 'ext'))) return 'platform';
  if (isInside(path.join(layout.binDir, 'modules'))) return 'modules';
  if (isInside(layout.customDir)) return 'custom';
  return 'other';
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
