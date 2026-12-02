// The beans Spring chooses from by type, for an injected field or setter: what @Autowired and
// @Inject resolve when no bean of the field's name is of its type, and a bare @Resource whose
// name no bean has. Read with javap in Spring 6.2.19 (spring-beans, as SAP Commerce 2211 ships it):
// - DefaultListableBeanFactory.findAutowireCandidates takes
//   BeanFactoryUtils.beanNamesForTypeIncludingAncestors: getBeanNamesForType of the context (each
//   bean definition that isn't abstract and whose type matches), then of each parent the names the
//   child doesn't have itself (containsLocalBean). isAutowireCandidate leaves out
//   autowire-candidate="false"; a self reference (the bean being made) counts only when nothing
//   else does.
// - With several, determineAutowireCandidate takes the one primary bean (determinePrimaryCandidate;
//   several primary ones are an error), then the one named as the dependency or with that name as
//   an alias (matchesBeanName), then the qualifier's (getSuggestedName), then @Priority, then the
//   only one that isn't a fallback; else NoUniqueBeanDefinitionException.
// - doResolveDependency takes the bean named as the dependency before all that, when it is of the
//   type and no other bean of the type is primary (hasPrimaryConflict).
// - AbstractBeanDefinition.overrideFrom gives a child definition its own primary and
//   autowire-candidate, not its parent's.
// Left out here: a FactoryBean (its bean is what getObjectType says, which the class doesn't), a
// bean a factory method makes (`factory-method`, `factory-bean`), a bean without a class, generic
// type arguments (GenericTypeAwareAutowireCandidateResolver matches them too), `<qualifier>`
// elements, default-autowire-candidates patterns, @Priority and @Fallback.
import type { JavaInjection } from '../java/javaInjections';
import type { Supertypes } from './populators';
import type { SpringIndex } from './springIndex';
import type { SpringBean } from './springXml';

export const FACTORY_BEAN = 'org.springframework.beans.factory.FactoryBean';

/** Types Spring resolves to several beans, or wraps (resolveMultipleBeans, the Optional and provider handling of resolveDependency). */
const NOT_ONE_BEAN = new Set([
  'java.util.Collection',
  'java.util.List',
  'java.util.Set',
  'java.util.SortedSet',
  'java.util.NavigableSet',
  'java.util.Map',
  'java.util.SortedMap',
  'java.util.NavigableMap',
  'java.util.Optional',
  'java.util.stream.Stream',
  'org.springframework.beans.factory.ObjectFactory',
  'org.springframework.beans.factory.ObjectProvider',
  'jakarta.inject.Provider',
  'javax.inject.Provider',
]);

/** Why an injection isn't looked up by type: undefined when it is. */
export type NoTypeLookup = 'named' | 'qualifier' | 'array' | 'generic' | 'several beans' | 'type not known';

/**
 * Whether Spring would look the injection up by type, and this can: not for `@Resource(name)` (by
 * name only), a `@Qualifier` (its candidates are the beans the qualifier matches; looked up by name),
 * an array, a type with type arguments or one Spring fills with several beans or wraps, nor a type
 * whose qualified name the file doesn't tell (`qualified` undefined).
 */
export function noTypeLookup(injection: JavaInjection, qualified: string | undefined): NoTypeLookup | undefined {
  if (injection.annotation === 'Resource' && injection.resourceName) return 'named';
  if (injection.annotation !== 'Resource' && injection.qualifier) return 'qualifier';
  if (injection.array) return 'array';
  if (qualified && NOT_ONE_BEAN.has(qualified)) return 'several beans';
  if (injection.generic) return 'generic';
  if (!qualified) return 'type not known';
  return undefined;
}

export interface BeanCandidate {
  bean: SpringBean;
  /** The context that registers it. */
  context: string;
  /** Its class: the bean's or its parent definition's. */
  className: string;
}

export interface BeanTypeStats {
  /** Bean definitions indexed, over every context. */
  beans: number;
  /** Left out: a factory makes them, or they have no class. */
  withoutClass: number;
  /** Left out: FactoryBeans. */
  factoryBeans: number;
  /** Left out: autowire-candidate="false". */
  notCandidates: number;
  /** Classes whose supertypes were asked for (the bean classes and theirs). */
  classesRead: number;
  /** Of them, the ones that couldn't be read (a JDK class, one nowhere). */
  unreadable: number;
  /** Entries of the index: a bean under each of its types. */
  entries: number;
}

/** The beans of each context by every type they are of (their class, its superclasses and interfaces). */
export class BeanTypeIndex {
  constructor(
    readonly spring: SpringIndex,
    private readonly byContext: ReadonlyMap<string, ReadonlyMap<string, readonly BeanCandidate[]>>,
    /** Every class whose supertypes the index was built from: a change to one makes it stale. */
    readonly classes: ReadonlySet<string>,
    readonly stats: BeanTypeStats,
  ) {}

  /** The beans of a type in a context and its parents; a parent's bean whose name a context below it registers again is hidden. */
  candidates(contextId: string, type: string): BeanCandidate[] {
    const found: BeanCandidate[] = [];
    const below: string[] = [];
    for (let id: string | undefined = contextId; id; id = this.spring.context(id)?.parent) {
      for (const candidate of this.byContext.get(id)?.get(type) ?? []) {
        const name = candidate.bean.names[0];
        if (name && below.some((c) => this.spring.hasOwnName(c, name))) continue;
        found.push(candidate);
      }
      below.push(id);
    }
    return found;
  }
}

/**
 * Builds the index, yielding after every `batch` classes read, so that the caller can let other
 * work in between. Reading the supertypes is what costs.
 */
export function* buildBeanTypeIndex(spring: SpringIndex, supertypes: Supertypes, batch = 50): Generator<void, BeanTypeIndex, void> {
  const ancestors = new Map<string, readonly string[]>();
  const stats: BeanTypeStats = { beans: 0, withoutClass: 0, factoryBeans: 0, notCandidates: 0, classesRead: 0, unreadable: 0, entries: 0 };
  let sinceYield = 0;
  const read = (className: string): readonly string[] | undefined => {
    stats.classesRead++;
    sinceYield++;
    const up = supertypes(className);
    if (!up) stats.unreadable++;
    return up;
  };
  /** A class and every type above it (java.lang.Object left out), as far as they can be read. */
  const visiting = new Set<string>();
  const typesOf = (className: string): readonly string[] => {
    const known = ancestors.get(className);
    if (known) return known;
    // A cycle (only in broken code): the class alone.
    if (visiting.has(className)) return [className];
    visiting.add(className);
    const all = new Set<string>([className]);
    for (const up of read(className) ?? []) {
      if (up !== 'java.lang.Object') for (const type of typesOf(up)) all.add(type);
    }
    visiting.delete(className);
    const list = [...all];
    ancestors.set(className, list);
    return list;
  };

  const byContext = new Map<string, Map<string, BeanCandidate[]>>();
  for (const context of spring.contexts) {
    const types = new Map<string, BeanCandidate[]>();
    byContext.set(context.id, types);
    for (const bean of spring.ownBeans(context.id)) {
      stats.beans++;
      if (bean.autowireCandidate === false) {
        stats.notCandidates++;
        continue;
      }
      const className = bean.factory ? undefined : spring.classOf(bean, context.id);
      if (!className) {
        stats.withoutClass++;
        continue;
      }
      const all = typesOf(className);
      if (all.includes(FACTORY_BEAN)) {
        stats.factoryBeans++;
        continue;
      }
      const candidate: BeanCandidate = { bean, context: context.id, className };
      for (const type of all) {
        const list = types.get(type);
        if (list) list.push(candidate);
        else types.set(type, [candidate]);
        stats.entries++;
      }
      if (sinceYield >= batch) {
        sinceYield = 0;
        yield;
      }
    }
  }
  return new BeanTypeIndex(spring, byContext, new Set(ancestors.keys()), stats);
}

/** Runs a build to its end at once (tests, the command line). */
export function buildBeanTypeIndexNow(spring: SpringIndex, supertypes: Supertypes): BeanTypeIndex {
  const steps = buildBeanTypeIndex(spring, supertypes, Infinity);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

export interface BeanChoice {
  /** One bean, or the several Spring can't choose between (all shown). */
  beans: readonly BeanCandidate[];
  how: 'primary' | 'only' | 'several';
}

/**
 * The bean Spring injects among the candidates of the type, as determineAutowireCandidate picks it,
 * for a dependency no bean of its name answers (the caller handles that one): the one primary
 * bean, else the only one; else all of them (or all the primary ones), `how` 'several'.
 * `self` tells a bean of the class being injected, which counts only when no other bean does.
 */
export function chooseByType(candidates: readonly BeanCandidate[], self: (candidate: BeanCandidate) => boolean = () => false): BeanChoice | undefined {
  const others = candidates.filter((c) => !self(c));
  const pool = others.length ? others : candidates;
  if (!pool.length) return undefined;
  const primary = pool.filter((c) => c.bean.primary);
  if (primary.length === 1) return { beans: primary, how: 'primary' };
  if (primary.length > 1) return { beans: primary, how: 'several' };
  return pool.length === 1 ? { beans: pool, how: 'only' } : { beans: pool, how: 'several' };
}

/** Whether another bean of the type is primary, so that the bean named as the dependency isn't taken by its name (hasPrimaryConflict). */
export function hasPrimaryConflict(candidates: readonly BeanCandidate[], bean: SpringBean): boolean {
  return candidates.some((c) => c.bean.primary && c.bean !== bean);
}
