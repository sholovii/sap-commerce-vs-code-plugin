// Checks of configuration properties: a key defined twice in one file (the later one wins, so the
// earlier one does nothing), and a key read without a default that no properties file defines.
// The second is information only: environment variables and the cloud's own configuration can't
// be seen from the files. It's off while the platform isn't on disk (its keys are unknown then).
import type { Location, Range } from '../text';
import { setByPlatform, type PropertyIndex, type PropertySource } from './propertyIndex';

export type PropertyProblemCode = 'duplicate-key' | 'unknown-key';

export interface PropertyProblem {
  code: PropertyProblemCode;
  severity: 'warning' | 'info';
  message: string;
  location: Location;
}

/** A read of a key: in Java or Spring XML. */
export interface PropertyRead {
  file: string;
  key: string;
  range: Range;
  hasDefault: boolean;
  /** The constant the key is read through. */
  constant?: string;
}

/** Keys defined twice in the files `isOwn` accepts: reported on each definition a later one in the same file replaces. */
export function checkPropertyFiles(index: PropertyIndex, isOwn: (source: PropertySource) => boolean): PropertyProblem[] {
  const problems: PropertyProblem[] = [];
  for (const source of index.sources) {
    if (!isOwn(source)) continue;
    const definitions = index.definitionsIn(source.file);
    const last = new Map<string, number>();
    definitions.forEach((d, i) => last.set(d.key, i));
    definitions.forEach((d, i) => {
      const later = definitions[last.get(d.key)!]!;
      if (last.get(d.key) === i) return;
      problems.push({
        code: 'duplicate-key',
        severity: 'warning',
        message: `${d.key} is defined again on line ${later.keyRange.start.line + 1} of this file, which wins.`,
        location: { file: source.file, range: d.keyRange },
      });
    });
  }
  return problems;
}

/** Reads without a default of keys no file defines. */
export function checkPropertyReads(index: PropertyIndex, reads: Iterable<PropertyRead>, platformInstalled: boolean): PropertyProblem[] {
  if (!platformInstalled) return [];
  const problems: PropertyProblem[] = [];
  for (const read of reads) {
    if (read.hasDefault || index.has(read.key) || setByPlatform(read.key)) continue;
    problems.push({
      code: 'unknown-key',
      severity: 'info',
      message: `${read.key}${read.constant ? ` (${read.constant})` : ''} is defined in no properties file the platform reads, and is read without a default. It may come from an environment variable or the cloud's configuration.`,
      location: { file: read.file, range: read.range },
    });
  }
  return problems;
}
