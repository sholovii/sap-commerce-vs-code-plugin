// Converters and populators on HYBRIS_SMOKE_PROJECT (or the shop fixture): how many converters,
// populator lists, configurable populators and modification beans each context has (own and
// SAP's), what can't be read of them (classes, values, modifications that change nothing), how
// long working it out takes (three runs), and for CONVERTERS=a,b,c (or some picked from the own
// modifications, or `all` the named ones of the core context) what runs, in order. That last part prints lines in the same form as
// docs/populators-per-converter.groovy does on a started server, to compare the two:
//   <converter>: <bean name or class>, …
//   <configurable populator> <option>: <bean name or class>
// With HOVER=<name>, the hover's lines on that bean. With FILES_OUT=<file>, it also writes the core context's files, in order, for a second reading.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, isClassOf, POPULATOR_LIST_INTERFACE, PopulatorIndex, type AssembledPopulators, type PopulatorRef } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { populatorsMarkdown } from '../src/features/populators';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

const timed = <T>(work: () => T): [T, number] => {
  const started = performance.now();
  const result = work();
  return [result, performance.now() - started];
};

/** What the Groovy script prints for a populator: the bean's name, or the class of an inner bean. */
const shownAs = (r: PopulatorRef) => (r.bean?.topLevel ? (r.bean.names[0] ?? r.className) : r.className) ?? r.name ?? '?';

/** The lines the Groovy script prints for a converter or configurable populator. */
function lines(name: string, assembled: AssembledPopulators | undefined): string[] {
  if (!assembled) return [`${name}: (not a converter)`];
  if (assembled.kind === 'list') return [`${name}: ${assembled.populators.map((e) => shownAs(e.populator)).join(', ')}`];
  // Sorted as strings, as the Groovy script sorts its lines.
  return assembled.options.map((o) => `${name} ${o.key}: ${shownAs(o.populator)}`).sort();
}

describe(`Populators on ${project}`, () => {
  it('works out what each converter runs', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const out = ['', `Populators of ${p.layout.hybrisDir}`];
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const contexts = p.spring.contexts.filter((c) => c.kind !== 'global').map((c) => c.id);
      const supertypes = (name: string) => p.classMembers.supertypesOf(name);

      const ms: number[] = [];
      for (let i = 0; i < 3; i++) ms.push(timed(() => contexts.forEach((c) => new PopulatorIndex(p.spring, supertypes).of(c)))[1]);
      const [, coreMs] = timed(() => new PopulatorIndex(p.spring, supertypes).of('core'));
      out.push(`  every context worked out in ${ms.map((m) => m.toFixed(0)).join(', ')} ms (the core context alone ${coreMs.toFixed(0)} ms)`);

      const index = p.populators();
      for (const id of contexts) {
        const c = index.of(id);
        const all = [...c.assembled.values()];
        const lists = all.filter((a) => a.kind === 'list');
        const converters = lists.filter((a) => (a.bean.parent ?? '').includes('Converter') || /Converter$/.test(a.bean.names[0] ?? '') || p.spring.classOf(a.bean, id)?.endsWith('Converter'));
        const configurable = all.filter((a) => a.kind === 'configurable');
        const mods = c.modifications;
        if (!all.length && !mods.length) continue;
        const unreadClass = all.filter((a) => {
          const className = p.spring.classOf(a.bean, id);
          return !className || isClassOf(className, POPULATOR_LIST_INTERFACE, supertypes) === undefined;
        });
        out.push(
          `  ${p.spring.context(id)?.label}: ${lists.length} converters and populator lists (${converters.length} converters by name, ${lists.filter((a) => own.has(a.bean.extension)).length} own), ${configurable.length} configurable populators; class not read (taken by the shape of populators) ${unreadClass.length}`,
        );
        const byKind = (k: string) => mods.filter((m) => m.kind === k);
        out.push(
          `    modifications: ${byKind('list').length} of lists (${byKind('list').filter((m) => own.has(m.bean.extension)).length} own, ${byKind('list').filter((m) => m.remove).length} remove), ${byKind('configurable').length} of configurable populators (${byKind('configurable').filter((m) => own.has(m.bean.extension)).length} own); post processors: lists ${c.appliesLists}, configurable ${c.appliesConfigurable}`,
        );
        const noEffect = mods.filter((m) => m.noEffect);
        out.push(`    changing nothing (${noEffect.length}):`);
        for (const m of noEffect.slice(0, 12)) out.push(`      ${m.bean.id ?? '-'} (${m.bean.extension}) → ${m.target?.name ?? '?'}: ${m.noEffect}`);
        out.push(`    chains of parent names leaving the context: ${c.brokenChains.length}${c.brokenChains.length ? ` (${c.brokenChains.slice(0, 5).map((b) => `${b.bean.id} → ${b.name}`).join(', ')})` : ''}`);
        const unread = all.filter((a) => a.unread);
        out.push(`    populators not read: ${unread.length}${unread.length ? ` (${unread.slice(0, 5).map((a) => `${a.bean.id}: ${a.unread}`).join('; ')})` : ''}`);
        const changed = all.filter((a) => a.applied.length);
        const missed = all.flatMap((a) => a.missed.map((m) => `${a.bean.id} -${shownAs(m.populator)} (${m.by.bean.extension})`));
        const again = lists.flatMap((a) => (a.kind === 'list' ? a.populators.filter((e) => e.again).map((e) => `${a.bean.id} +${shownAs(e.populator)}`) : []));
        const duplicates = lists.flatMap((a) => (a.kind === 'list' ? a.duplicates.map((d) => `${a.bean.id} ${shownAs(d)}`) : []));
        const uncertain = all.filter((a) => a.uncertain.length);
        out.push(`    changed by modifications ${changed.length}; removals finding nothing ${missed.length}${missed.length ? ` (${missed.slice(0, 5).join(', ')})` : ''}; added again ${again.length}${again.length ? ` (${again.slice(0, 5).join(', ')})` : ''}; declared twice ${duplicates.length}`);
        out.push(
          `    order not certain ${uncertain.length}${uncertain.length ? `: ${uncertain.slice(0, 8).map((a) => `${a.bean.id} (${[...new Set(a.uncertain.flatMap((u) => [u.first.bean.extension, u.second.bean.extension]))].join('/')})`).join(', ')}` : ''}`,
        );
      }

      // Hovers: every converter's and populator's, three times.
      const core = index.of('core');
      const beans = [...core.assembled.keys()];
      const containerMs: number[] = [];
      for (let i = 0; i < 3; i++) containerMs.push(timed(() => beans.slice(0, 200).forEach((b) => index.containersOf('core', b)))[1]);
      out.push(`  where a bean is, for 200 beans: ${containerMs.map((m) => m.toFixed(0)).join(', ')} ms`);

      if (process.env.FILES_OUT) writeFileSync(process.env.FILES_OUT, `${p.spring.context('core')?.files.join('\n')}\n`);

      // What some converters run, as the Groovy script prints it.
      const picked =
        (process.env.CONVERTERS === 'all' ? [...core.assembled.keys()].flatMap((b) => b.names.slice(0, 1)) : process.env.CONVERTERS?.split(',')) ??
        [...new Set(core.modifications.filter((m) => own.has(m.bean.extension) && m.target?.name).map((m) => m.target!.name!))].sort().slice(0, 10);
      out.push('  per converter:');
      for (const name of picked) {
        const contextId = process.env.CONTEXT ?? 'core';
        out.push(...lines(name, index.forName(contextId, name)));
      }
      // HOVER=name: the hover's lines on it (links shortened to their text).
      if (process.env.HOVER) out.push('  hover:', ...populatorsMarkdown(index, process.env.CONTEXT ?? 'core', process.env.HOVER).map((l) => `    ${l.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')}`));
      console.log(out.join('\n'));
    }
  });
});
