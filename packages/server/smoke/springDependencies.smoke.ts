// Counts Spring references in the own extensions' Spring files to what only extensions the file's
// own doesn't require (directly or through others) provide, on HYBRIS_SMOKE_PROJECT (or the shop
// fixture), by sort, with every one listed (LIMIT=n lists n of each sort):
// - ref: a `ref`, `depends-on` or `factory-bean` name (and the other bean-name attributes);
// - parent: a `parent` name;
// - alias: the bean an `<alias>` points to;
// - class: a bean's `class`;
// - override: a bean or alias name the file registers that another extension registers too in
//   the same context, where neither extension requires the other: which one wins follows a load
//   order nothing guarantees. In a web context, the web module's own files come first (web.xml),
//   then the extensions' `additionalWebSpringConfigs` in load order, so only two extensions
//   other than the web module are compared there.
// A name counts as provided by the extensions that register it in the first context of the chain
// (web → core → global) that has it, the jars' XML included; a class by every extension whose
// source folders, class folders or jars hold it (a jar outside every extension, such as the
// platform's lib, counts as provided to all). Never counted: the file's own extension, extensions
// it requires, the platform's extensions (bin/platform/ext, which every extension has), and in a
// web context the web module's own extension (an addon's web files are loaded into the
// storefront's context). "requires it back": a provider requires the file's extension, so adding
// the requirement would make a cycle. "copy": an override whose other definition has the same
// class, parent and property names (or an alias to the same name).
// Read-only: nothing is written anywhere (no disk cache).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { classFolderListing, findLayoutsInFolder, isSapExtension, jarEntryOf, jarListing, JavaFiles, loadOrderProblems, projectClassFolders, projectJars, type LoadedExtension, type Registration, type SpringBean } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { springDiagnosticsByFile } from '../src/features/springChecks';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
/** Lines listed per sort (all by default). */
const LIMIT = Number(process.env.LIMIT ?? Infinity);

type Sort = 'ref' | 'parent' | 'alias' | 'class' | 'override (core)' | 'override (web)';

interface Finding {
  sort: Sort;
  file: string;
  line: number;
  extension: string;
  name: string;
  providers: string[];
  contexts: string[];
  /** A provider requires the file's extension: requiring it back would make a cycle. */
  reverse: boolean;
  /** For an override: the other definitions are the same as this one. */
  copy?: boolean;
}

const shape = (bean: SpringBean | undefined) => (bean ? `${bean.className ?? ''}|${bean.parent ?? ''}|${(bean.properties ?? []).map((p) => p.name).sort().join(',')}` : undefined);

describe(`Spring references to extensions that aren't required in ${project}`, () => {
  it('counts them', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      const started = performance.now();
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const model = p.model;
      const spring = p.spring;
      const requires = spring.dependsOn;
      const own = new Set(model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const sapCopies = new Set(model.extensions.filter((e) => own.has(e.name) && isSapExtension(e)).map((e) => e.name));
      const byName = new Map(model.extensions.map((e) => [e.name, e]));
      const dirs = [...model.extensions].sort((a, b) => b.dir.length - a.dir.length);
      const extensionAt = (file: string): LoadedExtension | undefined => dirs.find((e) => file === e.dir || file.startsWith(e.dir + path.sep));

      // Every place of every class: jars and class folders, then source folders.
      const classPlaces = new Map<string, Set<string>>();
      const note = (className: string, place: string) => {
        const set = classPlaces.get(className) ?? new Set<string>();
        set.add(place);
        classPlaces.set(className, set);
      };
      for (const jar of projectJars(model)) {
        try {
          for (const c of jarListing(jar).classes) note(c, jar);
        } catch {
          // An unreadable jar: its classes are unknown.
        }
      }
      for (const folder of projectClassFolders(model)) for (const c of classFolderListing(folder).classes) note(c, folder);
      const java = new JavaFiles(model);
      const providersOfClass = (className: string): string[] | undefined => {
        const outer = className.replace(/\$.*$/, '');
        const candidates = [className, outer];
        // A nested class written with dots.
        const parts = outer.split('.');
        for (let i = parts.length - 1; i > 1 && /^[A-Z]/.test(parts[i]!) && /^[A-Z]/.test(parts[i - 1]!); i--) candidates.push(parts.slice(0, i).join('.'));
        const result = new Set<string>();
        for (const candidate of candidates) {
          for (const place of classPlaces.get(candidate) ?? []) result.add(extensionAt(place)?.name ?? '(platform lib)');
          const relative = `${candidate.split('.').join(path.sep)}.java`;
          for (const root of java.roots) if (existsSync(path.join(root.dir, relative))) result.add(root.extension ?? '(generated)');
          if (result.size) break;
        }
        return result.size ? [...result] : undefined;
      };

      const fine = (extension: string, provider: string, contextId: string) => {
        if (provider === extension || provider.startsWith('(') || !byName.has(provider) || requires(extension, provider)) return true;
        const context = spring.context(contextId);
        return context?.kind === 'web' && context.extension === provider;
      };
      /** The extensions that register a name where a lookup from the context finds it. */
      const providersOfName = (contextId: string, name: string): string[] | undefined => {
        const all = spring.registrationsOf(name);
        for (let id: string | undefined = contextId; id; id = spring.context(id)?.parent) {
          const list = all.filter((r) => r.context === id);
          if (list.length) return [...new Set(list.map((r) => r.extension))];
        }
        return undefined;
      };

      const findings: Finding[] = [];
      const add = (finding: Omit<Finding, 'reverse'>) => findings.push({ ...finding, reverse: finding.providers.some((x) => byName.has(x) && requires(x, finding.extension)) });
      let files = 0;
      let references = 0;
      let classes = 0;
      for (const file of spring.files.values()) {
        if (!own.has(file.extension) || jarEntryOf(file.file)) continue;
        const contexts = spring.contextsOf(file.file);
        if (contexts.length === 0) continue;
        files++;
        const at = (line: number) => ({ file: path.relative(p.layout.hybrisDir, file.file), line: line + 1, extension: file.extension });

        for (const reference of file.references) {
          references++;
          const bad = new Set<string>();
          const where: string[] = [];
          for (const id of contexts) {
            const providers = providersOfName(id, reference.name);
            if (!providers || providers.some((x) => fine(file.extension, x, id))) continue;
            for (const x of providers) bad.add(x);
            where.push(id);
          }
          if (!where.length) continue;
          const sort: Sort = reference.role === 'parent' ? 'parent' : reference.role === 'alias' ? 'alias' : 'ref';
          add({ sort, ...at(reference.location.range.start.line), name: `${reference.role} ${reference.name}`, providers: [...bad], contexts: where });
        }

        for (const bean of file.beans) {
          const className = bean.className;
          if (!className || !bean.classLocation || bean.implicit || /[${#]/.test(className)) continue;
          classes++;
          const providers = providersOfClass(className);
          if (!providers || providers.some((x) => contexts.some((id) => fine(file.extension, x, id)))) continue;
          add({ sort: 'class', ...at(bean.classLocation.range.start.line), name: className, providers, contexts: [...contexts] });
        }

        // Names this file registers whose winner the load order decides: the winner doesn't
        // require an extension whose definition it replaces (Resolution.uncertain), and this
        // file's definition is the winner or one of those.
        const registered = [
          ...file.beans.filter((b) => b.topLevel && !b.implicit).flatMap((b) => b.names.map((n) => ({ name: n, line: b.location.range.start.line, bean: b as SpringBean | undefined, alias: undefined as string | undefined }))),
          ...file.aliases.map((a) => ({ name: a.alias, line: a.location.range.start.line, bean: undefined, alias: a.name as string | undefined })),
        ];
        for (const { name, line, bean, alias } of registered) {
          for (const id of contexts) {
            const context = spring.context(id);
            const resolution = spring.resolve(id, name);
            if (!resolution || resolution.steps[0]!.context !== id) continue;
            const winner = resolution.steps[0]!;
            const isThis = (r: Registration) => r.extension === file.extension && (bean ? r.bean === bean : r.alias?.alias === name && r.alias?.file === file.file);
            // In a web context the web module's files come first, then the addons' in load order.
            const web = context?.kind === 'web' ? context.extension : undefined;
            const uncertain = resolution.uncertain.filter((r) => r.extension !== web && winner.extension !== web);
            if (!uncertain.length) continue;
            const sort: Sort = web ? 'override (web)' : 'override (core)';
            const key = bean ? shape(bean) : `alias ${alias}`;
            const keyOf = (r: Registration) => (r.kind === 'alias' ? `alias ${r.alias?.name}` : shape(r.bean));
            if (isThis(winner)) {
              const others = uncertain.filter((r) => r.extension !== file.extension);
              if (others.length) add({ sort, ...at(line), name: `${name} wins over`, providers: [...new Set(others.map((r) => r.extension))], contexts: [id], copy: others.every((r) => keyOf(r) === key) });
            } else if (uncertain.some(isThis)) {
              add({ sort, ...at(line), name: `${name} loses to`, providers: [winner.extension], contexts: [id], copy: keyOf(winner) === key });
            }
          }
        }
      }

      const sorts: Sort[] = ['ref', 'parent', 'alias', 'class', 'override (core)', 'override (web)'];
      const lines = [
        '',
        `Spring references to extensions that aren't required, ${p.layout.hybrisDir}: ${files} own Spring files, ${references} references, ${classes} classes, ${Math.round(performance.now() - started)} ms`,
        `  own extensions that are SAP's (by package): ${[...sapCopies].join(', ') || 'none'}`,
        `  ${sorts.map((s) => `${s} ${findings.filter((f) => f.sort === s).length}`).join(', ')}`,
      ];
      for (const sort of sorts) {
        const list = findings.filter((f) => f.sort === sort);
        if (!list.length) continue;
        const pairs = new Map<string, number>();
        for (const f of list) {
          for (const x of f.providers) {
            const pair = `${f.extension} → ${x}${own.has(x) ? ' (own)' : ''}${f.reverse ? ' (requires it back)' : ''}${f.copy ? ' (copy)' : ''}`;
            pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
          }
        }
        const copies = list.filter((f) => f.copy).length;
        const ownOther = list.filter((f) => f.providers.every((x) => own.has(x)));
        if (sort.startsWith('override')) lines.push(`\n  ${sort} by the other's area: own ${ownOther.length} (copies ${ownOther.filter((f) => f.copy).length}), not own ${list.length - ownOther.length} (copies ${list.filter((f) => f.copy && !ownOther.includes(f)).length}); loses ${list.filter((f) => f.name.endsWith('loses to')).length}`);
        lines.push(`\n  ${sort}: ${list.length} (requires it back: ${list.filter((f) => f.reverse).length}${sort.startsWith('override') ? `, copies: ${copies}` : ''}; in SAP-package extensions: ${list.filter((f) => sapCopies.has(f.extension)).length})`);
        lines.push(...[...pairs].sort((a, b) => b[1] - a[1]).map(([pair, n]) => `    ${n} × ${pair}`));
        lines.push(...list.slice(0, LIMIT).map((f) => `      ${f.file}:${f.line}: ${f.name} ← ${f.providers.join(', ')} [${f.contexts.join(', ')}]${f.reverse ? ' (requires it back)' : ''}${f.copy ? ' (copy)' : ''}`));
      }
      // What the check (springXml missing-dependency) reports, and how long it takes alone.
      const reported = [...springDiagnosticsByFile(p)].flatMap(([file, diagnostics]) => diagnostics.filter((d) => d.code === 'missing-dependency').map((d) => ({ file, d })));
      const ownFiles = [...spring.files.values()].filter((f) => own.has(f.extension) && !jarEntryOf(f.file));
      const passes: number[] = [];
      for (let pass = 0; pass < 3; pass++) {
        const at = performance.now();
        for (const f of ownFiles) loadOrderProblems(spring, f, (e) => own.has(e));
        passes.push(Math.round((performance.now() - at) * 10) / 10);
      }
      const wins = reported.filter(({ d }) => d.message.startsWith('This ')).length;
      lines.push(
        `\n  The check reports ${reported.length} (${wins} that win by load order, ${reported.length - wins} that lose), ${passes.join(' / ')} ms a pass over ${ownFiles.length} own files`,
        ...reported.slice(0, LIMIT).map(({ file, d }) => `      ${path.relative(p.layout.hybrisDir, file)}:${d.range.start.line + 1}: ${d.message}`),
      );
      console.log(lines.join('\n') + '\n');
    }
  });
});
