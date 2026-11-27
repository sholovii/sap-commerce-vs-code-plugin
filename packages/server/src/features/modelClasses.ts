// The generated Model and enum classes of item types, for the links from items.xml and Java.
import path from 'node:path';
import { LineIndex, parseJavaOutline, readText, type JavaFiles, type TypeInfo } from '@vscode-hybris/core';
import type { Location } from 'vscode-languageserver';
import { toLocation } from '../lsp';

/** Where the getter of an attribute is in its generated Model class. */
export function modelAccessorLocation(project: { java: JavaFiles }, typeCode: string, qualifier: string): Location | undefined {
  const [file] = project.java.findGenerated(`${typeCode}Model`);
  if (!file) return undefined;
  const outline = parseJavaOutline(readText(file));
  const capitalized = qualifier.charAt(0).toUpperCase() + qualifier.slice(1);
  const method = outline.methods.find((m) => m.name === `get${capitalized}` || m.name === `is${capitalized}`);
  return method ? toLocation({ file, range: method.nameRange }) : undefined;
}

/** The generated class of an item type (`<code>Model`) or an enum type (`<code>` in an `enums` package). */
export function modelClassLocation(project: { java: JavaFiles }, type: TypeInfo): Location | undefined {
  const name = type.kind === 'item' ? `${type.code}Model` : type.code;
  const candidates =
    type.kind === 'item'
      ? project.java.findGenerated(name)
      : type.kind === 'enum'
        ? project.java.findGenerated(name).filter((f) => f.includes(`${path.sep}enums${path.sep}`))
        : [];
  const [file] = candidates;
  if (!file) return undefined;
  // Cheaper than an outline: code lenses ask for many of these at once.
  const text = readText(file);
  const match = new RegExp(`\\b(?:class|enum)\\s+(${name})\\b`).exec(text);
  const lines = new LineIndex(text);
  const start = match ? match.index + match[0].length - name.length : 0;
  return toLocation({ file, range: lines.range({ start, end: match ? start + name.length : 0 }) });
}
