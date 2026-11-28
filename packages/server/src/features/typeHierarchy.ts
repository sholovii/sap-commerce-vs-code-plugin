// VS Code's Type Hierarchy view for item types: the supertypes and subtypes of a type, as the
// extensions merge it. Each kind of file says which type is at the cursor (FileKind.typeAt); the
// items come from the type index alone.
import type { TypeIndex, TypeInfo, TypeKind } from '@vscode-hybris/core';
import { SymbolKind, type Location, type TypeHierarchyItem } from 'vscode-languageserver';
import { toLocation } from '../lsp';

/** What an item carries back to the server when the view expands it. */
export interface TypeHierarchyData {
  hybrisDir: string;
  code: string;
}

/**
 * The composed types: item types, relations (their link type) and enums. Collection, map and
 * atomic types have no supertypes or subtypes in the platform's type system.
 */
const KINDS: Partial<Record<TypeKind, SymbolKind>> = { item: SymbolKind.Class, relation: SymbolKind.Interface, enum: SymbolKind.Enum };

/** The type of `code` if it has a place in the hierarchy: a composed type some items.xml declares. */
export function hierarchyType(types: TypeIndex, code: string): TypeInfo | undefined {
  const info = types.get(code);
  return info && KINDS[info.kind] !== undefined && declarationOf(info) ? info : undefined;
}

/** The declaration an item goes to: the one that creates the type, else the first that adds to it. */
function declarationOf(info: TypeInfo) {
  return info.creator ?? info.declarations.find((d) => !d.generatedBy);
}

/** Where the type's item goes to: the `code` value of its declaration. */
export function hierarchyLocation(info: TypeInfo): Location {
  return toLocation(declarationOf(info)!.location);
}

/** The extension that creates the type, and the ones that add to it. */
function detailOf(info: TypeInfo): string {
  const created = info.creator ? info.creator.extension : 'not created by a loaded extension';
  const additions = [...new Set(info.declarations.filter((d) => d !== info.creator && !d.generatedBy).map((d) => d.extension))];
  return additions.length ? `${created} · extended in ${additions.join(', ')}` : created;
}

/** One type as one item, however many items.xml files declare it. */
export function hierarchyItem(info: TypeInfo, hybrisDir: string): TypeHierarchyItem {
  const location = hierarchyLocation(info);
  const data: TypeHierarchyData = { hybrisDir, code: info.code };
  return { name: info.code, kind: KINDS[info.kind]!, detail: detailOf(info), uri: location.uri, range: location.range, selectionRange: location.range, data };
}

/** The direct supertype; none for Item, or when the supertype isn't declared (no platform). */
export function supertypeItems(types: TypeIndex, code: string, hybrisDir: string): TypeHierarchyItem[] {
  const info = hierarchyType(types, code);
  const parent = info?.extends ? hierarchyType(types, info.extends) : undefined;
  return parent ? [hierarchyItem(parent, hybrisDir)] : [];
}

/** The direct subtypes, by name. The index keeps them, built once with it. */
export function subtypeItems(types: TypeIndex, code: string, hybrisDir: string): TypeHierarchyItem[] {
  if (!hierarchyType(types, code)) return [];
  return types
    .subTypes(code)
    .filter((t) => hierarchyType(types, t.code))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((t) => hierarchyItem(t, hybrisDir));
}

/** The data an item came back with, if it's one of ours. */
export function hierarchyDataOf(data: unknown): TypeHierarchyData | undefined {
  const d = data as Partial<TypeHierarchyData> | undefined;
  return typeof d?.hybrisDir === 'string' && typeof d.code === 'string' ? { hybrisDir: d.hybrisDir, code: d.code } : undefined;
}
