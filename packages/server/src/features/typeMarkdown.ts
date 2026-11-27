// Hover texts of types and attributes: items.xml shows them, and so do the files that name types
// (ImpEx, queries, Backoffice config, business processes, Java).
import type { AttributeDeclaration, TypeIndex, TypeInfo } from '@vscode-hybris/core';
import { fileLink } from '../lsp';

/** Hover text for a type. */
export function typeMarkdown(types: TypeIndex, code: string): string | undefined {
  const info = types.get(code);
  if (!info) return undefined;
  if (info.builtIn) return `**${info.code}**: Java primitive type`;
  const lines = [`**${info.code}**: ${describeKind(info)}${info.creator?.abstract ? ', abstract' : ''}`, ''];

  const created = info.creator ? `Created in ${fileLink(info.creator.extension, info.creator.location)}` : 'Not created by any loaded extension';
  const additions = info.declarations.filter((d) => d !== info.creator && !d.generatedBy);
  const extended = additions.length ? `; extended in ${additions.map((d) => fileLink(d.extension, d.location)).join(', ')}` : '';
  lines.push(`${created}${extended}.`, '');

  if (info.creator?.description) lines.push(info.creator.description, '');

  if (info.kind === 'item') {
    const chain = [info.code, ...types.superTypes(info.code).map((t) => t.code)];
    if (chain.length > 1) lines.push(chain.map((c) => `\`${c}\``).join(' → '), '');
    if (info.creator?.deployment) lines.push(`Table \`${info.creator.deployment.table}\`, typecode ${info.creator.deployment.typecode}`, '');
    const all = types.attributesOf(info.code);
    const inherited = all.length - info.attributes.length;
    if (info.attributes.length) lines.push(...attributeTable(info.attributes, 25));
    lines.push(`_${info.attributes.length} attributes on this type, ${Math.max(0, inherited)} inherited._`);
  } else if (info.kind === 'enum') {
    const shown = info.enumValues.slice(0, 30).map((v) => `\`${v.code}\` (${v.extension})`);
    lines.push(`Values: ${shown.join(', ')}${info.enumValues.length > 30 ? `, and ${info.enumValues.length - 30} more` : ''}`);
    if (info.creator?.dynamic) lines.push('', 'Dynamic: values can be added at runtime.');
  } else if (info.kind === 'collection') {
    const c = info.creator;
    if (c) lines.push(`${capitalize(c.collectionType ?? 'collection')} of \`${c.elementType ?? '?'}\`${c.generatedBy ? `, generated for relation \`${c.generatedBy}\`` : ''}`);
  } else if (info.kind === 'map') {
    const c = info.creator;
    if (c) lines.push(`Map from \`${c.argumentType ?? '?'}\` to \`${c.returnType ?? '?'}\``);
  } else if (info.kind === 'relation') {
    const r = info.creator?.relation;
    if (r) {
      const end = (e: typeof r.source) => `\`${e.type}\` (${e.many ? 'many' : 'one'}${e.qualifier ? `, as \`${e.qualifier}\`` : ''})`;
      lines.push(`${end(r.source)} ↔ ${end(r.target)}${r.localized ? ', localized' : ''}`);
    }
  }
  return lines.join('\n');
}

export function attributeMarkdown(types: TypeIndex, owner: string, qualifier: string): string | undefined {
  const found = types.findAttribute(owner, qualifier);
  if (!found) return undefined;
  const a = found.attribute;
  const lines = [`**${found.declaredOn}.${a.qualifier}**: \`${formatType(a)}\``, '', `Declared in ${fileLink(a.extension, a.location)}${a.relation ? ` by relation \`${a.relation}\`` : ''}.`];
  if (a.description) lines.push('', a.description);
  const details = [
    a.persistence && `persistence \`${a.persistence}\``,
    ...Object.entries(a.modifiers).map(([k, v]) => `${k}=${v}`),
    a.defaultValue && `default \`${a.defaultValue}\``,
  ].filter(Boolean);
  if (details.length) lines.push('', details.join(' · '));
  return lines.join('\n');
}

function attributeTable(attributes: readonly AttributeDeclaration[], limit: number): string[] {
  const rows = attributes.slice(0, limit).map((a) => `| \`${a.qualifier}\` | \`${formatType(a)}\` | ${a.extension} |`);
  const more = attributes.length > limit ? [`| _and ${attributes.length - limit} more_ | | |`] : [];
  return ['| Attribute | Type | Extension |', '|---|---|---|', ...rows, ...more, ''];
}

export function formatType(a: AttributeDeclaration): string {
  return a.many ? `${capitalize(a.collectionType ?? 'collection')}<${a.type}>` : a.type;
}

function describeKind(info: TypeInfo): string {
  return { item: 'item type', enum: 'enum type', relation: 'relation', collection: 'collection type', map: 'map type', atomic: 'atomic type' }[info.kind];
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
