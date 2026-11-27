// The interceptors of a type, for the hovers of items.xml, the Model classes and an interceptor
// mapping's typeCode; and the mappings of a type, for Find References.
import { DEFAULT_INTERCEPTOR_ORDER, INTERCEPTOR_KINDS, type InterceptorIndex, type InterceptorKind, type InterceptorKinds, type InterceptorMapping, type TypeIndex, type TypeInterceptor } from '@vscode-hybris/core';
import type { Location } from 'vscode-languageserver';
import { fileLink, toLocation } from '../lsp';

/** What the interceptors of a type are worked out from (a project's state). */
export interface InterceptorSource {
  types: TypeIndex;
  interceptors(): InterceptorIndex;
  interceptorKinds(className: string): InterceptorKinds;
}

const KIND_LABELS: Record<InterceptorKind, string> = {
  initDefaults: 'Init defaults',
  load: 'Load',
  prepare: 'Prepare',
  validate: 'Validate',
  remove: 'Remove',
};

/** At most this many interceptors of a kind are listed. */
const SHOWN = 10;

/** The interceptor a mapping names: its bean name, or the class of an inner bean. */
function interceptorName(mapping: InterceptorMapping): string {
  const interceptor = mapping.interceptor;
  if (!interceptor) return '(no interceptor)';
  if (interceptor.name) return `\`${interceptor.name}\``;
  const className = interceptor.className;
  return className ? `inner bean \`${className.slice(className.lastIndexOf('.') + 1)}\`` : 'inner bean';
}

function entry(item: TypeInterceptor, code: string): string {
  const { mapping, declaredOn } = item;
  const details = [
    declaredOn.toLowerCase() !== code.toLowerCase() ? `on \`${declaredOn}\`` : undefined,
    mapping.orderExpression ? `order \`${mapping.orderExpression}\` (not read)` : mapping.order !== DEFAULT_INTERCEPTOR_ORDER ? `order ${mapping.order}` : undefined,
    fileLink(mapping.bean.extension, mapping.bean.location),
  ].filter(Boolean);
  return `${interceptorName(mapping)} (${details.join(', ')})`;
}

/** The hover's lines on the interceptors of a type: by kind, in the order they run. Empty when the project has no mappings. */
export function interceptorsMarkdown(project: InterceptorSource, code: string): string[] {
  const index = project.interceptors();
  if (index.mappings.length === 0 || !project.types.get(code)) return [];
  const found = index.interceptorsOf(project.types, code, (className) => project.interceptorKinds(className));
  const lines: string[] = [];
  const list = (label: string, items: TypeInterceptor[]) => {
    const shown = items.slice(0, SHOWN).map((i) => entry(i, code));
    const more = items.length > SHOWN ? `; and ${items.length - SHOWN} more` : '';
    lines.push(`- ${label}: ${shown.join('; ')}${more}`);
  };
  for (const kind of INTERCEPTOR_KINDS) {
    const items = found.byKind.get(kind);
    if (items) list(KIND_LABELS[kind], items);
  }
  if (found.unknownKind.length) list("Kind not known (the interceptor's class can't be read)", found.unknownKind);
  for (const r of found.replaced) {
    lines.push(`- Not run: ${interceptorName(r.removed.mapping)} (${KIND_LABELS[r.kind].toLowerCase()}), replaced by ${entry(r.by, code)}`);
  }
  if (lines.length === 0) return ['_No interceptors for this type or its supertypes in the core context._'];
  return ['**Interceptors**, in the order they run (core context):', '', ...lines];
}

/** The mappings registered for a type: their typeCode values. */
export function interceptorMappingLocations(project: InterceptorSource, code: string): Location[] {
  return project
    .interceptors()
    .mappingsOf(code)
    .flatMap((m) => (m.typeCodeLocation ? [toLocation(m.typeCodeLocation)] : []));
}
