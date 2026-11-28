// The type localization files of a project (`resources/localization/*-locales_*.properties` of
// the loaded extensions): each file read once and kept until it changes, an open one from the
// editor. The index over all of them (about 2,000 files and 230,000 keys with SAP's) is read in
// the background after loading (`warmInBackground`); a request that needs it before builds it.
import path from 'node:path';
import {
  localizationDir,
  localizationFileRef,
  localizationFilesOf,
  LocalizationIndex,
  parseLocalizationFile,
  readText,
  type LocalizationFile,
  type LocalizationFileRef,
  type ProjectModel,
} from '@vscode-hybris/core';

export class LocalizationFiles {
  private refs?: LocalizationFileRef[];
  private readonly onDisk = new Map<string, LocalizationFile>();
  private built?: LocalizationIndex;
  /** Every file was read once (by warmInBackground or a request). */
  warmed = false;
  /** How long the last full read took, in ms. */
  lastReadMs = 0;

  constructor(
    private readonly model: ProjectModel,
    private readonly openText: (file: string) => string | undefined,
  ) {}

  /** The files of the loaded extensions, in load order. */
  files(): LocalizationFileRef[] {
    return (this.refs ??= localizationFilesOf(this.model.extensions));
  }

  /** What a file is, when it's one (on disk or not): by its folder and name. */
  refOf(file: string): LocalizationFileRef | undefined {
    if (!file.endsWith('.properties') || path.basename(path.dirname(file)) !== 'localization') return undefined;
    const dir = path.dirname(file);
    const extension = this.model.extensions.find((e) => localizationDir(e.dir) === dir);
    return extension && localizationFileRef(file, extension);
  }

  /** A file as it is now: from the editor if open. */
  file(ref: LocalizationFileRef): LocalizationFile {
    const open = this.openText(ref.file);
    if (open !== undefined) return parseLocalizationFile(ref, open);
    let parsed = this.onDisk.get(ref.file);
    if (!parsed) {
      let text = '';
      try {
        text = readText(ref.file);
      } catch {
        // Gone meanwhile: no keys.
      }
      parsed = parseLocalizationFile(ref, text);
      this.onDisk.set(ref.file, parsed);
    }
    return parsed;
  }

  /** Every file's keys, by what they name. */
  index(): LocalizationIndex {
    if (!this.built) {
      const started = performance.now();
      this.built = new LocalizationIndex(this.files().map((ref) => this.file(ref)));
      if (!this.warmed) this.lastReadMs = Math.round(performance.now() - started);
      this.warmed = true;
    }
    return this.built;
  }

  /** A file changed, came or went on disk. Returns whether it's one of them. */
  changed(file: string, change: 'created' | 'changed' | 'deleted'): boolean {
    if (!this.refOf(file)) return false;
    this.onDisk.delete(file);
    if (change !== 'changed') this.refs = undefined;
    this.built = undefined;
    return true;
  }

  /** An open file was edited (or closed): the index is built again when next asked for. */
  edited(file: string): void {
    if (this.refOf(file)) this.built = undefined;
  }

  /** Reads every file, giving way to other work every few dozen milliseconds, then builds the index. */
  async warmInBackground(sliceMs = 40): Promise<void> {
    const started = performance.now();
    let slice = performance.now();
    for (const ref of this.files()) {
      this.file(ref);
      if (performance.now() - slice >= sliceMs) {
        await new Promise((resolve) => setImmediate(resolve));
        slice = performance.now();
      }
    }
    this.index();
    this.lastReadMs = Math.round(performance.now() - started);
  }
}
