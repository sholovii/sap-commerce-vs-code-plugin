// Path comparisons that hold on Windows too, where paths are case-insensitive and the same
// drive can be written c: (as VS Code does) or C: (as a configuration file may).
import path from 'node:path';

/** The path with a lower-case drive letter on Windows, as VS Code writes it. */
export function normalizeDrive(file: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' && /^[A-Z]:/.test(file) ? file.charAt(0).toLowerCase() + file.slice(1) : file;
}

/** Whether `file` is inside the folder `parent` (not the folder itself). */
export function isInside(parent: string, file: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return file.startsWith(parent + path.sep);
  const separator = path.win32.sep;
  const p = parent.toLowerCase().replaceAll('/', separator);
  const f = file.toLowerCase().replaceAll('/', separator);
  return f.startsWith(p.endsWith(separator) ? p : p + separator);
}
