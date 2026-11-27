// Completion items for types and attributes, shared by ImpEx and FlexibleSearch.
import type { TypeIndex, TypeInfo } from '@vscode-hybris/core';
import { CompletionItemKind, type CompletionItem, type Range } from 'vscode-languageserver';
import { formatType } from './typeMarkdown';

/** Item types, relations and enums: what a header or a FROM can name. */
export function typeCompletionItems(types: TypeIndex, range: Range): CompletionItem[] {
  return types
    .all()
    .filter((t) => (t.kind === 'item' || t.kind === 'relation' || t.kind === 'enum') && (t.creator || t.declarations.length))
    .map((t) => ({
      label: t.code,
      kind: t.kind === 'enum' ? CompletionItemKind.Enum : t.kind === 'relation' ? CompletionItemKind.Interface : CompletionItemKind.Class,
      detail: `${t.kind === 'item' ? 'item type' : t.kind}${t.creator ? ` · ${t.creator.extension}` : ''}`,
      textEdit: { range, newText: t.code },
    }));
}

/** Own attributes first, then inherited ones from the nearest type up; a relation's source and target first. */
export function attributeCompletionItems(types: TypeIndex, owner: TypeInfo, range: Range): CompletionItem[] {
  const relation = owner.creator?.relation;
  const item = (label: string, extra: Partial<CompletionItem>): CompletionItem => ({ label, kind: CompletionItemKind.Field, textEdit: { range, newText: label }, ...extra });
  const attributes = types.attributesOf(owner.code);
  const ends = relation
    ? [
        ['source', relation.source.type],
        ['target', relation.target.type],
      ]
        .filter(([name]) => !attributes.some((a) => a.attribute.qualifier.toLowerCase() === name))
        .map(([name, type]) => item(name!, { detail: `${type} · relation ${name}`, sortText: `0${name}` }))
    : [];
  return [
    ...ends,
    ...attributes.map((a, i) =>
      item(a.attribute.qualifier, {
        detail: `${formatType(a.attribute)} · ${a.declaredOn}`,
        ...(a.attribute.description ? { documentation: a.attribute.description } : {}),
        sortText: `1${String(i).padStart(4, '0')}`,
      }),
    ),
  ];
}
