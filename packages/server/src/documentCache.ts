// What the open documents parse to, kept by URI while the text stays the same: one cache for every
// kind of file. A parse is keyed by its function, so each must be one function kept at module level.

export type Parse<T> = (text: string, file: string) => T;

export class DocumentCache {
  private readonly entries = new Map<string, { text: string; parsed: Map<Parse<unknown>, unknown> }>();

  /** What `parse` makes of the document's text (`file` is the file it stands for, or ''). */
  get<T>(uri: string, text: string, file: string, parse: Parse<T>): T {
    let entry = this.entries.get(uri);
    if (entry?.text !== text) {
      entry = { text, parsed: new Map() };
      this.entries.set(uri, entry);
    }
    if (entry.parsed.has(parse)) return entry.parsed.get(parse) as T;
    const parsed = parse(text, file);
    entry.parsed.set(parse, parsed);
    return parsed;
  }

  forget(uri: string): void {
    this.entries.delete(uri);
  }
}
