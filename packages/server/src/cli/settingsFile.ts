// VS Code's settings as files hold them: `.vscode/settings.json` and the `settings` block of a
// `.code-workspace` file, both JSON with comments and trailing commas. For the command line, which
// reads them to check as the editor does.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export class SettingsError extends Error {}

/**
 * Parses JSON with comments (`//`, `/* *\/`) and trailing commas, as VS Code writes its settings.
 * An empty text is an empty object. Throws a SettingsError naming the line of the first thing it
 * can't read.
 */
export function parseJsonc(text: string): unknown {
  let i = 0;
  const fail = (what: string): never => {
    const line = text.slice(0, i).split('\n').length;
    throw new SettingsError(`line ${line}: ${what}`);
  };
  const blank = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i]!)) i++;
      if (text.startsWith('//', i)) {
        while (i < text.length && text[i] !== '\n') i++;
      } else if (text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i + 2);
        if (end < 0) fail('a comment that is not closed');
        i = end + 2;
      } else return;
    }
  };
  const value = (): unknown => {
    blank();
    const c = text[i];
    if (c === '{') {
      i++;
      const object: Record<string, unknown> = {};
      for (;;) {
        blank();
        if (text[i] === '}') {
          i++;
          return object;
        }
        if (text[i] !== '"') fail('a key in quotes or } expected');
        const key = string();
        blank();
        if (text[i] !== ':') fail(`: expected after "${key}"`);
        i++;
        object[key] = value();
        blank();
        if (text[i] === ',') i++;
        else if (text[i] !== '}') fail(', or } expected');
      }
    }
    if (c === '[') {
      i++;
      const array: unknown[] = [];
      for (;;) {
        blank();
        if (text[i] === ']') {
          i++;
          return array;
        }
        array.push(value());
        blank();
        if (text[i] === ',') i++;
        else if (text[i] !== ']') fail(', or ] expected');
      }
    }
    if (c === '"') return string();
    const literal = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 64));
    if (!literal) fail(c === undefined ? 'the text ends too soon' : `unexpected ${JSON.stringify(c)}`);
    i += literal![0].length;
    return JSON.parse(literal![0]);
  };
  const string = (): string => {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
    if (text[i] !== '"') fail('a string that is not closed');
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      return fail('a string with a wrong escape');
    }
  };
  blank();
  if (i >= text.length) return {};
  const result = value();
  blank();
  if (i < text.length) fail(`unexpected ${JSON.stringify(text[i])} after the end`);
  return result;
}

/**
 * Settings as VS Code gives them to the extension: dotted keys (`"hybris.checks.scope": …`) and
 * objects (`"hybris.checks": { "scope": … }`) both become nested objects. Language blocks
 * (`"[impex]": …`) are left out.
 */
export function nestSettings(flat: Record<string, unknown>, into: Record<string, unknown> = {}): Record<string, unknown> {
  for (const [key, value] of Object.entries(flat)) {
    if (key.startsWith('[')) continue;
    const parts = key.split('.');
    let target = into;
    for (const part of parts.slice(0, -1)) {
      const next = target[part];
      if (!isRecord(next)) target[part] = {};
      target = target[part] as Record<string, unknown>;
    }
    const last = parts[parts.length - 1]!;
    if (isRecord(value)) {
      if (!isRecord(target[last])) target[last] = {};
      nestSettings(value, target[last] as Record<string, unknown>);
    } else target[last] = value;
  }
  return into;
}

export interface SettingsRead {
  /** Nested, the folder's file over the workspace file's. */
  settings: Record<string, unknown>;
  /** The files read, in order. */
  files: string[];
}

/**
 * The settings of `folder/.vscode/settings.json`, over those of the `settings` block of a
 * `.code-workspace` file if one is named. A file that isn't there counts as empty; one that can't
 * be read throws a SettingsError naming it.
 */
export function readSettings(folder: string, workspaceFile?: string): SettingsRead {
  const settings: Record<string, unknown> = {};
  const files: string[] = [];
  const read = (file: string, pick: (parsed: unknown) => unknown, required: boolean) => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (!required && (error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new SettingsError(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    let parsed: unknown;
    try {
      parsed = parseJsonc(text);
    } catch (error) {
      throw new SettingsError(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
    const picked = pick(parsed);
    if (picked === undefined) return;
    if (!isRecord(picked)) throw new SettingsError(`${file}: the settings are not an object`);
    nestSettings(picked, settings);
    files.push(file);
  };
  if (workspaceFile) read(workspaceFile, (parsed) => (isRecord(parsed) ? parsed.settings : undefined), true);
  read(path.join(folder, '.vscode', 'settings.json'), (parsed) => parsed, false);
  return { settings, files };
}

/** The value at a dotted path of nested settings. */
export function settingAt(settings: Record<string, unknown>, key: string): unknown {
  let value: unknown = settings;
  for (const part of key.split('.')) value = isRecord(value) ? value[part] : undefined;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
