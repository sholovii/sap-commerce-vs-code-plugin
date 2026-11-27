// The platform's interceptors: beans of InterceptorMapping, and what runs for a type, worked out
// the way DefaultInterceptorRegistry does it (read from its class files, 2211):
// - the registry is a bean of the core context, autowired by type: it gets every InterceptorMapping
//   bean of the core context and the global context above it, and nothing of the web contexts;
// - a mapping is registered under its typeCode, in lower case (type codes are case-insensitive);
//   one for a type that doesn't exist is registered too, with a warning, and never runs;
// - for a type and a kind of interceptor, it takes the mappings of the type and of each supertype,
//   Item first, keeps those whose interceptor is an instance of the kind's interface (one class can
//   be several kinds), sorts them by `order` (Spring's OrderComparator, which keeps the order of
//   equal ones; the default is Integer.MAX_VALUE), and then removes every interceptor that one of
//   those mappings lists in `replacedInterceptors` (the same object: a bean name, not a class).
// Subtypes are covered by the same walk from their side: a mapping applies to its type and all
// types below it.
import type { Location } from '../text';
import type { TypeIndex } from '../typeSystem/typeIndex';
import type { SpringIndex } from './springIndex';
import type { SpringBean, SpringValue } from './springXml';

export const INTERCEPTOR_MAPPING_CLASS = 'de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping';

export type InterceptorKind = 'prepare' | 'validate' | 'load' | 'remove' | 'initDefaults';

/** In the order the hover lists them. */
export const INTERCEPTOR_KINDS: readonly InterceptorKind[] = ['initDefaults', 'load', 'prepare', 'validate', 'remove'];

/** The interface of each kind; an interceptor is of the kinds whose interfaces its class implements. */
export const INTERCEPTOR_INTERFACES: Readonly<Record<InterceptorKind, string>> = {
  prepare: 'de.hybris.platform.servicelayer.interceptor.PrepareInterceptor',
  validate: 'de.hybris.platform.servicelayer.interceptor.ValidateInterceptor',
  load: 'de.hybris.platform.servicelayer.interceptor.LoadInterceptor',
  remove: 'de.hybris.platform.servicelayer.interceptor.RemoveInterceptor',
  initDefaults: 'de.hybris.platform.servicelayer.interceptor.InitDefaultsInterceptor',
};

const KIND_OF_INTERFACE = new Map(Object.entries(INTERCEPTOR_INTERFACES).map(([kind, name]) => [name, kind as InterceptorKind]));

/** `InterceptorMapping` has `order` Integer.MAX_VALUE unless it's set. */
export const DEFAULT_INTERCEPTOR_ORDER = 2147483647;

/** An interceptor as a mapping names it: a bean name, or an inner bean. */
export interface InterceptorRef {
  /** The name written (`ref`), when it isn't an inner bean. */
  name?: string;
  /** The bean it is: the one that wins the name in the mapping's context, or the inner bean. */
  bean?: SpringBean;
  /** The bean's class (its own or a parent's). */
  className?: string;
  /** Where it's written: the `ref` value, or the inner bean. */
  location: Location;
}

export interface InterceptorMapping {
  /** The InterceptorMapping bean. */
  bean: SpringBean;
  /** Its place in the registry's list: the core context's beans first, then the global context's. */
  position: number;
  /** The type it's registered for: the value, or the type of a `T(…Model)._TYPECODE` expression. */
  typeCode?: string;
  /** The value as written, when it's an expression or a placeholder that this doesn't read. */
  typeCodeExpression?: string;
  /** The typeCode value. */
  typeCodeLocation?: Location;
  interceptor?: InterceptorRef;
  order: number;
  /** The order as written, when it's an expression or a placeholder this doesn't read (`order` is then the default). */
  orderExpression?: string;
  replaced: InterceptorRef[];
}

/** The kinds an interceptor's class is; `complete` false when a class on the way up couldn't be read. */
export interface InterceptorKinds {
  kinds: InterceptorKind[];
  complete: boolean;
}

/** One interceptor that runs for a type, with the mapping that brings it. */
export interface TypeInterceptor {
  mapping: InterceptorMapping;
  /** The type of the mapping: the type itself or a supertype. */
  declaredOn: string;
}

export interface TypeInterceptors {
  /** For each kind, the interceptors that run, in order. */
  byKind: Map<InterceptorKind, TypeInterceptor[]>;
  /** Mappings of the type or its supertypes whose interceptor's kind can't be told (its class isn't readable). */
  unknownKind: TypeInterceptor[];
  /** Interceptors taken out, with the mapping that replaces them. */
  replaced: { removed: TypeInterceptor; kind: InterceptorKind; by: TypeInterceptor }[];
}

/**
 * The kinds of an interceptor class, from its supertypes and theirs. `supertypes` gives a class's
 * direct superclass and interfaces, or undefined when the class can't be read.
 */
export function interceptorKinds(className: string, supertypes: (className: string) => readonly string[] | undefined): InterceptorKinds {
  const kinds = new Set<InterceptorKind>();
  let complete = true;
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name) || name === 'java.lang.Object') return;
    seen.add(name);
    const kind = KIND_OF_INTERFACE.get(name);
    // The kinds' interfaces extend Interceptor only: nothing further to find.
    if (kind) {
      kinds.add(kind);
      return;
    }
    const up = supertypes(name);
    if (!up) {
      complete = false;
      return;
    }
    for (const s of up) visit(s);
  };
  visit(className);
  return { kinds: INTERCEPTOR_KINDS.filter((k) => kinds.has(k)), complete };
}

/**
 * The type a mapping's typeCode value names: the value itself, or for
 * `#{T(a.b.ProductModel)._TYPECODE}` the Model's type (its `_TYPECODE` is its type's code);
 * undefined for other expressions and placeholders.
 */
export function interceptorTypeCode(value: string): string | undefined {
  const plain = value.trim();
  if (!/[#$]\{/.test(plain)) return plain || undefined;
  return /^#\{\s*T\(\s*(?:[\w$]+\.)*([\w$]+?)Model\s*\)\s*\._TYPECODE\s*\}$/.exec(plain)?.[1];
}

/** A literal int, or Spring's Ordered.HIGHEST/LOWEST_PRECEDENCE with a number added or taken away. */
function orderOf(value: string): number | undefined {
  const plain = value.trim();
  if (/^[+-]?\d+$/.test(plain)) return Number(plain);
  const match = /^#\{\s*T\(\s*org\.springframework\.core\.Ordered\s*\)\.(HIGHEST|LOWEST)_PRECEDENCE\s*(?:([+-])\s*(\d+)\s*)?\}$/.exec(plain);
  if (!match) return undefined;
  const base = match[1] === 'HIGHEST' ? -2147483648 : DEFAULT_INTERCEPTOR_ORDER;
  return base + (match[2] === '-' ? -Number(match[3]) : match[2] === '+' ? Number(match[3]) : 0);
}

/** The contexts whose InterceptorMapping beans the core context's registry gets. */
const REGISTRY_CONTEXTS = ['core', 'global'];

export class InterceptorIndex {
  /** Every mapping the registry gets, in its order. */
  readonly mappings: readonly InterceptorMapping[];
  private readonly byType = new Map<string, InterceptorMapping[]>();

  constructor(readonly spring: SpringIndex) {
    const mappings: InterceptorMapping[] = [];
    for (const contextId of REGISTRY_CONTEXTS) {
      for (const bean of spring.liveBeans(contextId)) {
        if (spring.classOf(bean, contextId) !== INTERCEPTOR_MAPPING_CLASS) continue;
        mappings.push(this.read(bean, contextId, mappings.length));
      }
    }
    this.mappings = mappings;
    for (const mapping of mappings) {
      if (!mapping.typeCode) continue;
      const key = mapping.typeCode.toLowerCase();
      this.byType.set(key, [...(this.byType.get(key) ?? []), mapping]);
    }
  }

  /** The mappings registered for this type itself (not its supertypes), in the registry's order. */
  mappingsOf(code: string): readonly InterceptorMapping[] {
    return this.byType.get(code.toLowerCase()) ?? [];
  }

  /** The mapping a bean is, if it's one the registry gets. */
  mappingOf(bean: SpringBean): InterceptorMapping | undefined {
    return this.mappings.find((m) => m.bean === bean);
  }

  /** What runs for a type, by kind, as the registry works it out; `kindsOf` tells an interceptor class's kinds. */
  interceptorsOf(types: TypeIndex, code: string, kindsOf: (className: string) => InterceptorKinds): TypeInterceptors {
    // Item first, the type itself last.
    const chain = [...types.superTypes(code).map((t) => t.code).reverse(), types.get(code)?.code ?? code];
    const all = chain.flatMap((declaredOn) => this.mappingsOf(declaredOn).map((mapping) => ({ mapping, declaredOn })));
    const result: TypeInterceptors = { byKind: new Map(), unknownKind: [], replaced: [] };
    const kindsOfMapping = new Map<InterceptorMapping, InterceptorKind[]>();
    for (const entry of all) {
      const className = entry.mapping.interceptor?.className;
      const found = className ? kindsOf(className) : { kinds: [], complete: false };
      if (found.kinds.length === 0) {
        if (entry.mapping.interceptor) result.unknownKind.push(entry);
        continue;
      }
      kindsOfMapping.set(entry.mapping, found.kinds);
    }
    for (const kind of INTERCEPTOR_KINDS) {
      // A stable sort by order, as OrderComparator.sort does.
      const ofKind = all.filter((e) => kindsOfMapping.get(e.mapping)?.includes(kind)).sort((a, b) => a.mapping.order - b.mapping.order);
      if (ofKind.length === 0) continue;
      const kept: TypeInterceptor[] = [];
      for (const entry of ofKind) {
        const by = ofKind.find((other) => other.mapping.replaced.some((r) => sameInterceptor(r, entry.mapping.interceptor)));
        if (by) result.replaced.push({ removed: entry, kind, by });
        else kept.push(entry);
      }
      if (kept.length) result.byKind.set(kind, kept);
    }
    return result;
  }

  private read(bean: SpringBean, contextId: string, position: number): InterceptorMapping {
    const file = this.spring.files.get(bean.file);
    const property = (name: string) => bean.properties?.find((p) => p.name === name)?.values ?? [];
    const ref = (value: SpringValue): InterceptorRef | undefined => {
      if (value.kind === 'ref') {
        const target = this.spring.resolve(contextId, value.name)?.bean;
        const className = target && this.spring.classOf(target, contextId);
        return { name: value.name, ...(target ? { bean: target } : {}), ...(className ? { className } : {}), location: value.location };
      }
      if (value.kind === 'bean') {
        const inner = file?.beans[value.bean];
        if (!inner) return undefined;
        const className = this.spring.classOf(inner, contextId);
        return { bean: inner, ...(className ? { className } : {}), location: inner.location };
      }
      return undefined;
    };
    const mapping: InterceptorMapping = { bean, position, order: DEFAULT_INTERCEPTOR_ORDER, replaced: [] };
    const typeCode = property('typeCode')[0];
    if (typeCode?.kind === 'value') {
      mapping.typeCodeLocation = typeCode.location;
      const value = typeCode.value.trim();
      const code = interceptorTypeCode(value);
      if (code) mapping.typeCode = code;
      if (/[#$]\{/.test(value)) mapping.typeCodeExpression = value;
    }
    const interceptor = property('interceptor')[0];
    const read = interceptor && ref(interceptor);
    if (read) mapping.interceptor = read;
    const order = property('order')[0];
    if (order?.kind === 'value') {
      const value = orderOf(order.value);
      if (value === undefined) mapping.orderExpression = order.value.trim();
      else mapping.order = value;
    }
    mapping.replaced = property('replacedInterceptors').flatMap((v) => ref(v) ?? []);
    return mapping;
  }
}

/** Whether a replaced interceptor is the mapping's: the same bean (by name, after aliases), as the registry compares objects. */
function sameInterceptor(replaced: InterceptorRef, interceptor: InterceptorRef | undefined): boolean {
  if (!interceptor) return false;
  if (replaced.bean && interceptor.bean) return replaced.bean === interceptor.bean;
  return replaced.name !== undefined && replaced.name === interceptor.name;
}
