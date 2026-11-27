// List and map merge directives on HYBRIS_SMOKE_PROJECT (or the shop fixture): how many each
// context has (own and SAP's) and how many post processors apply them, what of them changes
// nothing and why, what can't be read (a list or map's contents before the directives, where an
// `add` ends up), how long working it out takes (three runs), and for TARGETS=a,b.property,c (or
// those the own directives change; `all` for every one of the context, core or CONTEXT) the merged contents,
// in order. That last part prints lines in the same form as docs/merge-directives.groovy does on
// a started server, to compare the two:
//   <bean>[.<property>]: <item>, …                  (a list)
//   <bean>[.<property>] <key>: <value>              (a map, one line an entry, in the map's order)
// An item or value is a bean's name, the class of an inner bean, "a text" or [a list]. With
// HOVER=<name>, the hover's lines on that bean (CONTEXT=<id> for another context than core). With
// FILES_OUT=<file>, it also writes each context's files, in order, for a second reading.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, MergeDirectiveIndex, type MergedCollection, type MergeValue } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { mergeDirectivesMarkdown } from '../src/features/mergeDirectives';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

const timed = <T>(work: () => T): [T, number] => {
  const started = performance.now();
  const result = work();
  return [result, performance.now() - started];
};

/** What the Groovy script prints for a value. */
const shown = (v: MergeValue): string =>
  v.items
    ? `[${v.items.map(shown).join(', ')}]`
    : v.entries
      ? `{${v.entries.map((e) => `${e.key}=${shown(e.value)}`).join(', ')}}`
      : v.constant
        ? v.constant.slice(v.constant.lastIndexOf('.') + 1)
        : v.text !== undefined
          ? `"${v.text}"`
          : ((v.bean?.topLevel ? v.bean.names[0] : undefined) ?? v.className ?? v.name ?? '?');

/** The lines the Groovy script prints for a list or map. */
function lines(m: MergedCollection, name = `${m.target.names[0] ?? '?'}${m.property ? `.${m.property}` : ''}`): string[] {
  const unknown = m.startUnknown ? '(what it held before isn\'t read) ' : '';
  if (m.kind === 'list') return [`${name}: ${unknown}${(m.startUnknown ? m.items.filter((i) => i.addedBy) : m.items).map((i) => shown(i.value)).join(', ')}`];
  const entries = m.entries.map((e) => `${name} ${unknown}${e.key}: ${e.value.items ? `[${[...e.value.items, ...e.appended.map((a) => a.value)].map(shown).join(', ')}]` : shown(e.value)}`);
  // A HashMap and the like: by key, as the Groovy script prints a map that isn't a LinkedHashMap.
  return m.unordered ? entries.sort() : entries;
}

describe(`Merge directives on ${project}`, () => {
  it('works out what each directive adds', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const out = ['', `Merge directives of ${p.layout.hybrisDir}`];
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const contexts = p.spring.contexts.map((c) => c.id);
      const supertypes = (name: string) => p.classMembers.supertypesOf(name);

      const ms: number[] = [];
      for (let i = 0; i < 3; i++) ms.push(timed(() => {
        const index = new MergeDirectiveIndex(p.spring, supertypes);
        contexts.forEach((c) => index.of(c));
      })[1]);
      const [, coreMs] = timed(() => new MergeDirectiveIndex(p.spring, supertypes).of('core'));
      out.push(`  every context worked out in ${ms.map((m) => m.toFixed(0)).join(', ')} ms (the core context alone ${coreMs.toFixed(0)} ms)`);

      const index = p.mergeDirectives();
      for (const id of contexts) {
        const c = index.of(id);
        if (!c.directives.length && !c.processors.list && !c.processors.map) continue;
        const byKind = (k: string) => c.directives.filter((d) => d.kind === k);
        const applications = c.directives.flatMap((d) => d.applications);
        const applied = applications.filter((a) => a.when && !a.noEffect);
        out.push(
          `  ${p.spring.context(id)?.label}: post processors list ${c.processors.list}, map ${c.processors.map}; directives: list ${byKind('list').length} (${byKind('list').filter((d) => own.has(d.bean.extension)).length} own), map ${byKind('map').length} (${byKind('map').filter((d) => own.has(d.bean.extension)).length} own); without depends-on ${c.directives.filter((d) => !d.targets.length).length}, more than one name in it ${c.directives.filter((d) => d.targets.length > 1).length}`,
        );
        const late = applied.filter((a) => a.when === 'directive');
        out.push(`    applied ${applied.length} (when the directive is made: ${late.length}${late.length ? `: ${late.slice(0, 6).map((a) => `${a.directive.bean.names[0] ?? '-'} → ${a.name}`).join(', ')}` : ''})`);
        const noEffect = applications.filter((a) => a.noEffect);
        out.push(`    changing nothing (${noEffect.length}):`);
        const reasons = new Map<string, string[]>();
        for (const a of noEffect) {
          const reason = a.noEffect!.replace(/`[^`]*`/g, '`…`');
          reasons.set(reason, [...(reasons.get(reason) ?? []), `${a.directive.bean.names[0] ?? '-'} (${a.directive.bean.extension}) → ${a.name}`]);
        }
        for (const [reason, which] of reasons) out.push(`      ${which.length}× ${reason}: ${which.slice(0, 4).join(', ')}${which.length > 4 ? ', …' : ''}`);
        const placed = c.directives.filter((d) => d.after || d.before);
        const moved = applications.filter((a) => a.moved);
        const unknownPlace = applications.filter((a) => a.placementUnknown);
        const fails = applications.filter((a) => a.fails);
        out.push(`    with after/before ${placed.length} (moved ${moved.length}: ${moved.map((a) => a.moved).join(', ') || '-'}; place not certain ${unknownPlace.length}; failing ${fails.length}); by field ${c.directives.filter((d) => d.byField).length}, by property ${c.directives.filter((d) => d.property && !d.byField).length}`);
        const unknown = c.collections.filter((m) => m.startUnknown);
        const shared = c.collections.filter((m) => m.sharedWith);
        const uncertain = c.collections.filter((m) => m.uncertain.length);
        const twice = c.collections.flatMap((m) => m.items.filter((i) => i.again).map((i) => `${m.target.names[0]} +${shown(i.value)}`));
        out.push(`    lists and maps changed ${c.collections.length} (${c.collections.filter((m) => m.kind === 'list').length} lists, ${c.collections.filter((m) => m.fromChildContext).length} of a parent context); contents before not read ${unknown.length}${unknown.length ? ` (${unknown.slice(0, 5).map((m) => `${m.target.names[0]}${m.property ? `.${m.property}` : ''}: ${m.startUnknown}`).join('; ')})` : ''}`);
        out.push(`    shared with a list bean ${shared.length}; added again ${twice.length}${twice.length ? ` (${twice.slice(0, 5).join(', ')})` : ''}; order not certain ${uncertain.length}${uncertain.length ? `: ${uncertain.slice(0, 8).map((m) => `${m.target.names[0]} (${[...new Set(m.uncertain.flatMap((u) => [u.first.directive.bean.extension, u.second.directive.bean.extension]))].join('/')})`).join(', ')}` : ''}`);
      }

      // Hovers on every changed bean and every directive of the core context, three times.
      const core = index.of('core');
      const hoverMs: number[] = [];
      for (let i = 0; i < 3; i++) hoverMs.push(timed(() => {
        core.collections.forEach((m) => mergeDirectivesMarkdown(index, 'core', m.target, false));
        core.directives.forEach((d) => mergeDirectivesMarkdown(index, 'core', d.bean, false));
      })[1]);
      out.push(`  hovers on ${core.collections.length} beans and ${core.directives.length} directives: ${hoverMs.map((m) => m.toFixed(0)).join(', ')} ms`);

      // The merged contents, as the Groovy script prints them.
      const contextId = process.env.CONTEXT ?? 'core';
      const collections = index.of(contextId).collections;
      const name = (m: MergedCollection) => `${m.target.names[0] ?? '?'}${m.property ? `.${m.property}` : ''}`;
      const picked =
        process.env.TARGETS === 'all'
          ? collections.map(name)
          : (process.env.TARGETS?.split(',') ?? [...new Set(collections.filter((m) => m.applied.some((a) => own.has(a.directive.bean.extension))).map(name))].sort().slice(0, 10));
      out.push('  merged:');
      for (const wanted of picked) {
        // By the bean's name, or a name that resolves to it (an alias), as getBean finds it.
        const [beanName, property] = wanted.split('.');
        const bean = p.spring.resolve(contextId, beanName!)?.bean;
        const found = collections.filter((m) => m.target === bean && (m.property ?? '') === (property ?? '') && !(m.fromChildContext && contextId === 'core'));
        if (!found.length) out.push(`${wanted}: (no directive changes it)`);
        for (const m of found) out.push(...lines(m, wanted));
      }
      if (process.env.FILES_OUT) writeFileSync(process.env.FILES_OUT, JSON.stringify(Object.fromEntries(p.spring.contexts.map((c) => [c.id, { parent: c.parent, files: c.files }])), null, 1));
      if (process.env.HOVER) {
        const bean = p.spring.resolve(contextId, process.env.HOVER)?.bean;
        const isConverter = bean ? p.populators().forBean(contextId, bean)?.kind === 'list' : false;
        out.push('  hover:', ...(bean ? mergeDirectivesMarkdown(index, contextId, bean, isConverter) : ['(no such bean)']).map((l) => `    ${l.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')}`));
      }
      console.log(out.join('\n'));
    }
  });
});
