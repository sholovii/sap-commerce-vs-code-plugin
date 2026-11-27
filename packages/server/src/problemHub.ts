// The one place problems are sent from. LSP replaces all problems of a file on every send, so
// each source's problems are kept apart, merged per file, and a file is sent only when its merged
// problems differ from what was last sent for it.
import type { Diagnostic } from 'vscode-languageserver';

export interface ProblemHubOptions<S extends string> {
  /** The sources, in the order their problems are listed within a file. */
  sources: readonly S[];
  /** While a source has an entry for a file (even an empty one), the sources it names are left out of that file. */
  hides?: Partial<Record<S, readonly S[]>>;
  send(uri: string, diagnostics: Diagnostic[]): void;
}

export class ProblemHub<S extends string> {
  /** By source, then file: what each source says, an empty list included. */
  private readonly bySource = new Map<S, Map<string, Diagnostic[]>>();
  /** What was last sent for a file, as JSON; a file sent empty is dropped. */
  private readonly sent = new Map<string, string>();

  constructor(private readonly options: ProblemHubOptions<S>) {
    for (const source of options.sources) this.bySource.set(source, new Map());
  }

  /** This source's problems for this file are now these (an empty list still counts as an entry). */
  set(source: S, uri: string, diagnostics: Diagnostic[]): void {
    this.entries(source).set(uri, diagnostics);
    this.publish(uri);
  }

  /** This source says nothing about this file any more. */
  clear(source: S, uri: string): void {
    if (this.entries(source).delete(uri)) this.publish(uri);
  }

  /** This source's problems for every file are now these: the files it no longer names are cleared. */
  replaceAll(source: S, byUri: ReadonlyMap<string, Diagnostic[]>): void {
    const entries = this.entries(source);
    const touched = new Set([...entries.keys(), ...byUri.keys()]);
    entries.clear();
    for (const [uri, diagnostics] of byUri) entries.set(uri, diagnostics);
    for (const uri of touched) this.publish(uri);
  }

  /** Whether this source has an entry for this file. */
  has(source: S, uri: string): boolean {
    return this.entries(source).has(uri);
  }

  /** The files this source has an entry for. */
  files(source: S): string[] {
    return [...this.entries(source).keys()];
  }

  private entries(source: S): Map<string, Diagnostic[]> {
    const entries = this.bySource.get(source);
    if (!entries) throw new Error(`Unknown source of problems: ${source}`);
    return entries;
  }

  /** The file's problems by source in the fixed order, without the hidden sources. */
  private merged(uri: string): Diagnostic[] {
    const hidden = new Set<S>();
    for (const source of this.options.sources) {
      if (this.entries(source).has(uri)) for (const other of this.options.hides?.[source] ?? []) hidden.add(other);
    }
    return this.options.sources.flatMap((source) => (hidden.has(source) ? [] : (this.entries(source).get(uri) ?? [])));
  }

  private publish(uri: string): void {
    const diagnostics = this.merged(uri);
    const last = this.sent.get(uri);
    if (diagnostics.length === 0) {
      // Never sent, or already sent empty: nothing to clear.
      if (last === undefined) return;
      this.sent.delete(uri);
    } else {
      const json = JSON.stringify(diagnostics);
      if (json === last) return;
      this.sent.set(uri, json);
    }
    this.options.send(uri, diagnostics);
  }
}
