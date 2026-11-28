// The Backoffice's widget tree as the files make it: which widgets files are read and in what
// order, where each widget id is declared, the widget, action and editor definitions on disk and
// in jars, and the checks of the own widgets files.
//
// Read in the Backoffice's class files (see backofficeWidgets.ts): the main file is the
// `backoffice` extension's `resources/backoffice-widgets.xml` (its property
// `backoffice.cockpitng.widgetConfig.filename`); each loaded extension with
// `<meta key="backoffice-module" value="true"/>` adds `resources/<ext>-backoffice-widgets.xml`
// (a classpath resource), in the platform's build order. Definitions are every
// `cockpitng/widgets/**/definition.xml` on the Backoffice's classpath (its WEB-INF/lib jars) and
// every `definition.xml` of a module's `<ext>_bof.jar`, which the build makes from the module's
// `backoffice/resources`; the code is the root element's `id`, sockets come from `<sockets>` and
// from the definition named in `extends`.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ProjectModel } from '../project/discovery';
import type { LineIndex, Location } from '../text';
import type { ComponentDefinition, WidgetDeclaration, WidgetSlot, WidgetSocketDeclaration, WidgetsFile, WidgetValue } from './backofficeWidgets';

/** The Backoffice's own extension. */
export const BACKOFFICE_EXTENSION = 'backoffice';
/** The prefix of the stub widget the Backoffice makes for an action or editor definition with sockets. */
export const STUB_PREFIX = 'STUB_';

export interface WidgetsSource {
  file: string;
  extension: string;
  /** main: the Backoffice's own file; module: a module's `<ext>-backoffice-widgets.xml`; import: a file one of them imports. */
  role: 'main' | 'module' | 'import';
  /** For an import: the file that imports it. */
  importedFrom?: string;
}

export interface IndexedWidgetsFile {
  source: WidgetsSource;
  parsed: WidgetsFile;
  lines: LineIndex;
}

export interface IndexedDefinition {
  /** A file, or `<jar>!/<entry>`. */
  file: string;
  definition: ComponentDefinition;
  lines: LineIndex;
}

const resourcesOf = (dir: string) => path.join(dir, 'resources');

/** The Backoffice's own widgets file and each module's, in the order the Backoffice reads them; files that exist only. */
export function widgetsFilesOf(model: ProjectModel, exists: (file: string) => boolean = existsSync): WidgetsSource[] {
  const sources: WidgetsSource[] = [];
  const backoffice = model.extensions.find((e) => e.name === BACKOFFICE_EXTENSION);
  if (backoffice) {
    const file = path.join(resourcesOf(backoffice.dir), 'backoffice-widgets.xml');
    if (exists(file)) sources.push({ file, extension: backoffice.name, role: 'main' });
  }
  for (const e of model.extensions) {
    if (e.meta['backoffice-module'] !== 'true') continue;
    const file = path.join(resourcesOf(e.dir), `${e.name}-backoffice-widgets.xml`);
    if (exists(file)) sources.push({ file, extension: e.name, role: 'module' });
  }
  return sources;
}

/**
 * The file an `<import resource>` names: a classpath path, relative to the importing file's
 * folder (or from the classpath's root with a leading `/`). Looked for in the importing
 * extension's resources first, then in every loaded extension's.
 */
export function resolveWidgetsImport(model: ProjectModel, importer: WidgetsSource, resource: string, exists: (file: string) => boolean = existsSync): string | undefined {
  const own = model.extensions.find((e) => e.name === importer.extension);
  const ownRoot = own ? resourcesOf(own.dir) : path.dirname(importer.file);
  const relativeDir = path.relative(ownRoot, path.dirname(importer.file)).split(path.sep).join('/');
  const inClasspath = resource.startsWith('/') ? resource.slice(1) : path.posix.join(relativeDir.startsWith('..') ? '' : relativeDir, resource);
  const normalized = path.posix.normalize(inClasspath);
  if (normalized.startsWith('..')) return undefined;
  const roots = [ownRoot, ...model.extensions.map((e) => resourcesOf(e.dir)).filter((r) => r !== ownRoot)];
  for (const root of roots) {
    const file = path.join(root, ...normalized.split('/'));
    if (exists(file)) return file;
  }
  return undefined;
}

/**
 * Every widgets file the Backoffice reads, parsed: the main file and the modules' in order, then
 * the files they import (each once), as the Backoffice applies the imports after the modules.
 */
export function collectWidgetsFiles(
  model: ProjectModel,
  read: (source: WidgetsSource) => { parsed: WidgetsFile; lines: LineIndex } | undefined,
  exists: (file: string) => boolean = existsSync,
): IndexedWidgetsFile[] {
  const result: IndexedWidgetsFile[] = [];
  const seen = new Set<string>();
  const pending: WidgetsSource[] = widgetsFilesOf(model, exists);
  for (const source of pending) seen.add(source.file);
  for (let i = 0; i < pending.length; i++) {
    const source = pending[i]!;
    const read_ = read(source);
    if (!read_) continue;
    result.push({ source, ...read_ });
    for (const resource of read_.parsed.imports) {
      const file = resolveWidgetsImport(model, source, resource.value, exists);
      if (!file || seen.has(file)) continue;
      seen.add(file);
      pending.push({ file, extension: source.extension, role: 'import', importedFrom: source.file });
    }
  }
  return result;
}

/**
 * The definitions on disk: every `definition.xml` under a loaded extension's `backoffice/resources`
 * (a module's, which the build puts into its `_bof.jar`) and `resources/cockpitng` (on the
 * classpath as it is: the Backoffice's own actions and editors are there).
 */
export function definitionFilesOnDisk(model: ProjectModel): string[] {
  const files: string[] = [];
  for (const e of model.extensions) {
    const pending = [path.join(e.dir, 'backoffice', 'resources'), path.join(resourcesOf(e.dir), 'cockpitng')];
    for (let dir = pending.pop(); dir; dir = pending.pop()) {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (entry.isDirectory()) pending.push(path.join(dir, entry.name));
        else if (entry.name === 'definition.xml') files.push(path.join(dir, entry.name));
      }
    }
  }
  return files.sort();
}

/**
 * The definitions in jars, by jar: `cockpitng/**\/definition.xml` of any jar, and every
 * `definition.xml` of a module's `resources/backoffice/<ext>_bof.jar`.
 */
export function definitionEntriesInJars(xmlEntries: Iterable<readonly [string, string]>): Map<string, string[]> {
  const byJar = new Map<string, string[]>();
  for (const [jar, entry] of xmlEntries) {
    if (!/(^|\/)definition\.xml$/.test(entry)) continue;
    if (!jar.endsWith('_bof.jar') && !entry.startsWith('cockpitng/')) continue;
    byJar.set(jar, [...(byJar.get(jar) ?? []), entry]);
  }
  return byJar;
}

/** The extension folder a definition comes from: `<ext>/backoffice/resources/…` on disk, `<ext>/resources/backoffice/<ext>_bof.jar!/…` built. */
function moduleDirOf(file: string): string | undefined {
  const built = /^(.*)[\\/]resources[\\/]backoffice[\\/][^\\/]+_bof\.jar!\//.exec(file);
  if (built) return built[1];
  const source = /^(.*)[\\/]backoffice[\\/]resources[\\/]/.exec(file);
  return source?.[1];
}

/**
 * The definitions without the copies a build put into a module's `_bof.jar` of the ones in its
 * `backoffice/resources`: the files on disk are what the project edits.
 */
export function withoutBuiltCopies(definitions: readonly IndexedDefinition[]): IndexedDefinition[] {
  const key = (d: IndexedDefinition) => `${moduleDirOf(d.file) ?? ''}\n${d.definition.id?.value ?? `extends ${d.definition.extends?.value ?? ''}`}`;
  const onDisk = new Set(definitions.filter((d) => !d.file.includes('.jar!/') && moduleDirOf(d.file)).map(key));
  return definitions.filter((d) => !d.file.includes('_bof.jar!/') || !onDisk.has(key(d)));
}

/** A socket a widget has, and where it's declared. */
export interface WidgetSocket {
  direction: 'input' | 'output';
  id: string;
  type?: string;
  /** The definition or widgets file that declares it. */
  file: string;
  lines: LineIndex;
  span: WidgetValue;
  /** virtual: a widget's virtual-sockets; otherwise from the definition (or one it extends). */
  virtual: boolean;
}

export interface WidgetDeclarationAt {
  file: IndexedWidgetsFile;
  widget: WidgetDeclaration;
}

export interface WidgetReferenceAt {
  file: IndexedWidgetsFile;
  slot: Extract<WidgetSlot, { kind: 'widget' }>;
}

export class WidgetIndex {
  private readonly byId = new Map<string, WidgetDeclarationAt[]>();
  /** A module's top-level widgets, which the Backoffice leaves out. */
  private readonly ignoredById = new Map<string, WidgetDeclarationAt[]>();
  private readonly definitionsByCode = new Map<string, IndexedDefinition[]>();
  /** Definitions without an id, by the code they extend. */
  private readonly extendingByCode = new Map<string, IndexedDefinition[]>();

  /**
   * @param complete the Backoffice's own widgets file was read: an id no file declares is unknown.
   * @param definitionsInJars the jars' definitions were read: a `STUB_` id and a definition's sockets can be told.
   */
  constructor(
    readonly files: readonly IndexedWidgetsFile[],
    readonly definitions: readonly IndexedDefinition[],
    readonly complete: boolean,
    readonly definitionsInJars: boolean,
  ) {
    for (const file of files) {
      for (const widget of file.parsed.widgets) {
        // A module's own top-level widgets aren't taken by the Backoffice (only what extensions add).
        const map = file.source.role === 'module' && !widget.inExtension ? this.ignoredById : this.byId;
        const list = map.get(widget.id.value);
        if (list) list.push({ file, widget });
        else map.set(widget.id.value, [{ file, widget }]);
      }
    }
    for (const d of definitions) {
      const code = d.definition.id?.value;
      const target = code ? this.definitionsByCode : this.extendingByCode;
      const key = code ?? d.definition.extends?.value;
      if (!key) continue;
      target.set(key, [...(target.get(key) ?? []), d]);
    }
  }

  /** Where a widget id is declared (a module's ignored top-level widgets left out). */
  declarations(id: string): WidgetDeclarationAt[] {
    return this.byId.get(id) ?? [];
  }

  /** Widgets declared at the top level of a module's file (and inside them), which the Backoffice doesn't take. */
  ignoredDeclarations(id: string): WidgetDeclarationAt[] {
    return this.ignoredById.get(id) ?? [];
  }

  /** Every declared id, for completion. */
  ids(): string[] {
    return [...this.byId.keys()];
  }

  /** The definitions with a code, and those that extend it without one of their own. */
  definitionsOf(code: string): { own: IndexedDefinition[]; extending: IndexedDefinition[] } {
    return { own: this.definitionsByCode.get(code) ?? [], extending: this.extendingByCode.get(code) ?? [] };
  }

  /** Every definition code, for completion. */
  definitionCodes(): string[] {
    return [...this.definitionsByCode.keys()];
  }

  /** The action or editor definition a `STUB_<code>` id stands for. */
  stubDefinition(id: string): IndexedDefinition | undefined {
    if (!id.startsWith(STUB_PREFIX)) return undefined;
    return (this.definitionsByCode.get(id.slice(STUB_PREFIX.length)) ?? []).find((d) => d.definition.kind !== 'widget');
  }

  /** Stub ids of the action and editor definitions with sockets, for completion. */
  stubIds(): string[] {
    const ids: string[] = [];
    for (const [code, list] of this.definitionsByCode) {
      if (list.some((d) => d.definition.kind !== 'widget' && d.definition.sockets.length)) ids.push(`${STUB_PREFIX}${code}`);
    }
    return ids;
  }

  /** Whether an id names a widget: undefined when that can't be told from the files. */
  knows(id: string): boolean | undefined {
    if (this.byId.has(id)) return true;
    if (id.startsWith(STUB_PREFIX)) return this.definitionsInJars ? Boolean(this.stubDefinition(id)) : undefined;
    // A parameter of an import template, filled in when imported.
    if (id.includes('${')) return undefined;
    return this.complete ? false : undefined;
  }

  /** Where each id is named: connections, extensions, removes and moves, in every file. */
  references(id: string): WidgetReferenceAt[] {
    const found: WidgetReferenceAt[] = [];
    for (const file of this.files) {
      for (const slot of file.parsed.slots) if (slot.kind === 'widget' && slot.role !== 'declaration' && slot.value === id) found.push({ file, slot });
    }
    return found;
  }

  /**
   * The sockets of a widget: of its definition and the ones it extends, and its virtual sockets
   * (its own and those extensions add). `complete` is false when a definition on the way isn't
   * known, or the jars' definitions aren't read yet.
   */
  socketsOf(id: string): { sockets: WidgetSocket[]; complete: boolean } {
    const sockets: WidgetSocket[] = [];
    let complete = this.definitionsInJars;
    const addDefinitionChain = (code: string | undefined) => {
      const seen = new Set<string>();
      for (let current = code; current && !seen.has(current); ) {
        seen.add(current);
        const { own, extending } = this.definitionsOf(current);
        const definition = own[0];
        if (!definition) {
          complete = false;
          return;
        }
        for (const d of [definition, ...extending]) {
          for (const s of d.definition.sockets) sockets.push({ direction: s.direction, id: s.id.value, ...(s.type ? { type: s.type } : {}), file: d.file, lines: d.lines, span: s.id, virtual: false });
        }
        current = definition.definition.extends?.value;
      }
    };
    const stub = this.stubDefinition(id);
    if (stub) {
      addDefinitionChain(stub.definition.id?.value);
      return { sockets, complete };
    }
    const declarations = this.declarations(id);
    if (!declarations.length) return { sockets, complete: false };
    const virtual = (file: IndexedWidgetsFile, list: readonly WidgetSocketDeclaration[]) => {
      for (const s of list) sockets.push({ direction: s.direction, id: s.id.value, ...(s.type ? { type: s.type } : {}), file: file.source.file, lines: file.lines, span: s.id, virtual: true });
    };
    for (const { file, widget } of declarations) virtual(file, widget.sockets);
    for (const file of this.files) for (const extension of file.parsed.extensions) if (extension.widgetId.value === id) virtual(file, extension.sockets);
    const definition = declarations[0]!.widget.definition?.value;
    if (definition) addDefinitionChain(definition);
    else complete = false;
    return { sockets, complete };
  }

  /** A location in an indexed file. */
  static location(file: string, lines: LineIndex, span: { start: number; end: number }): Location {
    return { file, range: lines.range(span) };
  }
}

export type WidgetProblemCode = 'unknown-widget' | 'duplicate-widget';

export interface WidgetProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: WidgetProblemCode;
  message: string;
  location: Location;
}

/**
 * The problems of a widgets file: an id no file declares (a connection's source or target, an
 * extended widget), only while the Backoffice's own file could be read; an id declared twice in
 * the file. Socket names aren't checked: on SAP's own files a check of them reports sockets the
 * definitions don't declare but the running Backoffice has (see plan.md, 19.11).
 */
export function checkWidgetsFile(file: IndexedWidgetsFile, index: WidgetIndex): WidgetProblem[] {
  const problems: WidgetProblem[] = [];
  const at = (span: { start: number; end: number }): Location => WidgetIndex.location(file.source.file, file.lines, span);
  for (const slot of file.parsed.slots) {
    if (slot.kind !== 'widget' || (slot.role !== 'source' && slot.role !== 'target' && slot.role !== 'extension') || !slot.value) continue;
    if (index.knows(slot.value) !== false) continue;
    const ignored = index.ignoredDeclarations(slot.value)[0];
    const message = ignored
      ? `Widget "${slot.value}" is declared only in ${path.basename(ignored.file.source.file)} outside a widget-extension, which the Backoffice doesn't take from a module's file`
      : slot.role === 'extension'
        ? `No Backoffice widgets file declares a widget "${slot.value}": the Backoffice logs an error and leaves this extension out`
        : slot.value.startsWith(STUB_PREFIX)
          ? `No action or editor definition "${slot.value.slice(STUB_PREFIX.length)}" has sockets for a stub widget: the Backoffice drops this connection without a message`
          : `No Backoffice widgets file declares a widget "${slot.value}": the Backoffice drops this connection without a message`;
    problems.push({ severity: 'warning', code: 'unknown-widget', message, location: at(slot) });
  }
  const first = new Map<string, WidgetDeclaration>();
  for (const widget of file.parsed.widgets) {
    const earlier = first.get(widget.id.value);
    if (!earlier) {
      first.set(widget.id.value, widget);
      continue;
    }
    const line = file.lines.positionAt(earlier.id.start).line + 1;
    problems.push({
      severity: 'warning',
      code: 'duplicate-widget',
      message: `Widget "${widget.id.value}" is declared twice in this file (first on line ${line}): connections and extensions reach only the first, as the Backoffice looks widgets up by id`,
      location: at(widget.id),
    });
  }
  return problems;
}
