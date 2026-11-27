// List and map merge directives in a bean's hover: on a directive, what it adds where; on the bean
// it changes, its list or map with what each directive added, in order.
import { type MergeApplication, type MergeDirective, type MergeDirectiveIndex, type MergedCollection, type MergeValue, type Placement, type SpringBean } from '@vscode-hybris/core';
import { fileLink } from '../lsp';

/** At most this many items or entries are listed. */
const SHOWN = 40;

const beanLink = (label: string, bean: SpringBean | undefined) => (bean && !bean.compiled ? fileLink(label, bean.location) : label);

/** A bean by its name, or as a bean without a name of its extension; linked to it. */
const beanName = (bean: SpringBean) => beanLink(`\`${bean.names[0] ?? `a bean without a name (${bean.extension})`}\``, bean);

/** A value: a bean's name (or an inner bean's class), a text in quotes, or a list. */
export function valueText(value: MergeValue): string {
  if (value.items) {
    const shown = value.items.slice(0, 5).map(valueText).join(', ');
    return `a list of ${value.items.length}${value.items.length ? ` (${shown}${value.items.length > 5 ? ', …' : ''})` : ''}`;
  }
  if (value.entries) return `a map of ${value.entries.length}`;
  if (value.constant) return `\`${value.constant.split('.').slice(-2).join('.')}\``;
  if (value.text !== undefined) return /[#$]\{/.test(value.text) ? `\`${value.text}\` (worked out when the server starts)` : `"${value.text}"`;
  if (value.name) return beanLink(`\`${value.name}\``, value.bean);
  const className = value.className;
  return beanLink(`inner bean \`${className ? className.slice(className.lastIndexOf('.') + 1) : '?'}\``, value.bean);
}

/** The directive's bean: its extension, linked to it. */
const by = (a: MergeApplication) => fileLink(a.directive.bean.extension, a.directive.bean.location);

const label = (index: MergeDirectiveIndex, contextId: string) => index.spring.context(contextId)?.label ?? contextId;

function placementText(side: 'behind' | 'in front of', p: Placement | undefined): string | undefined {
  if (!p) return undefined;
  const parts = [...(p.beanNames ?? []).map((n) => `\`${n}\``), ...(p.values ?? []).map((v) => `"${v}"`), ...(p.classes ?? []).map((c) => `instances of \`${c.slice(c.lastIndexOf('.') + 1)}\``)];
  return `${side} ${parts.length ? parts.join(', ') : 'nothing named'}`;
}

/** Where a directive's `add` went, in words. */
function movedText(a: MergeApplication): string {
  if (a.fails) return `; **the platform fails here**: ${a.fails}`;
  if (a.placementUnknown) return `; where it ends up isn't certain: ${a.placementUnknown}`;
  const d = a.directive;
  if (a.moved === 'first') return ', moved to the front (none of its beforeBeanNames is in the list)';
  if (a.moved) return `, moved ${placementText(a.moved === 'after' ? 'behind' : 'in front of', a.moved === 'after' ? d.after : d.before)}`;
  if (d.after || d.before) return ', not moved (what it names is on the right side of it already, or not in the list)';
  return '';
}


/** What a directive does, for its own hover. */
function directiveLines(index: MergeDirectiveIndex, directive: MergeDirective): string[] {
  const where = label(index, directive.context);
  const what =
    directive.kind === 'list'
      ? `adds ${directive.add ? valueText(directive.add) : 'nothing (no `add`)'}${[placementText('behind', directive.after), placementText('in front of', directive.before)].filter(Boolean).map((p) => `, ${p}`).join('')}`
      : directive.sourceMap
        ? `puts the ${directive.sourceMap.length} entries of its \`sourceMap\` (unless its \`key\` is there with a collection)`
        : `puts \`${directive.key?.text ?? (directive.key ? valueText(directive.key) : '?')}\` → ${directive.value ? valueText(directive.value) : 'null'} (into the value, when the key's value is a collection)`;
  const of = directive.property ? ` to the ${directive.byField ? 'field' : 'property'} \`${directive.property}\` of` : ' to';
  const lines = [`**${directive.kind === 'list' ? 'List' : 'Map'} merge directive** (${where}): ${what}${of}:`, ''];
  if (!directive.applications.length) lines.push('- nothing: it has no `depends-on`, which names the bean it changes, so the post processor never applies it');
  for (const a of directive.applications) {
    const target = a.target ? beanLink(`\`${a.name}\``, a.target) : `\`${a.name}\``;
    if (!a.when) {
      lines.push(`- ${target}: changes nothing, as ${a.noEffect}`);
      continue;
    }
    const collection = index.forBean(a.target!).find((m) => m.applied.includes(a));
    const place = collection?.kind === 'list' && !a.noEffect ? listPlace(collection, a) : '';
    const late =
      a.when === 'directive'
        ? `; \`${a.name}\` isn't a bean name of the ${where} (an alias, or a bean of the parent context${collection?.fromChildContext ? ', which this changes' : ''}), so it's applied when this directive is made, after the directives that name the bean by its own name`
        : '';
    lines.push(`- ${target}${a.noEffect ? `: changes nothing, as ${a.noEffect}` : place}${movedText(a)}${late}`);
  }
  return lines;
}

/** "at 3 of 5" for a list directive's `add`. */
function listPlace(collection: MergedCollection, a: MergeApplication): string {
  const at = collection.items.findIndex((i) => i.addedBy === a);
  if (at < 0) return '';
  return collection.startUnknown ? `: after what it holds already, which isn't read` : `: at ${at + 1} of ${collection.items.length}`;
}

/** A bean's list or map with what directives did to it. */
function collectionLines(index: MergeDirectiveIndex, m: MergedCollection, populators: boolean): string[] {
  const where = label(index, m.context);
  const what = m.kind === 'list' ? 'List' : 'Map';
  const prop = m.property ? ` into \`${m.property}\`` : '';
  const header = m.fromChildContext
    ? `**${what} merge directives of the ${where}**${prop}: they change this bean of the parent context when that web application starts`
    : `**Merged by ${m.kind} merge directives**${prop} (${where})`;
  const lines = [`${header}:`, ''];
  if (populators) {
    // A converter's populators are listed above, with what the directives add.
    for (const a of m.applied) lines.push(`- ${by(a)} adds ${a.directive.add ? valueText(a.directive.add) : 'nothing'}${movedText(a)} (see the populators above)`);
    return lines;
  }
  if (m.sharedWith) lines.push(`_It's set to ${beanName(m.sharedWith)}: one list or map, so what changes one changes the other._`, '');
  if (m.startUnknown) lines.push(`_What it holds before the directives isn't known: ${m.startUnknown}. What they add:_`, '');
  if (m.unordered) lines.push(`_It's a \`${m.unordered.slice(m.unordered.lastIndexOf('.') + 1)}\`: its order isn't the order below, which is the order written and added._`, '');
  const source = (declaredIn: SpringBean | undefined, addedBy: MergeApplication | undefined) =>
    addedBy ? `added by ${by(addedBy)}` : declaredIn ? `${declaredIn.extension}${declaredIn !== m.target ? `, from ${beanName(declaredIn)}` : ''}` : '?';
  if (m.kind === 'list') {
    const items = m.startUnknown ? m.items.filter((i) => i.addedBy) : m.items;
    items.slice(0, SHOWN).forEach((item, i) => {
      const extra = item.addedBy ? `${movedText(item.addedBy)}${item.again ? '; it was in the list already, so it is there twice' : ''}${item.addedBy.noEffect ? `; ${item.addedBy.noEffect}` : ''}` : '';
      lines.push(`${m.startUnknown ? '-' : `${i + 1}.`} ${valueText(item.value)} (${source(item.declaredIn, item.addedBy)}${extra})`);
    });
    if (items.length > SHOWN) lines.push(`- and ${items.length - SHOWN} more`);
  } else {
    const entries = m.startUnknown ? m.entries.filter((e) => e.addedBy || e.appended.length) : m.entries;
    for (const e of entries.slice(0, SHOWN)) {
      const replaced = e.replaced.length ? `, in place of ${e.replaced.map((r) => `${valueText(r.value)} (${source(r.declaredIn, r.by)})`).join(', ')}` : '';
      const key = e.keyValue ? valueText(e.keyValue) : `\`${e.key}\``;
      if (e.value.items && e.appended.length) {
        // A list as the value, which directives added to.
        const all = [...e.value.items.map((v) => `${valueText(v)} (${source(e.declaredIn, e.addedBy)})`), ...e.appended.map((x) => `${valueText(x.value)} (added by ${by(x.by)})`)];
        lines.push(`- ${key}: a list of ${all.length}: ${all.join(', ')}${replaced}`);
      } else lines.push(`- ${key}: ${valueText(e.value)} (${source(e.declaredIn, e.addedBy)}${replaced})`);
    }
    if (entries.length > SHOWN) lines.push(`- and ${entries.length - SHOWN} more`);
  }
  for (const u of m.uncertain) {
    lines.push(
      `- **Order not certain:** ${by(u.first)} comes before ${by(u.second)} only because of the order the platform happens to load \`${u.first.directive.bean.extension}\` and \`${u.second.directive.bean.extension}\` in: neither requires the other`,
    );
  }
  return lines;
}

/**
 * The hover's lines on a bean: on a list or map merge directive, what it adds where; on a bean
 * directives change, its lists and maps with what each added. Empty for other beans.
 */
export function mergeDirectivesMarkdown(index: MergeDirectiveIndex, contextId: string, bean: SpringBean, isConverter: boolean): string[] {
  const lines: string[] = [];
  const directive = index.directive(bean, contextId);
  if (directive) lines.push(...directiveLines(index, directive));
  for (const m of index.forBean(bean)) {
    if (lines.length) lines.push('');
    lines.push(...collectionLines(index, m, m.property === 'populators' && isConverter));
  }
  const missed = index.notApplied(bean);
  if (missed.length) {
    if (lines.length) lines.push('');
    for (const a of missed) lines.push(`- Not applied: the ${a.directive.kind} merge directive of ${by(a)}${a.directive.property ? ` into \`${a.directive.property}\`` : ''}: ${a.noEffect}`);
  }
  return lines;
}
