// Reads an extension's extensioninfo.xml.
import path from 'node:path';
import { isInside } from '../paths';
import type { HybrisLayout } from './layout';
import type { Problem } from './problems';
import { LineIndex, type Range } from '../text';
import { attribute, childElement, childElements, findAttribute, parseXml } from '../xml';

/** Where an extension lives, which decides whether it's SAP's code or the project's. */
export type ExtensionArea = 'platform' | 'modules' | 'custom' | 'other';

export interface ExtensionInfo {
  name: string;
  dir: string;
  /** The extensioninfo.xml file. */
  file: string;
  area: ExtensionArea;
  /** Names from <requires-extension>, in file order, without duplicates. */
  requires: string[];
  /** Each <requires-extension name> with where its value is. */
  requiresAt: { name: string; range: Range }[];
  /** Where the extension's `name` value is in extensioninfo.xml. */
  nameRange: Range;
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
  const nameAttribute = extension && findAttribute(extension, 'name');
  const name = nameAttribute?.value;
  if (!extension || !nameAttribute || !name) {
    problems.push({ severity: 'warning', code: 'invalid-file', message: 'No <extension name="…"> found', file });
    return undefined;
  }

  const lines = new LineIndex(text);
  const dir = path.dirname(file);
  const core = childElement(extension, 'coremodule');
  const web = childElement(extension, 'webmodule');
  const requiresAt = childElements(extension, 'requires-extension').flatMap((e) => {
    const a = findAttribute(e, 'name');
    return a?.value ? [{ name: a.value, range: lines.range(a.valueRange) }] : [];
  });
  const requires: string[] = [];
  for (const requirement of requiresAt) {
    if (!requires.includes(requirement.name)) requires.push(requirement.name);
    else {
      problems.push({
        severity: 'warning',
        code: 'duplicate-requirement',
        message: `"${requirement.name}" is already required above`,
        file,
        range: requirement.range,
      });
    }
  }
  const info: ExtensionInfo = {
    name,
    dir,
    file,
    area: areaOf(layout, dir),
    requires,
    requiresAt,
    nameRange: lines.range(nameAttribute.valueRange),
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
  const inside = (parent: string) => isInside(parent, dir);
  if (inside(path.join(layout.binDir, 'platform', 'ext'))) return 'platform';
  if (inside(path.join(layout.binDir, 'modules'))) return 'modules';
  if (inside(layout.customDir)) return 'custom';
  return 'other';
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/**
 * Whether SAP wrote the extension, wherever it is: SAP ships some as source to put in
 * bin/custom (the Cloud Hot Folder extensions, for example), under its own package names.
 */
export function isSapExtension(info: Pick<ExtensionInfo, 'coreModule'>): boolean {
  const root = info.coreModule?.packageRoot ?? '';
  return root.startsWith('de.hybris.platform.') || root.startsWith('com.sap.');
}
