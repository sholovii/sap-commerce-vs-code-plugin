// Backoffice widgets files on HYBRIS_SMOKE_PROJECT (or the shop fixture): which files the
// Backoffice reads, how many widgets, extensions and connections the own ones and SAP's have,
// every own connection and extension with where its ids resolve, and the checks on the own files
// and (as a false-positive check) on SAP's. SOCKETS=1 also runs the socket check. Timings of
// reading the files and the definitions in jars, three runs each.
import path from 'node:path';
import { describe, it } from 'vitest';
import {
  checkWidgetsFile,
  collectWidgetsFiles,
  definitionEntriesInJars,
  definitionFilesOnDisk,
  discoverProject,
  findLayoutsInFolder,
  forEachJarFile,
  jarEntryPath,
  jarListing,
  JarContents,
  LineIndex,
  parseComponentDefinition,
  parseWidgetsXml,
  projectJars,
  readJarEntries,
  readText,
  STUB_PREFIX,
  WidgetIndex,
  withoutBuiltCopies,
  type IndexedDefinition,
  type IndexedWidgetsFile,
  type Location,
  type ProjectModel,
} from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 5);
const SOCKETS = process.env.SOCKETS === '1';

function readFiles(model: ProjectModel): IndexedWidgetsFile[] {
  return collectWidgetsFiles(model, (source) => {
    let text: string;
    try {
      text = readText(source.file);
    } catch {
      return undefined;
    }
    const parsed = parseWidgetsXml(text);
    return parsed && { parsed, lines: new LineIndex(text) };
  });
}

function readDefinitions(model: ProjectModel, jars: JarContents): IndexedDefinition[] {
  const result: IndexedDefinition[] = [];
  for (const file of definitionFilesOnDisk(model)) {
    const text = readText(file);
    const definition = parseComponentDefinition(text);
    if (definition) result.push({ file, definition, lines: new LineIndex(text) });
  }
  for (const [jar, entries] of definitionEntriesInJars(jars.allXml())) {
    const wanted = new Set(entries);
    forEachJarFile(jar, readJarEntries(jar).filter((e) => wanted.has(e.name)), (name, data) => {
      const text = data.toString('utf8');
      const definition = parseComponentDefinition(text);
      if (definition) result.push({ file: jarEntryPath(jar, name), definition, lines: new LineIndex(text) });
    });
  }
  return withoutBuiltCopies(result);
}

/** What a check of socket names would report (not offered: see the Outcome of 19.11). */
function socketMisses(file: IndexedWidgetsFile, index: WidgetIndex): { code: string; message: string; location: Location }[] {
  const misses: { code: string; message: string; location: Location }[] = [];
  for (const c of file.parsed.connections) {
    if (c.removal) continue;
    for (const [widget, socket, direction] of [
      [c.source, c.output, 'output'],
      [c.target, c.input, 'input'],
    ] as const) {
      if (!widget?.value || !socket?.value || index.knows(widget.value) !== true) continue;
      const { sockets, complete } = index.socketsOf(widget.value);
      if (complete && !sockets.some((s) => s.direction === direction && s.id === socket.value)) {
        misses.push({ code: 'unknown-socket', message: `Widget "${widget.value}" has no ${direction} socket "${socket.value}"`, location: WidgetIndex.location(file.source.file, file.lines, socket) });
      }
    }
  }
  return misses;
}

const timed = <T>(run: () => T): { value: T; ms: number } => {
  const started = performance.now();
  const value = run();
  return { value, ms: Math.round((performance.now() - started) * 10) / 10 };
};

describe(`Backoffice widgets on ${project}`, () => {
  it('counts, resolves and checks', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const jars = new JarContents(projectJars(model).map((jar) => [jar, jarListing(jar)] as const));
      const filesRuns = [0, 1, 2].map(() => timed(() => readFiles(model)));
      const definitionRuns = [0, 1, 2].map(() => timed(() => readDefinitions(model, jars)));
      const files = filesRuns[0]!.value;
      const definitions = definitionRuns[0]!.value;
      const indexRuns = [0, 1, 2].map(() => timed(() => new WidgetIndex(files, definitions, files.some((f) => f.source.role === 'main'), true)));
      const index = indexRuns[0]!.value;
      const rel = (file: string) => path.relative(layout.hybrisDir, file);
      const lines = ['', `Backoffice widgets on ${layout.hybrisDir}`];
      lines.push(
        `  read the widgets files ${filesRuns.map((r) => r.ms).join(' / ')} ms; the definitions (on disk and in jars) ${definitionRuns.map((r) => r.ms).join(' / ')} ms; the index ${indexRuns.map((r) => r.ms).join(' / ')} ms`,
      );
      const onDisk = definitions.filter((d) => !d.file.includes('.jar!/')).length;
      lines.push(`  ${definitions.length} definitions (${onDisk} on disk, ${definitions.length - onDisk} in jars): ${['widget', 'action', 'editor'].map((k) => `${definitions.filter((d) => d.definition.kind === k).length} ${k}`).join(', ')}, ${definitions.filter((d) => !d.definition.id).length} without an id`);
      const modules = model.extensions.filter((e) => e.meta['backoffice-module'] === 'true');
      lines.push(`  ${modules.length} loaded Backoffice modules (${modules.filter((m) => own.has(m.name)).length} own); main file: ${files.some((f) => f.source.role === 'main') ? 'read' : 'not found'}`);
      for (const area of ['own', 'sap'] as const) {
        const list = files.filter((f) => own.has(f.source.extension) === (area === 'own'));
        const count = (pick: (f: IndexedWidgetsFile) => number) => list.reduce((n, f) => n + pick(f), 0);
        lines.push(
          `  ${area}: ${list.length} files (${list.filter((f) => f.source.role === 'import').length} imported), ${count((f) => f.parsed.widgets.length)} widgets, ${count((f) => f.parsed.extensions.length)} extensions, ` +
            `${count((f) => f.parsed.connections.filter((c) => !c.removal).length)} connections, ${count((f) => f.parsed.connections.filter((c) => c.removal).length)} connection removals, ${count((f) => f.parsed.imports.length)} imports`,
        );
        const moduleRoots = list.filter((f) => f.source.role === 'module').reduce((n, f) => n + f.parsed.roots.length, 0);
        if (moduleRoots) lines.push(`    ${moduleRoots} top-level widgets in module files (not taken by the Backoffice)`);
      }
      const where = (id: string | undefined): string => {
        if (!id) return '(none)';
        const declared = index.declarations(id);
        if (declared.length) return `${id} → ${declared.map((d) => `${rel(d.file.source.file)}:${d.file.lines.positionAt(d.widget.id.start).line + 1}`).join(', ')}`;
        const stub = index.stubDefinition(id);
        if (stub) return `${id} → stub of ${stub.definition.kind} ${rel(stub.file)}`;
        return `${id} → UNRESOLVED${index.knows(id) === undefined ? ' (can\'t tell)' : ''}`;
      };
      for (const file of files.filter((f) => own.has(f.source.extension))) {
        lines.push(`  ${rel(file.source.file)} (${file.source.role})`);
        for (const e of file.parsed.extensions) lines.push(`    extension ${where(e.widgetId.value)}${e.widgets.length ? `; adds ${e.widgets.map((w) => w.id.value).join(', ')}` : ''}`);
        for (const c of file.parsed.connections) {
          const sockets = (id: string | undefined, socket: string | undefined, direction: 'input' | 'output') => {
            if (!id || !socket) return '';
            const { sockets: known, complete } = index.socketsOf(id);
            const found = known.find((s) => s.direction === direction && s.id === socket);
            return found ? ` [${socket}: ${found.virtual ? 'virtual' : 'definition'}]` : ` [${socket}: ${complete ? 'NOT FOUND' : 'unknown'}]`;
          };
          lines.push(
            `    ${c.removal ? 'removal' : 'connection'} ${where(c.source?.value)}${sockets(c.source?.value, c.output?.value, 'output')}  ⇒  ${where(c.target?.value)}${sockets(c.target?.value, c.input?.value, 'input')}`,
          );
        }
        for (const w of file.parsed.widgets) {
          const defs = w.definition ? index.definitionsOf(w.definition.value) : undefined;
          lines.push(`    widget ${w.id.value}: definition ${w.definition?.value ?? '(none)'} → ${defs?.own.length ? defs.own.map((d) => rel(d.file)).join(', ') : 'NOT FOUND'}`);
        }
      }
      for (const area of ['own', 'sap'] as const) {
        const list = files.filter((f) => own.has(f.source.extension) === (area === 'own'));
        const checked = timed(() => list.flatMap((f) => [...checkWidgetsFile(f, index), ...(SOCKETS ? socketMisses(f, index) : [])]));
        const problems = checked.value;
        lines.push(`  checks on ${area} files: ${problems.length} problems in ${checked.ms} ms`);
        const byCode = new Map<string, typeof problems>();
        for (const p of problems) byCode.set(p.code, [...(byCode.get(p.code) ?? []), p]);
        const unknownIds = new Map<string, number>();
        for (const p of byCode.get('unknown-widget') ?? []) {
          const id = /"([^"]+)"/.exec(p.message)?.[1] ?? '?';
          unknownIds.set(id, (unknownIds.get(id) ?? 0) + 1);
        }
        if (unknownIds.size) lines.push(`    unknown ids (${unknownIds.size}): ${[...unknownIds].map(([id, n]) => `${id} ×${n}`).join(', ')}`);
        for (const [code, ps] of byCode) {
          lines.push(`    ${ps.length} × ${code}`, ...ps.slice(0, area === 'own' ? 1000 : SAMPLES).map((p) => `        ${rel(p.location.file)}:${p.location.range.start.line + 1}: ${p.message}`));
        }
      }
      // Definitions named by widgets that no definition has (navigation only; not a check).
      const missing = new Map<string, number>();
      for (const f of files) for (const w of f.parsed.widgets) if (w.definition && !index.definitionsOf(w.definition.value).own.length) missing.set(w.definition.value, (missing.get(w.definition.value) ?? 0) + 1);
      lines.push(`  widget definitions named but not found: ${missing.size}${missing.size ? `: ${[...missing.keys()].slice(0, SAMPLES).join(', ')}` : ''}`);
      lines.push(`  stub ids: ${index.stubIds().length}; ids: ${index.ids().length}; STUB_ used in ${files.reduce((n, f) => n + f.parsed.slots.filter((s) => s.kind === 'widget' && s.value.startsWith(STUB_PREFIX)).length, 0)} places`);
      console.log(lines.join('\n') + '\n');
    }
  });
});
