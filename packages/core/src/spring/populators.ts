// Converters and populators: what a converter runs, assembled the way the platform does it (read
// in platformservices' sources, 2211, the same class files on both reference projects):
// - a converter (AbstractPopulatingConverter) and a populator list (DefaultPopulatorList) are both
//   a PopulatorList; their `populators` is the bean definition's list, merged with the parent
//   definitions' where the list has merge="true" (Spring's bean definition inheritance); a ref to
//   a <util:list> gives its items, a ref to anything else gives that one bean (the platform's own
//   test sets a converter's populators to a populator list that way). When the bean is made, its
//   @PostConstruct takes out duplicates (the first one stays);
// - ModifyPopulatorList beans (`list`, `add`, `remove`) are applied by
//   ModifyPopulatorListBeanPostProcessor, a bean of the core context (converters-spring.xml), when
//   each ModifyPopulatorList bean is made: so in the order the context lists its beans. It takes
//   every PopulatorList bean of its own bean factory (none of a parent or child context) whose
//   chain of parent names (the names as written, each looked up with getBeanDefinition) has the
//   name of the `list` bean, the bean itself included, and on each removes `remove` (the first
//   one, by object) and then appends `add`, without checking whether it's in the list already;
// - configurable populators (ModifiableConfigurablePopulator) hold a populator per option; the
//   ConfigurablePopulatorModification beans (`target`, `key`, `add`, `remove`) are applied by
//   ModifableConfigurablePopulatorPostProcessor the same way: `add` sets the option's populator
//   (replacing the one it had), `remove` takes the option out only while it has that populator.
//   Which options run, and in what order, is up to the caller.
// Web contexts: a post processor reacts to the modification beans of its own bean factory and
// finds the target among that factory's own PopulatorList beans, by object. So a web context's
// modification never changes a converter of the core context, with or without a post processor of
// its own; a converter declared in the web context is changed only if that context declares the
// post processor. And then every PopulatorList bean of that context needs its chain of parent names
// inside the context: else the first modification bean fails (NoSuchBeanDefinitionException from
// getBeanDefinition) and the web application doesn't start. Confirmed on a started 2211 server
// (Spring 6.2.19) in a storefront's root web context; the configurable post processor uses the same
// ChildBeanPostProcessorStrategy, read in the class files only. The index says a web application
// doesn't start only for that case: a parent name that is a bean of a parent context. It leaves out
// an alias as a parent name (getBeanDefinition doesn't follow aliases, but that wasn't run) and a
// name it doesn't know anywhere (the index isn't complete: no platform on disk, a jar not read).
// A ListMergeDirective into a converter's `populators` (a property or a field) adds to it too: when
// the converter is made, so before every ModifyPopulatorList (each one's `list` makes it first),
// unless its depends-on is an alias, when it's applied as the directive bean is made.
import type { Location } from '../text';
import { mergeIntoList } from './listMerge';
import type { MergeApplication, MergeDirectiveIndex } from './mergeDirectives';
import type { SpringIndex } from './springIndex';
import type { SpringBean, SpringProperty, SpringValue } from './springXml';

export const POPULATOR_LIST_INTERFACE = 'de.hybris.platform.converters.PopulatorList';
export const CONFIGURABLE_POPULATOR_INTERFACE = 'de.hybris.platform.converters.ModifiableConfigurablePopulator';
export const MODIFY_POPULATOR_LIST_CLASS = 'de.hybris.platform.converters.impl.ModifyPopulatorList';
export const POPULATOR_MODIFICATION_CLASS = 'de.hybris.platform.converters.config.ConfigurablePopulatorModification';
export const LIST_PROCESSOR_CLASS = 'de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor';
export const CONFIGURABLE_PROCESSOR_CLASS = 'de.hybris.platform.converters.impl.ModifableConfigurablePopulatorPostProcessor';

/** Classes of these kinds, for when the class files can't be read (the platform isn't built, or the jars aren't read yet). */
const KNOWN: Readonly<Record<string, readonly string[]>> = {
  [POPULATOR_LIST_INTERFACE]: ['de.hybris.platform.converters.impl.AbstractPopulatingConverter', 'de.hybris.platform.converters.impl.DefaultPopulatorList'],
  [CONFIGURABLE_POPULATOR_INTERFACE]: [
    'de.hybris.platform.converters.impl.DefaultModifableConfigurablePopulator',
    'de.hybris.platform.commercefacades.converter.impl.DefaultConfigurablePopulator',
    'de.hybris.platform.commercefacades.converter.impl.AbstractModifiableConfigurablePopulator',
  ],
  [POPULATOR_MODIFICATION_CLASS]: ['de.hybris.platform.commercefacades.converter.config.ConfigurablePopulatorModification'],
};

/** A class's direct superclass and interfaces, or undefined when it can't be read. */
export type Supertypes = (className: string) => readonly string[] | undefined;

/** Whether a class is `type` or extends or implements it; undefined when that can't be told (a class on the way up can't be read). */
export function isClassOf(className: string, type: string, supertypes: Supertypes): boolean | undefined {
  const seen = new Set<string>();
  let complete = true;
  const visit = (name: string): boolean => {
    if (name === type || KNOWN[type]?.includes(name)) return true;
    if (seen.has(name) || name === 'java.lang.Object') return false;
    seen.add(name);
    const up = supertypes(name);
    if (!up) {
      complete = false;
      return false;
    }
    return up.some(visit);
  };
  return visit(className) ? true : complete ? false : undefined;
}

/** A populator as a list or a modification names it: a bean name, or an inner bean. */
export interface PopulatorRef {
  /** The name written, when it isn't an inner bean. */
  name?: string;
  /** The bean it is: the one that wins the name in the context, or the inner bean. */
  bean?: SpringBean;
  className?: string;
  /** Where it's written. */
  location: Location;
}

/** A ModifyPopulatorList or ConfigurablePopulatorModification bean, or a ListMergeDirective into `populators`. */
export interface PopulatorModification {
  bean: SpringBean;
  kind: 'list' | 'configurable' | 'merge';
  /** For a merge directive: how it's applied. */
  merge?: MergeApplication;
  context: string;
  /** Its place among the context's beans: they're applied in this order. */
  position: number;
  /** `list`, or `target` of a configurable one. */
  target?: PopulatorRef;
  add?: PopulatorRef;
  remove?: PopulatorRef;
  /** The option of a configurable one. */
  key?: string;
  /** Why it changes nothing, when it doesn't. */
  noEffect?: string;
}

export interface PopulatorEntry {
  populator: PopulatorRef;
  /** The definition whose `populators` list has it: the bean itself or a parent. */
  declaredIn?: SpringBean;
  addedBy?: PopulatorModification;
  /** It was in the list already when it was added: it runs twice. */
  again?: boolean;
}

/** Two modifications whose order isn't certain (neither extension requires the other) and matters for this bean. */
export interface UncertainOrder {
  first: PopulatorModification;
  second: PopulatorModification;
}

interface Assembled {
  bean: SpringBean;
  /** The context the bean is made in. */
  context: string;
  /** The modifications applied to it, in order. */
  applied: PopulatorModification[];
  uncertain: UncertainOrder[];
  /** A `remove` that found nothing to take out. */
  missed: { populator: PopulatorRef; by: PopulatorModification }[];
  /** Why the populators aren't all known: a value that isn't read. */
  unread?: string;
}

/** A converter or populator list: its populators in the order they run. */
export interface ConverterPopulators extends Assembled {
  kind: 'list';
  populators: PopulatorEntry[];
  removed: { entry: PopulatorEntry; by: PopulatorModification }[];
  /** Declared more than once: the converter keeps the first. */
  duplicates: PopulatorRef[];
}

export interface PopulatorOption {
  key: string;
  populator: PopulatorRef;
  declaredIn?: SpringBean;
  addedBy?: PopulatorModification;
}

/** A configurable populator: a populator per option. */
export interface ConfigurablePopulators extends Assembled {
  kind: 'configurable';
  options: PopulatorOption[];
  /** Options whose populator a modification replaced, or took out. */
  replaced: { option: PopulatorOption; by: PopulatorModification }[];
  removed: { option: PopulatorOption; by: PopulatorModification }[];
}

export type AssembledPopulators = ConverterPopulators | ConfigurablePopulators;

export interface ContextPopulators {
  context: string;
  /** Whether the context has the post processor that applies ModifyPopulatorList beans, and the one for configurable populators. */
  appliesLists: boolean;
  appliesConfigurable: boolean;
  assembled: Map<SpringBean, AssembledPopulators>;
  /** Every modification bean of the context, in order. */
  modifications: PopulatorModification[];
  /** Modifications that change nothing, by the bean their target names. */
  notApplied: Map<SpringBean, PopulatorModification[]>;
  /**
   * Converters, lists and configurable populators whose chain of parent names leaves the context,
   * by what the name is: a bean of a parent context (the post processor of a web context fails on
   * it, and the web application doesn't start: seen on a started server), an alias of this
   * context (getBeanDefinition doesn't follow aliases: read in the class files only), or a name
   * the index doesn't know (it isn't complete: that proves nothing).
   */
  brokenChains: BrokenChain[];
}

/** A chain of parent names that leaves the context, at `name`. */
export interface BrokenChain {
  bean: SpringBean;
  name: string;
  kind: 'parentContext' | 'alias' | 'unknown';
}

/** Where a populator is: a converter or list (with its place) or a configurable populator (with the option). */
export interface PopulatorContainer {
  container: AssembledPopulators;
  /** Its place in a list, from 0. */
  position?: number;
  option?: string;
}

const KNOWN_CLASSES = new Set(Object.values(KNOWN).flat());

type Identity = SpringBean | string;
const identity = (ref: PopulatorRef): Identity => ref.bean ?? ref.name ?? '';

export class PopulatorIndex {
  private readonly contexts = new Map<string, ContextPopulators>();

  constructor(
    readonly spring: SpringIndex,
    private readonly supertypes: Supertypes,
    /** The merge directives, which can add to a converter's `populators` too. */
    readonly merges?: MergeDirectiveIndex,
  ) {}

  /** What a context assembles. */
  of(contextId: string): ContextPopulators {
    let found = this.contexts.get(contextId);
    if (!found) {
      found = this.build(contextId);
      this.contexts.set(contextId, found);
    }
    return found;
  }

  /** What the bean a name stands for in a context runs, worked out in the context the bean is made in. */
  forName(contextId: string, name: string): AssembledPopulators | undefined {
    const resolution = this.spring.resolve(contextId, name);
    const bean = resolution?.bean;
    const where = resolution?.steps.at(-1)?.context;
    return bean && where ? this.forBean(where, bean) : undefined;
  }

  forBean(contextId: string, bean: SpringBean): AssembledPopulators | undefined {
    return this.of(contextId).assembled.get(bean);
  }

  /** The converters, lists and configurable populators of a context and its parents that have this bean. */
  containersOf(contextId: string, bean: SpringBean): PopulatorContainer[] {
    const found: PopulatorContainer[] = [];
    for (let id: string | undefined = contextId; id; id = this.spring.context(id)?.parent) {
      for (const assembled of this.of(id).assembled.values()) {
        if (assembled.kind === 'list') {
          assembled.populators.forEach((e, position) => e.populator.bean === bean && found.push({ container: assembled, position }));
        } else {
          for (const o of assembled.options) if (o.populator.bean === bean) found.push({ container: assembled, option: o.key });
        }
      }
    }
    return found;
  }

  private build(contextId: string): ContextPopulators {
    const spring = this.spring;
    const live = spring.liveBeans(contextId);
    const classes = new Map(live.map((b) => [b, spring.classOf(b, contextId)]));
    const hasBean = (className: string) => [...classes.values()].includes(className);
    const result: ContextPopulators = {
      context: contextId,
      // The core context has it from platformservices; without the platform on disk it isn't seen, but is there.
      appliesLists: contextId === 'core' || hasBean(LIST_PROCESSOR_CLASS),
      appliesConfigurable: contextId === 'core' || hasBean(CONFIGURABLE_PROCESSOR_CLASS),
      assembled: new Map(),
      modifications: [],
      notApplied: new Map(),
      brokenChains: [],
    };
    const isA = (className: string | undefined, type: string) => (className ? isClassOf(className, type, this.supertypes) : undefined);

    const chains = new Map(live.map((b) => [b, this.definitions(b, contextId)]));

    // The converters, lists and configurable populators, as declared.
    for (const bean of live) {
      const definitions = chains.get(bean)!;
      const populators = this.firstProperty(definitions, 'populators');
      const className = classes.get(bean);
      if (!populators && !(className && KNOWN_CLASSES.has(className))) continue;
      const kind = this.kindOf(className, populators?.property, isA);
      if (kind === 'list') result.assembled.set(bean, this.declaredList(bean, contextId, definitions));
      else if (kind === 'configurable') result.assembled.set(bean, this.declaredOptions(bean, contextId, definitions));
    }

    // The modifications, in the order the context makes its beans. A class that can't be read counts by its name only.
    const isModification = (className: string | undefined, type: string) => {
      const is = isA(className, type);
      return is === true || (is === undefined && className?.slice(className.lastIndexOf('.')) === type.slice(type.lastIndexOf('.')));
    };
    live.forEach((bean, position) => {
      const definitions = chains.get(bean)!;
      const className = classes.get(bean);
      const kind =
        this.firstProperty(definitions, 'list') && isModification(className, MODIFY_POPULATOR_LIST_CLASS)
          ? 'list'
          : this.firstProperty(definitions, 'target') && isModification(className, POPULATOR_MODIFICATION_CLASS)
            ? 'configurable'
            : undefined;
      if (!kind) return;
      const ref = (name: string) => {
        const found = this.firstProperty(definitions, name);
        const value = found?.property.values?.[0];
        return value && found ? this.ref(value, contextId, found.definition) : undefined;
      };
      const modification: PopulatorModification = { bean, kind, context: contextId, position };
      const target = ref(kind === 'list' ? 'list' : 'target');
      const add = ref('add');
      const remove = ref('remove');
      if (target) modification.target = target;
      if (add) modification.add = add;
      if (remove) modification.remove = remove;
      if (kind === 'configurable') {
        const key = this.firstProperty(definitions, 'key')?.property.values?.[0];
        if (key?.kind === 'value') modification.key = key.value.trim();
      }
      result.modifications.push(modification);
    });

    // Each one applied to its target and to the beans whose parent chain names it.
    const names = new Map<SpringBean, Set<string>>();
    for (const bean of result.assembled.keys()) {
      const chain = this.nameChain(bean, contextId, live.indexOf(bean));
      names.set(bean, chain.names);
      if (chain.broken) result.brokenChains.push({ bean, name: chain.broken, kind: this.brokenKind(contextId, chain.broken) });
    }
    // Merge directives into `populators`: those applied when the converter is made come first; the others where the directive bean is.
    const steps: { position: number; run: () => void }[] = [];
    for (const [bean, assembled] of result.assembled) {
      if (assembled.kind !== 'list' || !this.merges) continue;
      for (const application of this.merges.applicationsTo(contextId, bean, 'populators')) {
        const merge = this.mergeModification(application, contextId);
        if (application.when === 'target') applyMerge(assembled, merge, this.mergeProbes(contextId));
        else steps.push({ position: live.indexOf(application.directive.bean), run: () => applyMerge(assembled, merge, this.mergeProbes(contextId)) });
      }
    }
    for (const modification of result.modifications) steps.push({ position: modification.position, run: () => this.apply(result, modification, contextId, names) });
    for (const step of steps.sort((a, b) => a.position - b.position)) step.run();
    for (const assembled of result.assembled.values()) assembled.uncertain = this.uncertainOrders(assembled);
    return result;
  }

  /** A merge directive into `populators`, as a change of the list. */
  private mergeModification(application: MergeApplication, contextId: string): PopulatorModification {
    const { directive } = application;
    const modification: PopulatorModification = { bean: directive.bean, kind: 'merge', merge: application, context: contextId, position: directive.position };
    const add = directive.add;
    if (add && !add.items && add.text === undefined) {
      modification.add = { ...(add.name ? { name: add.name } : {}), ...(add.bean ? { bean: add.bean } : {}), ...(add.className ? { className: add.className } : {}), location: add.location ?? directive.bean.location };
    }
    return modification;
  }

  /** What SortListProcessor compares, for a converter's populators. */
  private mergeProbes(contextId: string) {
    return {
      key: (e: PopulatorEntry) => identity(e.populator),
      bean: (name: string) => this.spring.resolve(contextId, name)?.bean,
      value: (text: string) => `value:${text}`,
      isA: (e: PopulatorEntry, className: string) => {
        const own = e.populator.className;
        return own ? isClassOf(own, className, this.supertypes) : undefined;
      },
    };
  }

  /** A ModifyPopulatorList or ConfigurablePopulatorModification applied to its target and the beans whose parent chain names it. */
  private apply(result: ContextPopulators, modification: PopulatorModification, contextId: string, names: Map<SpringBean, Set<string>>): void {
    const spring = this.spring;
    const target = modification.target?.bean;
    const noEffect = (why: string) => {
      modification.noEffect = why;
      if (target) result.notApplied.set(target, [...(result.notApplied.get(target) ?? []), modification]);
    };
    const processor = modification.kind === 'list' ? 'ModifyPopulatorListBeanPostProcessor' : 'ModifableConfigurablePopulatorPostProcessor';
    const wanted = modification.kind === 'list' ? 'list' : 'configurable';
    const here = spring.context(contextId);
    const label = here?.label ?? contextId;
    const applies = modification.kind === 'list' ? result.appliesLists : result.appliesConfigurable;
    // A web context's post processor looks up the parent names of every bean of its kind first: one that is a bean of a parent
    // context fails every modification, and the web application doesn't start. Only that case, as a started server showed it.
    const broken = applies && here?.kind === 'web' ? result.brokenChains.find((b) => b.kind === 'parentContext' && result.assembled.get(b.bean)?.kind === wanted) : undefined;
    if (broken) {
      const beans = modification.kind === 'list' ? 'converter and populator list' : 'configurable populator';
      const owner = broken.bean.names[0] ? `\`${broken.bean.names[0]}\`` : `a bean without a name (${broken.bean.extension})`;
      noEffect(
        `the web application doesn't start: its ${processor} looks up the parent of every ${beans} in the ${label} only, and ${owner}'s parent \`${broken.name}\` is a bean of the ${spring.context(spring.resolve(contextId, broken.name)?.steps[0]?.context ?? '')?.label ?? 'parent context'} (NoSuchBeanDefinitionException)${modification.kind === 'configurable' ? '; read in the class files, not tried on a started server' : ''}`,
      );
      return;
    }
    const name = target?.names[0];
    // A bean of a parent context: the post processor finds the target among its own context's beans only.
    if (target && name && spring.definitionIn(contextId, name) !== target) {
      const where = spring.contextsOf(target.file).map((c) => spring.context(c)?.label ?? c)[0];
      noEffect(
        `its ${modification.kind === 'list' ? 'list' : 'target'} is a bean of the ${where ?? 'another context'}, which ${here?.kind === 'web' ? 'a web context' : `the ${label}`} can't change, even with a ${processor} of its own`,
      );
      return;
    }
    if (!applies) {
      noEffect(`the ${label} has no ${processor}`);
      return;
    }
    if (!target) {
      noEffect(modification.target ? `no bean \`${modification.target.name}\`` : `it names no ${modification.kind === 'list' ? 'list' : 'target'}`);
      return;
    }
    if (!name) {
      noEffect(`its ${modification.kind === 'list' ? 'list' : 'target'} has no name, so the ${processor} doesn't find it among the beans of the ${label}`);
      return;
    }
    if (result.assembled.get(target)?.kind !== wanted) {
      noEffect(`\`${name}\` isn't a ${modification.kind === 'list' ? 'converter or populator list' : 'configurable populator'}`);
      return;
    }
    for (const [bean, assembled] of result.assembled) {
      if (assembled.kind !== wanted || !names.get(bean)?.has(name)) continue;
      if (assembled.kind === 'list') applyToList(assembled, modification);
      else applyToOptions(assembled, modification);
    }
  }

  /** A list or a configurable populator: by the class, else by the shape of `populators` (a list or a map). */
  private kindOf(className: string | undefined, populators: SpringProperty | undefined, isA: (c: string | undefined, t: string) => boolean | undefined): 'list' | 'configurable' | undefined {
    const list = isA(className, POPULATOR_LIST_INTERFACE);
    if (list) return 'list';
    const configurable = isA(className, CONFIGURABLE_POPULATOR_INTERFACE);
    if (configurable) return 'configurable';
    if (list === false && configurable === false) return undefined;
    if (populators?.entries) return 'configurable';
    return populators?.values ? 'list' : undefined;
  }

  /** The bean and its parent definitions, nearest first, as Spring merges them (a parent named by an alias, or in a parent context). */
  private definitions(bean: SpringBean, contextId: string): SpringBean[] {
    const chain = [bean];
    let current = bean;
    let context: string | undefined = contextId;
    while (current.parent && context && chain.length < 10) {
      let parent: SpringBean | undefined = this.spring.resolve(context, current.parent)?.bean;
      // A parent of the same name is the parent context's bean.
      if (parent === current || current.parent === current.names[0]) {
        context = this.spring.context(context)?.parent;
        parent = context ? this.spring.resolve(context, current.parent)?.bean : undefined;
      }
      if (!parent || chain.includes(parent)) break;
      chain.push(parent);
      current = parent;
    }
    return chain;
  }

  /** The nearest definition that sets a property, and the property. */
  private firstProperty(definitions: readonly SpringBean[], name: string): { definition: SpringBean; property: SpringProperty } | undefined {
    for (const definition of definitions) {
      const property = definition.properties?.find((p) => p.name === name);
      if (property) return { definition, property };
    }
    return undefined;
  }

  /** What a parent name that isn't a definition of the context is: see `brokenChains`. */
  private brokenKind(contextId: string, name: string): BrokenChain['kind'] {
    const found = this.spring.resolve(contextId, name);
    const first = found?.steps[0];
    if (!found?.bean || !first) return 'unknown';
    if (first.context !== contextId) return 'parentContext';
    return first.kind === 'alias' ? 'alias' : 'unknown';
  }

  /**
   * The names the post processor finds for a bean: its name, then each parent name as written,
   * each looked up in this context only (getBeanDefinition). `broken` is a name that isn't a
   * bean name of this context (an alias, a bean of a parent context, or a name the index doesn't know).
   */
  private nameChain(bean: SpringBean, contextId: string, position: number): { names: Set<string>; broken?: string } {
    const names = new Set([bean.names[0] ?? `#${position}`]);
    let current = bean;
    while (current.parent) {
      if (names.has(current.parent)) return { names };
      names.add(current.parent);
      const next = this.spring.definitionIn(contextId, current.parent);
      if (!next) return { names, broken: current.parent };
      current = next;
    }
    return { names };
  }

  /** A value as a populator, resolved in the context; an inner bean is in the file of the definition that has it. */
  private ref(value: SpringValue, contextId: string, definition: SpringBean): PopulatorRef | undefined {
    if (value.kind === 'ref') {
      const bean = this.spring.resolve(contextId, value.name)?.bean;
      const className = bean && this.spring.classOf(bean, contextId);
      return { name: value.name, ...(bean ? { bean } : {}), ...(className ? { className } : {}), location: value.location };
    }
    if (value.kind === 'bean') {
      const inner = this.spring.files.get(definition.file)?.beans[value.bean];
      if (!inner) return undefined;
      const className = this.spring.classOf(inner, contextId);
      return { bean: inner, ...(className ? { className } : {}), location: inner.location };
    }
    return undefined;
  }

  /** A converter's or list's populators as declared: merged with the parents' lists where merge="true", duplicates taken out. */
  private declaredList(bean: SpringBean, contextId: string, definitions: readonly SpringBean[]): ConverterPopulators {
    const result: ConverterPopulators = { kind: 'list', bean, context: contextId, populators: [], removed: [], duplicates: [], applied: [], uncertain: [], missed: [] };
    const collect = (from: number): PopulatorEntry[] => {
      for (let i = from; i < definitions.length; i++) {
        const definition = definitions[i]!;
        const property = definition.properties?.find((p) => p.name === 'populators');
        if (!property) continue;
        const own = this.items(property, contextId, definition, result).map((populator) => ({ populator, declaredIn: definition }));
        return property.merge ? [...collect(i + 1), ...own] : own;
      }
      return [];
    };
    const seen = new Set<Identity>();
    for (const entry of collect(0)) {
      const key = identity(entry.populator);
      if (seen.has(key)) {
        result.duplicates.push(entry.populator);
        continue;
      }
      seen.add(key);
      result.populators.push(entry);
    }
    return result;
  }

  /** The populators a `populators` property gives: its list's items, or a ref's (a <util:list>'s items, or the one bean). */
  private items(property: SpringProperty, contextId: string, definition: SpringBean, into: Assembled): PopulatorRef[] {
    const values = property.values ?? [];
    if (!property.collection && values.length === 1 && values[0]!.kind === 'ref') {
      const ref = this.ref(values[0]!, contextId, definition);
      const list = ref?.bean;
      if (list && (list.element.endsWith(':list') || list.element.endsWith(':set'))) {
        return (list.items ?? []).flatMap((v) => (v.kind === 'value' ? [] : (this.ref(v, contextId, list) ?? [])));
      }
      return ref ? [ref] : [];
    }
    if (!property.collection && values[0]?.kind === 'value') {
      into.unread = `\`populators\` is \`${values[0].value.trim()}\``;
      return [];
    }
    return values.flatMap((v) => (v.kind === 'value' ? [] : (this.ref(v, contextId, definition) ?? [])));
  }

  /** A configurable populator's options as declared: the parents' maps first where merge="true", a later key replacing an earlier one. */
  private declaredOptions(bean: SpringBean, contextId: string, definitions: readonly SpringBean[]): ConfigurablePopulators {
    const result: ConfigurablePopulators = { kind: 'configurable', bean, context: contextId, options: [], replaced: [], removed: [], applied: [], uncertain: [], missed: [] };
    const collect = (from: number): PopulatorOption[] => {
      for (let i = from; i < definitions.length; i++) {
        const definition = definitions[i]!;
        const property = definition.properties?.find((p) => p.name === 'populators');
        if (!property) continue;
        if (!property.entries) {
          if (property.values?.length) result.unread = '`populators` is not a `<map>`';
          return [];
        }
        const own = property.entries.flatMap((e) => {
          const populator = this.ref(e.value, contextId, definition);
          return populator ? [{ key: e.key, populator, declaredIn: definition }] : [];
        });
        if (!property.merge) return own;
        const merged = collect(i + 1);
        for (const option of own) {
          const at = merged.findIndex((o) => o.key === option.key);
          if (at >= 0) merged[at] = option;
          else merged.push(option);
        }
        return merged;
      }
      return [];
    };
    result.options = collect(0);
    return result;
  }

  /** Pairs of applied modifications from extensions that don't require each other, where their order changes the result. */
  private uncertainOrders(assembled: AssembledPopulators): UncertainOrder[] {
    const found: UncertainOrder[] = [];
    const { applied } = assembled;
    const independent = (a: string, b: string) => a !== b && !this.spring.dependsOn(a, b) && !this.spring.dependsOn(b, a);
    const same = (a: PopulatorRef | undefined, b: PopulatorRef | undefined) => a !== undefined && b !== undefined && identity(a) === identity(b);
    for (let i = 0; i < applied.length; i++) {
      for (let j = i + 1; j < applied.length; j++) {
        const first = applied[i]!;
        const second = applied[j]!;
        if (!independent(first.bean.extension, second.bean.extension)) continue;
        // A merge directive applied when the converter is made comes before every other change, whatever the load order.
        const early = (m: PopulatorModification) => m.kind === 'merge' && m.merge?.when === 'target';
        if (early(first) !== early(second)) continue;
        const matters =
          assembled.kind === 'list'
            ? (first.add && second.add) || same(first.add, second.remove) || same(first.remove, second.add)
            : first.key === second.key;
        if (matters) found.push({ first, second });
      }
    }
    return found;
  }
}

/** A ListMergeDirective into `populators`: append `add` and place it as the directive says. */
function applyMerge(list: ConverterPopulators, modification: PopulatorModification, probes: Parameters<typeof mergeIntoList<PopulatorEntry>>[4]): void {
  list.applied.push(modification);
  const { add, merge } = modification;
  const directive = merge!.directive;
  if (!add) return;
  const again = list.populators.some((e) => identity(e.populator) === identity(add));
  const entry: PopulatorEntry = { populator: add, addedBy: modification, ...(again ? { again } : {}) };
  Object.assign(merge!, mergeIntoList(list.populators, entry, directive.after, directive.before, probes));
}

/** ModifyPopulatorListBeanPostProcessor: remove the first one that is `remove`, then append `add`. */
function applyToList(list: ConverterPopulators, modification: PopulatorModification): void {
  list.applied.push(modification);
  const { add, remove } = modification;
  if (remove) {
    const at = list.populators.findIndex((e) => identity(e.populator) === identity(remove));
    if (at >= 0) list.removed.push({ entry: list.populators.splice(at, 1)[0]!, by: modification });
    else list.missed.push({ populator: remove, by: modification });
  }
  if (add) {
    const again = list.populators.some((e) => identity(e.populator) === identity(add));
    list.populators.push({ populator: add, addedBy: modification, ...(again ? { again } : {}) });
  }
}

/** DefaultModifableConfigurablePopulator.applyModification: `add` sets the option, else `remove` takes it out while it has that populator. */
function applyToOptions(configurable: ConfigurablePopulators, modification: PopulatorModification): void {
  configurable.applied.push(modification);
  const { add, remove, key } = modification;
  if (key === undefined) return;
  const at = configurable.options.findIndex((o) => o.key === key);
  if (add) {
    const option = { key, populator: add, addedBy: modification };
    if (at >= 0) {
      configurable.replaced.push({ option: configurable.options[at]!, by: modification });
      configurable.options[at] = option;
    } else configurable.options.push(option);
  } else if (remove) {
    const current = configurable.options[at];
    if (current && identity(current.populator) === identity(remove)) {
      configurable.removed.push({ option: current, by: modification });
      configurable.options.splice(at, 1);
    } else configurable.missed.push({ populator: remove, by: modification });
  }
}
