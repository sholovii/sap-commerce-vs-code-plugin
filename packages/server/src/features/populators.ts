// Converters and populators in a bean's hover: what a converter, populator list or configurable
// populator runs, in order, and which of them a populator is in. Shown in the context of the file
// the hover is in.
import type { AssembledPopulators, PopulatorIndex, PopulatorModification, PopulatorRef, SpringBean, SpringIndex } from '@vscode-hybris/core';
import { fileLink } from '../lsp';

/** At most this many populators (or options, or converters a populator is in) are listed. */
const SHOWN = 40;

/** A bean's name, linked to where it's declared (a compiled bean has no place to go to). */
function beanLink(label: string, bean: SpringBean | undefined): string {
  return bean && !bean.compiled ? fileLink(label, bean.location) : label;
}

/** A populator as written: its name, or the class of an inner bean; linked to its bean. */
function populatorName(ref: PopulatorRef): string {
  const className = ref.className;
  const label = ref.name ? `\`${ref.name}\`` : `inner bean \`${className ? className.slice(className.lastIndexOf('.') + 1) : '?'}\``;
  return beanLink(label, ref.bean);
}

/** The modification bean: its extension, linked to it. */
const by = (m: PopulatorModification) => fileLink(m.bean.extension, m.bean.location);

/** What a modification does, in a few words. */
function change(m: PopulatorModification): string {
  if (m.kind === 'merge') return `list merge directive: add ${m.add ? populatorName(m.add) : 'nothing'}`;
  const parts = [m.key !== undefined ? `option \`${m.key}\`` : undefined, m.add ? `add ${populatorName(m.add)}` : undefined, m.remove ? `remove ${populatorName(m.remove)}` : undefined];
  return parts.filter(Boolean).join(', ');
}

/** Where a list merge directive put its populator, when it moved it. */
function placed(m: PopulatorModification): string {
  const a = m.merge;
  if (!a) return '';
  if (a.fails) return `; **the platform fails here**: ${a.fails}`;
  if (a.placementUnknown) return `; where it ends up isn't certain: ${a.placementUnknown}`;
  if (a.moved === 'first') return ', moved to the front';
  const names = (a.moved === 'after' ? a.directive.after : a.directive.before)?.beanNames ?? [];
  return a.moved ? `, moved ${a.moved === 'after' ? 'behind' : 'in front of'} ${names.map((n) => `\`${n}\``).join(', ') || 'what it names'}` : '';
}

/** Where a declared populator comes from: the bean's extension, and the parent whose list has it. */
function declared(ref: PopulatorRef, declaredIn: SpringBean | undefined, owner: SpringBean): string {
  const from = declaredIn && declaredIn !== owner ? `, from ${beanLink(`\`${declaredIn.id ?? 'parent'}\``, declaredIn)}` : '';
  return `${ref.bean?.extension ?? 'no such bean'}${from}`;
}

const label = (spring: SpringIndex, contextId: string) => spring.context(contextId)?.label ?? contextId;

/** The lines on a converter, list or configurable populator. */
function assembledLines(spring: SpringIndex, assembled: AssembledPopulators, notApplied: readonly PopulatorModification[]): string[] {
  const where = label(spring, assembled.context);
  const lines: string[] = [];
  if (assembled.kind === 'list') {
    lines.push(`**Populators**, in the order they run (${where}):`, '');
    if (assembled.populators.length === 0) lines.push('_None._');
    assembled.populators.slice(0, SHOWN).forEach((e, i) => {
      const merge = e.addedBy?.kind === 'merge' ? `, a list merge directive${placed(e.addedBy)}` : '';
      const source = e.addedBy ? `added by ${by(e.addedBy)}${merge}${e.again ? '; it was in the list already, so it runs twice' : ''}` : declared(e.populator, e.declaredIn, assembled.bean);
      lines.push(`${i + 1}. ${populatorName(e.populator)} (${source})`);
    });
    if (assembled.populators.length > SHOWN) lines.push(`- and ${assembled.populators.length - SHOWN} more`);
    for (const r of assembled.removed) lines.push(`- Taken out: ${populatorName(r.entry.populator)} (${r.entry.addedBy ? `added by ${by(r.entry.addedBy)}` : declared(r.entry.populator, r.entry.declaredIn, assembled.bean)}), by ${by(r.by)}`);
    for (const d of assembled.duplicates) lines.push(`- Declared twice: ${populatorName(d)}; the converter keeps the first`);
  } else {
    lines.push(`**Populators by option** (${where}); which options run, and in what order, the caller decides:`, '');
    if (assembled.options.length === 0) lines.push('_None._');
    for (const o of assembled.options.slice(0, SHOWN)) {
      const replaced = assembled.replaced.filter((r) => r.by === o.addedBy).map((r) => populatorName(r.option.populator));
      const source = o.addedBy ? `added by ${by(o.addedBy)}${replaced.length ? `, in place of ${replaced.join(', ')}` : ''}` : declared(o.populator, o.declaredIn, assembled.bean);
      lines.push(`- \`${o.key}\`: ${populatorName(o.populator)} (${source})`);
    }
    if (assembled.options.length > SHOWN) lines.push(`- and ${assembled.options.length - SHOWN} more`);
    for (const r of assembled.removed) lines.push(`- Taken out: \`${r.option.key}\` (${populatorName(r.option.populator)}), by ${by(r.by)}`);
  }
  for (const m of assembled.missed) lines.push(`- Changes nothing: ${by(m.by)} removes ${populatorName(m.populator)}, which isn't there at that point`);
  for (const u of assembled.uncertain) {
    lines.push(
      `- **Order not certain:** ${by(u.first)} (${change(u.first)}) comes before ${by(u.second)} (${change(u.second)}) only because of the order the platform happens to load \`${u.first.bean.extension}\` and \`${u.second.bean.extension}\` in: neither requires the other`,
    );
  }
  for (const m of notApplied) lines.push(`- Not applied: ${by(m)} (${change(m)}): ${m.noEffect}`);
  if (assembled.unread) lines.push(`- Not all known: ${assembled.unread}, which isn't read`);
  return lines;
}

/** The converters, lists and configurable populators a bean is in, in the context. */
function containerLines(index: PopulatorIndex, contextId: string, bean: SpringBean): string[] {
  const containers = index.containersOf(contextId, bean);
  if (containers.length === 0) return [];
  const name = (a: AssembledPopulators) => beanLink(`\`${a.bean.id ?? `a bean without a name (${a.bean.extension})`}\``, a.bean);
  const place = (c: (typeof containers)[number]) => {
    if (c.option !== undefined || c.container.kind !== 'list') return `option \`${c.option}\``;
    const again = c.container.populators[c.position!]?.again ? ', a second time' : '';
    return `${c.position! + 1} of ${c.container.populators.length}${again}`;
  };
  const lines = [`**Runs in** (${label(index.spring, contextId)}):`, ''];
  for (const c of containers.slice(0, SHOWN)) {
    // A populator list or configurable populator is a populator itself: where it runs in turn.
    const outer = index.containersOf(contextId, c.container.bean);
    const through = outer.length ? `; that is in ${outer.slice(0, 5).map((o) => `${name(o.container)} (${place(o)})`).join(', ')}${outer.length > 5 ? ` and ${outer.length - 5} more` : ''}` : '';
    lines.push(`- ${name(c.container)} (${place(c)})${through}`);
  }
  if (containers.length > SHOWN) lines.push(`- and ${containers.length - SHOWN} more`);
  return lines;
}

/**
 * The hover's lines on the bean a name stands for in a context: what it runs when it's a
 * converter, populator list or configurable populator, and which of them it's in. Empty for
 * other beans.
 */
export function populatorsMarkdown(index: PopulatorIndex, contextId: string, name: string): string[] {
  const resolution = index.spring.resolve(contextId, name);
  const bean = resolution?.bean;
  if (!bean) return [];
  const lines: string[] = [];
  const assembled = index.forName(contextId, name);
  if (assembled) {
    // Modifications that change nothing: those of the file's context, and of the bean's.
    const notApplied = [...new Set([...(index.of(contextId).notApplied.get(bean) ?? []), ...(index.of(assembled.context).notApplied.get(bean) ?? [])])];
    lines.push(...assembledLines(index.spring, assembled, notApplied));
    // A web context's own bean of a name the core context has too: the core's modifications go to the core's bean.
    if (assembled.context !== 'core') {
      const core = index.forName('core', name);
      if (core && core.bean !== bean && core.applied.length) {
        lines.push(`- The core context's \`${name}\` is another bean, which ${core.applied.length} ${core.applied.length === 1 ? 'modification changes' : 'modifications change'}; they don't reach this one`);
      }
    }
  }
  const containers = containerLines(index, contextId, bean);
  if (containers.length) lines.push(...(lines.length ? [''] : []), ...containers);
  return lines;
}
