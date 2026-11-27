// List and map merge directives: what they add to a bean's list or map, applied the way the
// platform does it (read in the class files of de.hybris.platform.spring.config in coreserver.jar,
// 2211, the same bytes on both reference projects; commerceservices' classes of the same names
// only extend them):
// - ListMergeDirectiveBeanPostProcessor and MapMergeDirectiveBeanPostProcessor are beans of the
//   core context (core-spring.xml). A web context's directives change something only when that
//   context declares the post processor too (OCC and storefront web contexts often do, Backoffice
//   ones the list one). Each works on its own bean factory: on its first bean it takes every bean
//   definition of the factory (getBeanDefinitionNames, so abstract and lazy ones too, in the order
//   the context registers them) whose merged class is a directive and that has a `depends-on`,
//   and keeps each directive under each name its depends-on names, as written;
// - when a bean is made under one of those names (the product of a <util:list> or <util:map>, not
//   the factory), the directives kept under it are applied to it, in that order, from their
//   definitions (the directive beans needn't be made), and the name is dropped. A depends-on
//   that names an alias or a bean of a parent context never matches a bean made in the factory:
//   that directive is applied when the directive bean itself is made (getBean of the name, which
//   for a parent context's bean changes that bean), so not for an abstract one;
// - the list or map is the bean itself, or with `listPropertyDescriptor`/`mapPropertyDescriptor`
//   the property's getter, or with `fieldName` the field (a descriptor wins over a field);
// - a list directive appends `add`; with any of afterBeanNames, afterValues, afterClasses,
//   beforeBeanNames, beforeValues, beforeClasses it then moves it (SortListProcessor): from the
//   first place the list has `add` (by equals), behind the last of the named beans, values or
//   instances of the classes (classes win over the names), and then in front of the first of
//   them; when none of the before ones is in the list it goes first, and when both move it the
//   platform fails;
// - a map directive with a `key` the map has whose value is a collection adds `value` to it (all
//   of it when `value` is a collection too); otherwise, with a `sourceMap`, it puts all of that;
//   otherwise it puts `key` and `value` (replacing the key's value).
import type { Location } from '../text';
import { interceptorTypeCode } from './interceptors';
import { isClassOf, type Supertypes } from './populators';
import type { SpringIndex } from './springIndex';
import { mergeIntoList, type ListProbes, type Placement } from './listMerge';
import type { SpringBean, SpringEntry, SpringProperty, SpringValue } from './springXml';

export type { ListMergeResult, ListProbes, Placement } from './listMerge';
export { mergeIntoList } from './listMerge';

export const LIST_MERGE_DIRECTIVE_CLASS = 'de.hybris.platform.spring.config.ListMergeDirective';
export const MAP_MERGE_DIRECTIVE_CLASS = 'de.hybris.platform.spring.config.MapMergeDirective';
export const LIST_MERGE_PROCESSOR_CLASS = 'de.hybris.platform.spring.config.ListMergeDirectiveBeanPostProcessor';
export const MAP_MERGE_PROCESSOR_CLASS = 'de.hybris.platform.spring.config.MapMergeDirectiveBeanPostProcessor';

/** commerceservices' deprecated classes, which only extend the platform's: known without reading them. */
const DEPRECATED: Readonly<Record<string, string>> = Object.fromEntries(
  [LIST_MERGE_DIRECTIVE_CLASS, MAP_MERGE_DIRECTIVE_CLASS, LIST_MERGE_PROCESSOR_CLASS, MAP_MERGE_PROCESSOR_CLASS].map((c) => [
    `de.hybris.platform.commerceservices.spring.config.${c.slice(c.lastIndexOf('.') + 1)}`,
    c,
  ]),
);

const LIST_FACTORY = 'org.springframework.beans.factory.config.ListFactoryBean';
const MAP_FACTORY = 'org.springframework.beans.factory.config.MapFactoryBean';
/** What a text value is an instance of. */
const STRING_TYPES = new Set(['java.lang.String', 'java.lang.Object', 'java.lang.CharSequence', 'java.io.Serializable', 'java.lang.Comparable']);

/** A value a directive or a list names: a bean (by name, or an inner bean), a text, or a list. */
export interface MergeValue {
  /** The name written, for a ref. */
  name?: string;
  /** The bean: the one that wins the name in the context, or the inner bean. */
  bean?: SpringBean;
  className?: string;
  /** A text value. */
  text?: string;
  /** A `<list>`, `<set>` or `<array>`: one value that is a collection. */
  items?: MergeValue[];
  /** A `<map>`: one value that is a map. */
  entries?: { key: string; value: MergeValue }[];
  /** A `<util:constant>`: the static field. */
  constant?: string;
  location?: Location;
}

export interface MergeDirective {
  bean: SpringBean;
  kind: 'list' | 'map';
  context: string;
  /** Its place among the context's bean definitions: the order directives of one bean are applied in. */
  position: number;
  /** Its `depends-on`: the names of the beans it changes. */
  targets: string[];
  /** `listPropertyDescriptor` or `mapPropertyDescriptor`, else `fieldName`; none when the bean is the list or map. */
  property?: string;
  byField?: boolean;
  add?: MergeValue;
  after?: Placement;
  before?: Placement;
  key?: MergeValue;
  value?: MergeValue;
  sourceMap?: { key: string; value: MergeValue }[];
  /** What it does to each name of `targets`. */
  applications: MergeApplication[];
}

export interface MergeApplication {
  directive: MergeDirective;
  /** The name in depends-on. */
  name: string;
  /** The bean that name stands for. */
  target?: SpringBean;
  /** When it's applied: when the target is made (depends-on is its own name), or when the directive is made. */
  when?: 'target' | 'directive';
  /** Why it changes nothing, when it doesn't. */
  noEffect?: string;
  /** Where `add` went, when it was moved; why that isn't known; or why the platform fails there. */
  moved?: 'after' | 'before' | 'first';
  placementUnknown?: string;
  fails?: string;
}

export interface MergedItem {
  value: MergeValue;
  /** The definition whose list has it: the bean itself or a parent. */
  declaredIn?: SpringBean;
  addedBy?: MergeApplication;
  /** It was in the list already when it was added. */
  again?: boolean;
}

export interface MergedEntry {
  /** The key as text; for a bean as key, the bean's name. */
  key: string;
  /** A key that isn't a text: a bean, say. */
  keyValue?: MergeValue;
  value: MergeValue;
  declaredIn?: SpringBean;
  /** The directive that put the value, when one did. */
  addedBy?: MergeApplication;
  /** Values a directive put over earlier ones. */
  replaced: { value: MergeValue; declaredIn?: SpringBean; by?: MergeApplication }[];
  /** For a value that is a collection: what directives added to it. */
  appended: { value: MergeValue; by: MergeApplication }[];
}

/** A list or map of a bean, with what directives of one context did to it. */
export interface MergedCollection {
  kind: 'list' | 'map';
  target: SpringBean;
  /** The context of the directives (and of their post processor). */
  context: string;
  /** The property or field; none when the bean is the list or map. */
  property?: string;
  /** Why the contents before the directives aren't known: only what they add is. */
  startUnknown?: string;
  /** Why the post processor changes nothing in it (a set where a list is wanted, say): it logs an error. */
  rejected?: string;
  /** The property is set to this list or map bean: they are one object, so what changes one changes the other. */
  sharedWith?: SpringBean;
  /** A map whose order isn't the order written and added: its class (a HashMap, say). */
  unordered?: string;
  items: MergedItem[];
  entries: MergedEntry[];
  applied: MergeApplication[];
  /** Directives of extensions that don't require each other, whose order changes the result. */
  uncertain: { first: MergeApplication; second: MergeApplication }[];
  /** A web context's directives that change a bean of the core context: that happens when the web application starts. */
  fromChildContext?: boolean;
}

export interface ContextMerges {
  context: string;
  /** How many list and map merge post processors the context has (each applies every directive). */
  processors: { list: number; map: number };
  directives: MergeDirective[];
  collections: MergedCollection[];
}

/** What a list or map holds. */
interface Contents {
  items: MergedItem[];
  entries: MergedEntry[];
  unordered?: string;
}

function setContents(result: MergedCollection, contents: Contents): void {
  result.items = contents.items;
  result.entries = contents.entries;
  if (contents.unordered) result.unordered = contents.unordered;
}

/** A map class other than LinkedHashMap (Spring's own): its order isn't the order written and added. */
function unordered(className: string | undefined): { unordered?: string } {
  return className && className !== 'java.util.LinkedHashMap' ? { unordered: className } : {};
}

type Identity = unknown;
/** The end of the reasons why the post processor takes a bean for neither a list nor a map. */
const NOT_CHANGED = 'the post processor logs an error and changes nothing';
const identity = (v: MergeValue): Identity =>
  v.bean ?? (v.text !== undefined ? `value:${v.text}` : v.constant !== undefined ? `constant:${v.constant}` : v.items || v.entries ? v : `ref:${v.name ?? ''}`);

/**
 * A map key as text: a value as written; a constant by its name (`DEFAULT` of `a.Channel.DEFAULT`),
 * as the keys of a map whose key-type is an enum are written.
 */
const keyText = (v: MergeValue | undefined): string | undefined => v?.text ?? v?.constant?.slice(v.constant.lastIndexOf('.') + 1);
const sameEntry = (a: MergedItem, b: MergedItem) => identity(a.value) === identity(b.value);

export class MergeDirectiveIndex {
  private readonly contexts = new Map<string, ContextMerges>();

  constructor(
    readonly spring: SpringIndex,
    supertypes: Supertypes,
  ) {
    this.supertypes = (name) => (DEPRECATED[name] ? [DEPRECATED[name]] : supertypes(name));
  }

  private readonly supertypes: Supertypes;

  /** What a context's directives do. */
  of(contextId: string): ContextMerges {
    return this.contexts.get(contextId) ?? this.build(contextId);
  }

  /** The lists and maps of a bean that directives change: those of its context, and those web contexts' directives change. */
  forBean(bean: SpringBean): MergedCollection[] {
    return this.spring.contexts.flatMap((c) => this.of(c.id).collections.filter((m) => m.target === bean));
  }

  /** A directive bean's directive: in the given context, else in the first context its file is read in. */
  directive(bean: SpringBean, contextId?: string): MergeDirective | undefined {
    const contexts = this.spring.contextsOf(bean.file);
    for (const id of contextId && contexts.includes(contextId) ? [contextId] : contexts) {
      const found = this.of(id).directives.find((d) => d.bean === bean);
      if (found) return found;
    }
    return undefined;
  }

  /** Directives that name a bean but change nothing, with why, in every context. */
  notApplied(bean: SpringBean): MergeApplication[] {
    return this.spring.contexts.flatMap((c) => this.of(c.id).directives.flatMap((d) => d.applications.filter((a) => a.target === bean && a.noEffect && !a.when)));
  }

  /** The directives that add to a bean's property (or field) in a context, applied in this order. */
  applicationsTo(contextId: string, bean: SpringBean, property: string): MergeApplication[] {
    return this.of(contextId).collections.find((m) => m.target === bean && m.property === property)?.applied ?? [];
  }

  /** The value's identity, as the platform compares list items (equals). */
  static identity(value: MergeValue): Identity {
    return identity(value);
  }

  private isA(className: string | undefined, type: string): boolean | undefined {
    if (!className) return undefined;
    const is = isClassOf(className, type, this.supertypes);
    return is === undefined && className.endsWith(type.slice(type.lastIndexOf('.'))) ? true : is;
  }

  /** Every top-level bean definition of a context, abstract ones too, in the order Spring lists them. */
  private definitions(contextId: string): SpringBean[] {
    const found: SpringBean[] = [];
    const seen = new Set<string>();
    for (const file of this.spring.context(contextId)?.files ?? []) {
      for (const bean of this.spring.files.get(file)?.beans ?? []) {
        if (!bean.topLevel || bean.implicit) continue;
        const name = bean.names[0];
        if (!name) {
          found.push(bean);
          continue;
        }
        if (seen.has(name)) continue;
        seen.add(name);
        const winner = this.spring.definitionIn(contextId, name);
        if (winner) found.push(winner);
      }
    }
    return found;
  }

  /** The bean and its parent definitions, nearest first (a parent of the same name is the parent context's). */
  private chain(bean: SpringBean, contextId: string): SpringBean[] {
    const chain = [bean];
    let current = bean;
    let context: string | undefined = contextId;
    while (current.parent && context && chain.length < 10) {
      let parent: SpringBean | undefined = this.spring.resolve(context, current.parent)?.bean;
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

  private firstProperty(chain: readonly SpringBean[], name: string): { definition: SpringBean; property: SpringProperty } | undefined {
    for (const definition of chain) {
      const property = definition.properties?.find((p) => p.name === name);
      if (property) return { definition, property };
    }
    return undefined;
  }

  /** A value resolved in a context; an inner bean is in the file of the definition that has it. */
  private value(value: SpringValue, contextId: string, definition: SpringBean): MergeValue | undefined {
    switch (value.kind) {
      case 'value': {
        // `#{T(a.XModel)._TYPECODE}` is the text `X`.
        const text = value.value.trim();
        return { text: /_TYPECODE\s*\}$/.test(text) ? (interceptorTypeCode(text) ?? text) : text, location: value.location };
      }
      case 'ref': {
        const bean = this.spring.resolve(contextId, value.name)?.bean;
        const className = bean && this.spring.classOf(bean, contextId);
        return { name: value.name, ...(bean ? { bean } : {}), ...(className ? { className } : {}), location: value.location };
      }
      case 'bean': {
        const inner = this.spring.files.get(definition.file)?.beans[value.bean];
        if (!inner) return undefined;
        const className = this.spring.classOf(inner, contextId);
        return { bean: inner, ...(className ? { className } : {}), location: inner.location };
      }
      case 'list':
        return { items: value.items.flatMap((v) => this.value(v, contextId, definition) ?? []), location: value.location };
      case 'constant': {
        // A Model class's _TYPECODE is a text: the type's code.
        const code = /(?:^|\.)([\w$]+?)Model\._TYPECODE$/.exec(value.field)?.[1];
        return code ? { text: code, location: value.location } : { constant: value.field, location: value.location };
      }
    }
  }

  /** A directive property's one value: its `value`, `ref` or inner bean, or its list as one value. */
  private propertyValue(chain: readonly SpringBean[], name: string, contextId: string): MergeValue | undefined {
    const found = this.firstProperty(chain, name);
    if (!found) return undefined;
    const values = found.property.values ?? [];
    if (found.property.collection) return { items: values.flatMap((v) => this.value(v, contextId, found.definition) ?? []), location: found.property.location };
    if (found.property.entries) {
      const entries = found.property.entries.flatMap((e) => {
        const v = this.value(e.value, contextId, found.definition);
        return v ? [{ key: e.key, value: v }] : [];
      });
      return { entries, location: found.property.location };
    }
    return values[0] && this.value(values[0], contextId, found.definition);
  }

  /** A list of texts (afterBeanNames and the like); undefined when it isn't set. */
  private texts(chain: readonly SpringBean[], name: string): string[] | undefined {
    const found = this.firstProperty(chain, name);
    if (!found) return undefined;
    return (found.property.values ?? []).flatMap((v) => (v.kind === 'value' ? [v.value.trim()] : v.kind === 'ref' ? [v.name] : []));
  }

  private placement(chain: readonly SpringBean[], side: 'after' | 'before'): Placement | undefined {
    const beanNames = this.texts(chain, `${side}BeanNames`);
    const values = this.texts(chain, `${side}Values`);
    const classes = this.texts(chain, `${side}Classes`);
    if (!beanNames && !values && !classes) return undefined;
    return { ...(beanNames ? { beanNames } : {}), ...(values ? { values } : {}), ...(classes ? { classes } : {}) };
  }

  private build(contextId: string): ContextMerges {
    const spring = this.spring;
    const definitions = this.definitions(contextId);
    const classes = new Map(definitions.map((b) => [b, spring.classOf(b, contextId)]));
    // Classes are read only for the beans that can be one (reading every bean's costs too much).
    const count = (type: string) => definitions.filter((b) => !b.abstract && classes.get(b)?.endsWith('PostProcessor') && this.isA(classes.get(b), type) === true).length;
    // The core context has them from the platform's core; without the platform on disk they aren't seen, but are there.
    const processors = { list: Math.max(count(LIST_MERGE_PROCESSOR_CLASS), contextId === 'core' ? 1 : 0), map: Math.max(count(MAP_MERGE_PROCESSOR_CLASS), contextId === 'core' ? 1 : 0) };
    const result: ContextMerges = { context: contextId, processors, directives: [], collections: [] };
    // Kept while it's worked out: a property set by ref to a list bean reads that bean's collection, worked out first.
    this.contexts.set(contextId, result);
    const label = spring.context(contextId)?.label ?? contextId;

    definitions.forEach((bean, position) => {
      const className = classes.get(bean);
      // Without depends-on a directive changes nothing; one with a class of another name is left out then.
      if (!bean.dependsOn?.length && (bean.abstract || !className?.endsWith('MergeDirective'))) return;
      const kind = this.isA(className, LIST_MERGE_DIRECTIVE_CLASS) ? 'list' : this.isA(className, MAP_MERGE_DIRECTIVE_CLASS) ? 'map' : undefined;
      if (!kind) return;
      const chain = this.chain(bean, contextId);
      const directive: MergeDirective = { bean, kind, context: contextId, position, targets: bean.dependsOn ?? [], applications: [] };
      const descriptor = this.texts(chain, kind === 'list' ? 'listPropertyDescriptor' : 'mapPropertyDescriptor')?.[0];
      const field = this.texts(chain, 'fieldName')?.[0];
      if (descriptor) directive.property = descriptor;
      else if (field) [directive.property, directive.byField] = [field, true];
      if (kind === 'list') {
        const add = this.propertyValue(chain, 'add', contextId);
        const after = this.placement(chain, 'after');
        const before = this.placement(chain, 'before');
        if (add) directive.add = add;
        if (after) directive.after = after;
        if (before) directive.before = before;
      } else {
        const key = this.propertyValue(chain, 'key', contextId);
        const value = this.propertyValue(chain, 'value', contextId);
        const source = this.firstProperty(chain, 'sourceMap');
        if (key) directive.key = key;
        if (value) directive.value = value;
        if (source?.property.entries) {
          directive.sourceMap = source.property.entries.flatMap((e) => {
            const v = this.value(e.value, contextId, source.definition);
            return v ? [{ key: e.key, value: v }] : [];
          });
        }
      }
      const processor = kind === 'list' ? 'ListMergeDirectiveBeanPostProcessor' : 'MapMergeDirectiveBeanPostProcessor';
      for (const name of directive.targets) {
        const application: MergeApplication = { directive, name };
        directive.applications.push(application);
        const own = spring.definitionIn(contextId, name);
        const resolved = own ?? spring.resolve(contextId, name)?.bean;
        if (resolved) application.target = resolved;
        if (!processors[kind]) application.noEffect = `the ${label} has no ${processor}`;
        else if (own) application.when = 'target';
        else if (!resolved) application.noEffect = `there's no bean \`${name}\``;
        else if (bean.abstract) application.noEffect = `\`${name}\` isn't a bean name of the ${label} (an alias, or a bean of another context): the post processor applies it only when the directive bean is made, and an abstract bean isn't`;
        else application.when = 'directive';
      }
      result.directives.push(directive);
    });

    // Each bean's list or map: the directives applied when it's made, in order, then those applied when they are made.
    const groups = new Map<string, MergeApplication[]>();
    const targets = new Map<string, SpringBean>();
    for (const directive of result.directives) {
      for (const a of directive.applications) {
        if (!a.when || !a.target) continue;
        const key = `${directive.kind}\u0000${a.target.file}\u0000${a.target.location.range.start.line}:${a.target.location.range.start.character}\u0000${directive.property ?? ''}`;
        groups.set(key, [...(groups.get(key) ?? []), a]);
        targets.set(key, a.target);
      }
    }
    // The lists and maps that are beans first: a property may be set to one of them.
    const sorted = [...groups].sort(([a], [b]) => Number(a.endsWith('\u0000')) * -1 + Number(b.endsWith('\u0000')));
    for (const [key, applications] of sorted) {
      const ordered = [...applications.filter((a) => a.when === 'target'), ...applications.filter((a) => a.when === 'directive')];
      result.collections.push(this.collection(targets.get(key)!, contextId, ordered[0]!.directive.kind, ordered[0]!.directive.property, ordered));
    }
    return result;
  }

  /** The context a bean is defined in, as seen from a context (itself or a parent). */
  private homeOf(bean: SpringBean, contextId: string): string {
    for (let id: string | undefined = contextId; id; id = this.spring.context(id)?.parent) {
      const name = bean.names[0];
      if (!name || this.spring.definitionIn(id, name) === bean) return id;
    }
    return contextId;
  }

  /** A bean's list or map with the context's directives applied. */
  private collection(target: SpringBean, contextId: string, kind: 'list' | 'map', property: string | undefined, applications: MergeApplication[]): MergedCollection {
    const home = this.homeOf(target, contextId);
    const result: MergedCollection = { kind, target, context: contextId, items: [], entries: [], applied: [], uncertain: [] };
    if (property) result.property = property;
    if (home !== contextId) result.fromChildContext = true;
    this.start(result, home);
    if (result.startUnknown?.endsWith(NOT_CHANGED)) [result.rejected, result.startUnknown] = [result.startUnknown, undefined];
    for (const application of applications) {
      result.applied.push(application);
      if (result.rejected) {
        application.noEffect = result.rejected;
        continue;
      }
      if (kind === 'list') this.applyToList(result, application, contextId);
      else this.applyToMap(result, application);
    }
    result.uncertain = this.uncertainOrders(result);
    return result;
  }

  /** What the list or map holds before the directives: from the XML, where it's there. */
  private start(result: MergedCollection, home: string): void {
    const { target, kind, property } = result;
    const name = target.names[0] ? `\`${target.names[0]}\`` : 'the bean';
    if (result.fromChildContext) {
      // A parent context's bean: as its own context's directives leave it.
      const own = this.final(target, home, kind, property);
      if (own !== 'not read') {
        if (typeof own === 'string') result.startUnknown = own;
        else setContents(result, own);
        return;
      }
    }
    if (!property) {
      const own = this.self(target, home, kind);
      if (typeof own === 'string') result.startUnknown = own;
      else setContents(result, own);
      return;
    }
    if (property.includes('.') || property.includes('[')) {
      result.startUnknown = `\`${property}\` is a nested property, which isn't read`;
      return;
    }
    const chain = this.chain(target, home);
    const found = this.firstProperty(chain, property);
    if (!found) {
      result.startUnknown = `${name} doesn't set \`${property}\` in the XML: what it holds at first comes from the class`;
      return;
    }
    const values = found.property.values ?? [];
    if (!found.property.collection && !found.property.entries && values.length === 1 && values[0]!.kind === 'ref') {
      // One object with the list or map bean it names (Spring passes it on as it is).
      const shared = this.value(values[0]!, home, found.definition)?.bean;
      if (!shared) {
        result.startUnknown = `\`${property}\` is set to \`${values[0]!.name}\`, which there's no bean of`;
        return;
      }
      result.sharedWith = shared;
      const own = this.final(shared, home, kind);
      if (typeof own === 'string') result.startUnknown = own;
      else setContents(result, own);
      return;
    }
    if (kind === 'list') {
      if (found.property.entries) result.startUnknown = `\`${property}\` is set to a map: ${NOT_CHANGED}`;
      else if (!found.property.collection) result.startUnknown = `\`${property}\` isn't set to a list in the XML (a \`ref\` or \`value\` there isn't read)`;
      else result.items = this.mergedItems(chain, property, home);
    } else if (!found.property.entries) result.startUnknown = `\`${property}\` isn't set to a map in the XML (a \`ref\` there isn't read)`;
    else result.entries = this.mergedEntries(chain, property, home);
  }

  /** A list or map bean's own contents (a <util:list>, a <util:map>, a ListFactoryBean or MapFactoryBean), or why they aren't known. */
  private self(bean: SpringBean, contextId: string, kind: 'list' | 'map'): Contents | string {
    const name = bean.names[0] ? `\`${bean.names[0]}\`` : 'the bean';
    const element = bean.element.slice(bean.element.indexOf(':') + 1);
    const util = bean.element.includes(':');
    if (util && element === 'set' && kind === 'list') return `${name} is a set, not a list: ${NOT_CHANGED}`;
    if (util && (element === 'list' || element === 'set')) {
      if (kind === 'map') return `${name} is a list, not a map: ${NOT_CHANGED}`;
      return { items: (bean.items ?? []).flatMap((v) => this.value(v, contextId, bean) ?? []).map((value) => ({ value, declaredIn: bean })), entries: [] };
    }
    if (util && element === 'map') {
      if (kind === 'list') return `${name} is a map, not a list: ${NOT_CHANGED}`;
      return { items: [], entries: this.entries(bean.entries ?? [], contextId, bean), ...unordered(bean.collectionClass) };
    }
    const className = this.spring.classOf(bean, contextId);
    const chain = this.chain(bean, contextId);
    if (className === LIST_FACTORY && kind === 'list' && this.firstProperty(chain, 'sourceList')?.property.collection) {
      return { items: this.mergedItems(chain, 'sourceList', contextId), entries: [] };
    }
    if (className === MAP_FACTORY && kind === 'map' && this.firstProperty(chain, 'sourceMap')?.property.entries) {
      const target = this.firstProperty(chain, 'targetMapClass')?.property.values?.[0];
      return { items: [], entries: this.mergedEntries(chain, 'sourceMap', contextId), ...unordered(target?.kind === 'value' ? target.value.trim() : undefined) };
    }
    return `${name} isn't a \`<util:${kind}>\`${className ? ` (its class is \`${className}\`)` : ''}: what it holds isn't read`;
  }

  /** A list or map bean's contents once its context's directives are applied to it (for a property that names it, or a child context's directives). */
  private final(bean: SpringBean, contextId: string, kind: 'list' | 'map', property?: string): Contents | string {
    const merges = this.contexts.get(contextId) ?? this.of(contextId);
    const applied = merges.collections.find((m) => m.target === bean && m.property === property && m.kind === kind);
    if (!applied) return property ? 'not read' : this.self(bean, contextId, kind);
    return (
      applied.startUnknown ?? {
        items: [...applied.items],
        entries: applied.entries.map((e) => ({ ...e, replaced: [...e.replaced], appended: [...e.appended] })),
        ...(applied.unordered ? { unordered: applied.unordered } : {}),
      }
    );
  }

  /** A list property's items through the parents: theirs first where the list has merge="true". */
  private mergedItems(chain: readonly SpringBean[], property: string, contextId: string): MergedItem[] {
    for (let i = 0; i < chain.length; i++) {
      const definition = chain[i]!;
      const found = definition.properties?.find((p) => p.name === property);
      if (!found) continue;
      const own = (found.values ?? []).flatMap((v) => this.value(v, contextId, definition) ?? []).map((value) => ({ value, declaredIn: definition }));
      return found.merge ? [...this.mergedItems(chain.slice(i + 1), property, contextId), ...own] : own;
    }
    return [];
  }

  /** A map property's entries through the parents: theirs first where the map has merge="true", a later key replacing an earlier one in its place. */
  private mergedEntries(chain: readonly SpringBean[], property: string, contextId: string): MergedEntry[] {
    for (let i = 0; i < chain.length; i++) {
      const definition = chain[i]!;
      const found = definition.properties?.find((p) => p.name === property);
      if (!found) continue;
      const own = this.entries(found.entries ?? [], contextId, definition);
      if (!found.merge) return own;
      const merged = this.mergedEntries(chain.slice(i + 1), property, contextId);
      for (const entry of own) {
        const at = merged.findIndex((e) => e.key === entry.key);
        if (at >= 0) merged[at] = entry;
        else merged.push(entry);
      }
      return merged;
    }
    return [];
  }

  private entries(entries: readonly SpringEntry[], contextId: string, definition: SpringBean): MergedEntry[] {
    return entries.flatMap((e) => {
      const value = this.value(e.value, contextId, definition);
      return value ? [{ key: e.key, value, declaredIn: definition, replaced: [], appended: [] }] : [];
    });
  }

  private applyToList(list: MergedCollection, application: MergeApplication, contextId: string): void {
    const { add, after, before } = application.directive;
    if (!add) {
      application.noEffect = 'it has no `add`';
      return;
    }
    const item: MergedItem = { value: add, addedBy: application };
    if (list.items.some((i) => sameEntry(i, item))) item.again = true;
    if (list.startUnknown) {
      // Placed among what isn't known: where it ends up isn't known either.
      list.items.push(item);
      if (after || before) application.placementUnknown = 'what the list holds before it isn\'t known';
      return;
    }
    Object.assign(application, mergeIntoList(list.items, item, after, before, this.probes(contextId)));
  }

  /** What SortListProcessor compares, for the items of a context's list. */
  probes(contextId: string): ListProbes<MergedItem> {
    return {
      key: (item) => identity(item.value),
      bean: (name) => this.spring.resolve(contextId, name)?.bean,
      value: (text) => `value:${text}`,
      isA: (item, className) => {
        if (item.value.text !== undefined) return STRING_TYPES.has(className);
        if (item.value.items) return ['java.util.List', 'java.util.Collection', 'java.lang.Iterable', 'java.lang.Object'].includes(className) || undefined;
        const own = item.value.className ?? (item.value.bean && this.spring.classOf(item.value.bean, contextId));
        return own ? isClassOf(own, className, this.supertypes) : undefined;
      },
    };
  }

  private applyToMap(map: MergedCollection, application: MergeApplication): void {
    const { key, value, sourceMap } = application.directive;
    const text = keyText(key);
    const at = text !== undefined ? map.entries.findIndex((e) => e.key === text) : -1;
    const existing = map.entries[at];
    if (key && existing && existing.value.items) {
      // The key's value is a collection: the value goes into it.
      for (const v of value?.items ?? (value ? [value] : [])) existing.appended.push({ value: v, by: application });
      return;
    }
    if (key && existing) {
      existing.replaced.push({ value: existing.value, ...(existing.addedBy ? { by: existing.addedBy } : existing.declaredIn ? { declaredIn: existing.declaredIn } : {}) });
      existing.value = value ?? { text: 'null' };
      existing.addedBy = application;
      return;
    }
    const put = (k: string, v: MergeValue, keyValue?: MergeValue) => {
      const found = keyValue ? undefined : map.entries.find((e) => e.key === k && !e.keyValue);
      if (found) {
        found.replaced.push({ value: found.value, ...(found.addedBy ? { by: found.addedBy } : found.declaredIn ? { declaredIn: found.declaredIn } : {}) });
        found.value = v;
        found.addedBy = application;
      } else map.entries.push({ key: k, ...(keyValue ? { keyValue } : {}), value: v, addedBy: application, replaced: [], appended: [] });
    };
    if (sourceMap) {
      for (const e of sourceMap) put(e.key, e.value);
      return;
    }
    if (!key) {
      application.noEffect = 'it has no `key`';
      return;
    }
    // A bean as key is no text the map's keys equal: a key of its own.
    put(text ?? key.bean?.names[0] ?? key.name ?? key.className ?? '?', value ?? { text: 'null' }, text === undefined ? key : undefined);
  }

  /** Pairs of directives from extensions that don't require each other, where their order changes the result. */
  private uncertainOrders(collection: MergedCollection): MergedCollection['uncertain'] {
    const found: MergedCollection['uncertain'] = [];
    const { applied } = collection;
    const independent = (a: string, b: string) => a !== b && !this.spring.dependsOn(a, b) && !this.spring.dependsOn(b, a);
    const keys = (d: MergeDirective) => (d.sourceMap ? d.sourceMap.map((e) => e.key) : keyText(d.key) !== undefined ? [keyText(d.key)!] : []);
    for (let i = 0; i < applied.length; i++) {
      for (let j = i + 1; j < applied.length; j++) {
        const first = applied[i]!;
        const second = applied[j]!;
        if (first.noEffect || second.noEffect || first.when !== second.when) continue;
        if (!independent(first.directive.bean.extension, second.directive.bean.extension)) continue;
        const matters = collection.kind === 'list' ? true : keys(first.directive).some((k) => keys(second.directive).includes(k));
        if (matters) found.push({ first, second });
      }
    }
    return found;
  }
}
