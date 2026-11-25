// Workspace symbols (Ctrl+T) and the type list for the "Find type" picker.
import type { BeanIndex, SpringIndex, TypeIndex, TypeInfo, TypeKind } from '@vscode-hybris/core';
import { SymbolKind, type SymbolInformation } from 'vscode-languageserver';
import type { TypeListEntry } from '../protocol';
import { toLocation } from '../lsp';

const SYMBOL_KINDS: Record<TypeKind, SymbolKind> = {
  item: SymbolKind.Class,
  enum: SymbolKind.Enum,
  relation: SymbolKind.Interface,
  collection: SymbolKind.Array,
  map: SymbolKind.Object,
  atomic: SymbolKind.Constant,
};

/** Types worth listing: declared in some items.xml, not Java primitives or generated collections. */
function listedTypes(types: TypeIndex): TypeInfo[] {
  return types.all().filter((t) => !t.builtIn && t.declarations.length > 0 && !t.creator?.generatedBy && t.kind !== 'atomic');
}

export function typeSymbols(types: TypeIndex, query: string, limit = 500): SymbolInformation[] {
  const q = query.toLowerCase();
  const score = (code: string) => (code.toLowerCase().startsWith(q) ? 0 : code.toLowerCase().includes(q) ? 1 : 2);
  const matches = listedTypes(types)
    .filter((t) => fuzzyMatch(query, t.code))
    .sort((a, b) => score(a.code) - score(b.code) || a.code.length - b.code.length || a.code.localeCompare(b.code));
  return matches.slice(0, limit).map((t) => {
    const declaration = t.creator ?? t.declarations[0]!;
    return {
      name: t.code,
      kind: SYMBOL_KINDS[t.kind],
      location: toLocation(declaration.location),
      containerName: `${declaration.extension} (SAP Commerce ${t.kind})`,
    };
  });
}

/** DTO beans and Spring beans for Ctrl+T. */
export function beanSymbols(beans: BeanIndex, spring: SpringIndex, query: string, limit = 300): SymbolInformation[] {
  const symbols: SymbolInformation[] = [];
  for (const bean of beans.all()) {
    if (symbols.length >= limit) break;
    if (!fuzzyMatch(query, bean.simpleName)) continue;
    const first = bean.declarations[0]!;
    symbols.push({
      name: bean.simpleName,
      kind: bean.kind === 'enum' ? SymbolKind.Enum : SymbolKind.Struct,
      location: toLocation(first.location),
      containerName: `${bean.className.slice(0, bean.className.lastIndexOf('.'))} (${first.extension} beans.xml)`,
    });
  }
  const seen = new Set<string>();
  for (const file of spring.context('core')?.files ?? []) {
    for (const bean of spring.files.get(file)?.beans ?? []) {
      if (symbols.length >= limit * 2) break;
      if (!bean.topLevel || !bean.id || seen.has(bean.id) || !fuzzyMatch(query, bean.id)) continue;
      seen.add(bean.id);
      symbols.push({ name: bean.id, kind: SymbolKind.Variable, location: toLocation(bean.location), containerName: `${bean.extension} Spring bean` });
    }
  }
  return symbols;
}

export function beanList(beans: BeanIndex): TypeListEntry[] {
  return beans.all().map((b) => ({
    code: b.simpleName,
    kind: 'bean' as const,
    extension: b.declarations[0]!.extension,
    ...(b.extends ? { extends: b.extends.slice(b.extends.lastIndexOf('.') + 1) } : {}),
    location: toLocation(b.declarations[0]!.location),
  }));
}

export function typeList(types: TypeIndex): TypeListEntry[] {
  return listedTypes(types)
    .map((t) => {
      const declaration = t.creator ?? t.declarations[0]!;
      return {
        code: t.code,
        kind: t.kind,
        extension: declaration.extension,
        ...(t.extends ? { extends: t.extends } : {}),
        location: toLocation(declaration.location),
      };
    })
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Characters of `query` appear in `name` in order, ignoring case. */
export function fuzzyMatch(query: string, name: string): boolean {
  const q = query.toLowerCase();
  const n = name.toLowerCase();
  let i = 0;
  for (let j = 0; j < n.length && i < q.length; j++) if (n[j] === q[i]) i++;
  return i === q.length;
}
