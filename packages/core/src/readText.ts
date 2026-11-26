// Reading text files from disk the way VS Code shows them: UTF-8 without a byte order mark.
// Some projects' files start with one (ImpEx files saved by Windows editors); VS Code drops it
// from documents, so offsets into files read here match the editor's.
import { readFileSync } from 'node:fs';

/** A UTF-8 text file without a leading byte order mark. */
export function readText(file: string): string {
  return withoutBom(readFileSync(file, 'utf8'));
}

export function withoutBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
