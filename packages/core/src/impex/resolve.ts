// What the parts of an ImpEx header mean in the type system: an attribute, the type a reference
// points to, the modifiers that apply to a column, the header's type.
import type { InheritedAttribute, TypeIndex, TypeInfo } from '../typeSystem/typeIndex';
import { macroDefinitionFor, macroText, type ImpexAttribute, type ImpexColumn, type ImpexDocument, type ImpexHeader, type ImpexModifier } from './parser';

export interface ResolvedNode {
  node: ImpexAttribute;
  /** The type the attribute is looked up on. */
  owner?: TypeInfo;
  attribute?: InheritedAttribute;
  /** The type a reference points to, for its sub-attributes: element type of a collection, a relation end, … */
  valueType?: TypeInfo;
  children: ResolvedNode[];
  /** For a macro reference: its value, resolved. */
  expansion?: ResolvedNode;
}

/**
 * Resolves a header column's descriptor tree (macros expanded) against the header's type. A
 * column of the header itself may name an attribute that only subtypes have: SAP's ImpEx
 * enables it for the rows of those subtypes.
 */
export function resolveAttribute(types: TypeIndex, node: ImpexAttribute, owner: TypeInfo | undefined, headerColumn = false): ResolvedNode {
  if (node.kind === 'macro') {
    const scope = node.typeQualifier ? types.get(node.typeQualifier.name) : owner;
    if (!node.expansion) return { node, ...(scope ? { owner: scope } : {}), children: [] };
    const expansion = resolveAttribute(types, node.expansion, scope, headerColumn && !node.typeQualifier);
    return {
      node,
      ...(scope ? { owner: scope } : {}),
      ...(expansion.attribute ? { attribute: expansion.attribute } : {}),
      ...(expansion.valueType ? { valueType: expansion.valueType } : {}),
      expansion,
      children: node.children.map((c) => resolveAttribute(types, c, expansion.valueType)),
    };
  }
  if (node.kind !== 'attribute') return { node, children: [] };
  const scope = node.typeQualifier ? types.get(node.typeQualifier.name) : owner;
  let attribute = scope ? types.findAttribute(scope.code, node.name) : undefined;
  let declaringType = scope;
  if (!attribute && scope && headerColumn && !node.typeQualifier) {
    const inSubtype = types.findAttributeInSubtypes(scope.code, node.name);
    if (inSubtype) ({ attribute, type: declaringType } = inSubtype);
  }
  const valueType = declaringType ? valueTypeOf(types, declaringType, node.name, attribute) : undefined;
  return {
    node,
    ...(scope ? { owner: scope } : {}),
    ...(attribute ? { attribute } : {}),
    ...(valueType ? { valueType } : {}),
    children: node.children.map((c) => resolveAttribute(types, c, valueType)),
  };
}

/** The type whose attributes `qualifier(…)` looks up: the item an attribute refers to, a collection's element, a relation end. */
export function referencedType(types: TypeIndex, owner: TypeInfo, qualifier: string): TypeInfo | undefined {
  return valueTypeOf(types, owner, qualifier, types.findAttribute(owner.code, qualifier));
}

function valueTypeOf(types: TypeIndex, owner: TypeInfo, qualifier: string, found: InheritedAttribute | undefined): TypeInfo | undefined {
  // source and target of a relation point to its ends, not to Item.
  const relation = owner.creator?.relation;
  if (relation && ['source', 'target'].includes(qualifier.toLowerCase())) return types.get(qualifier.toLowerCase() === 'source' ? relation.source.type : relation.target.type);
  if (!found) return undefined;
  let type = types.get(found.attribute.type);
  for (let i = 0; i < 3 && type?.kind === 'collection' && type.creator?.elementType; i++) type = types.get(type.creator.elementType);
  // Maps (key,value) and atomic values have no attributes to look up.
  return type && (type.kind === 'map' || type.kind === 'atomic') ? undefined : type;
}

/** Modifiers of a column, including those in a macro's value it refers to. */
export function effectiveModifiers(node: ImpexAttribute): ImpexModifier[] {
  return [...node.modifiers, ...(node.expansion ? effectiveModifiers(node.expansion) : [])];
}

/** The header's type code, read from the macro if the header names one (INSERT_UPDATE $type). */
export function headerTypeCode(doc: ImpexDocument, header: ImpexHeader): string | undefined {
  if (!header.typeCode.startsWith('$')) return header.typeCode;
  const name = header.typeCode.slice(1);
  const definition = macroDefinitionFor(doc, name, header.span.start);
  return (definition && macroText(definition, name).trim()) || undefined;
}

/** The header's type, read through a macro if needed. */
export function headerType(doc: ImpexDocument, types: TypeIndex, header: ImpexHeader): TypeInfo | undefined {
  const code = headerTypeCode(doc, header);
  return code ? types.get(code) : undefined;
}

export function resolveColumn(doc: ImpexDocument, types: TypeIndex, header: ImpexHeader, column: ImpexColumn): ResolvedNode {
  return resolveAttribute(types, column.attribute!, headerType(doc, types, header), true);
}

