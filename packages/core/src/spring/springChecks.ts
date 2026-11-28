// Checks of Spring XML, in the Spring files of your own extensions (SAP's aren't yours to fix),
// in each context that reads them, and only with the platform on disk (without it nothing of
// SAP's resolves):
// - a reference (`ref`, `parent`, `depends-on`, `factory-bean`, an alias, `<ref bean>`,
//   `<idref bean>`, a lookup method, `p:`/`c:` `…-ref`) to a name no bean or alias of the context
//   (or its parents) has; a name only some of the file's contexts have;
// - an `<import>` of a file that is neither in an extension nor in one of the project's jars;
// - a bean `class` that is in no source folder, jar or class folder, and isn't a Model, enum or
//   DTO the build generates (JDK classes aren't checked);
// - a name used twice in one `<beans>` element: an error for two `<bean>`s, where Spring stops,
//   a warning for `util:` elements, where the later one replaces the earlier. Other namespace
//   elements may register under another name than their id (Spring Integration's adapters take
//   `<id>.adapter` beside a channel of their id), so they aren't counted. Nested
//   `<beans profile>` elements count on their own; across files, replacing is SAP's way;
// - an interceptor mapping's `typeCode` that no loaded extension declares: the registry warns
//   when it starts, and the interceptor never runs (a `T(…Model)._TYPECODE` expression counts
//   as the Model's type; other expressions and placeholders aren't checked);
// - a `<property>` or `p:` attribute with no setter in the bean's class (its own, or its
//   parent's) or its supertypes, when every class on the way up is known. Not for abstract
//   beans, or beans a factory makes (their properties belong to what the factory returns).
// - a field of an OCC field-level mapping that the DTO at its depth doesn't have (nor its
//   superclasses, nor a subclass a SubclassMapping registers), when every class on the way up
//   is known: the request fails (see fieldMappings.ts).
// - a bean or alias name of the core (or global) context that this file and an extension that
//   isn't yours both define, where neither extension requires the other: the context is one
//   application context of every loaded extension's files in load order, the later definition
//   replaces the earlier, and load order follows `requires-extension` only. So this definition
//   wins (or loses) because of an order nothing guarantees. Requiring the other extension makes
//   this one load later and win. Web contexts aren't checked: there the web module's own files
//   come first and the addons' after them, by `additionalWebSpringConfigs`. Two of your own
//   extensions defining one name aren't reported (mostly copies of one template's beans, where
//   requiring each other isn't the fix).
// A context that reads XML from jars (the Backoffice's cockpit beans), or from a location with a
// placeholder, is known only in part: names aren't checked there. A location that names no file
// at all hides nothing (SAP's own extensions list some that don't exist, which the platform
// skips). Names every application context has without a bean definition (`messageSource`, …)
// count as known.
import type { ProblemData } from '../checks';
import type { FieldMappingIndex, ResolvedField } from './fieldMappings';
import { INTERCEPTOR_MAPPING_CLASS, interceptorTypeCode } from './interceptors';
import { jarEntryOf } from '../java/jarContents';
import type { Registration, SpringContext, SpringIndex } from './springIndex';
import type { SpringBean, SpringFile } from './springXml';
import type { Location } from '../text';

export type SpringProblemCode = 'unknown-bean' | 'bean-not-in-every-context' | 'missing-import' | 'unknown-class' | 'duplicate-bean' | 'unknown-property' | 'unknown-type' | 'unknown-field' | 'missing-dependency';

export interface SpringProblem {
  severity: 'error' | 'warning' | 'info' | 'hint';
  code: SpringProblemCode;
  message: string;
  location: Location;
  /** For the quick fixes: the context of an unknown name (whose names they offer), classes of the same simple name for an unknown class. */
  data?: ProblemData;
}

export interface SpringCheckContext {
  isOwn(extension: string): boolean;
  platformInstalled: boolean;
  /**
   * The jar with an XML file at a classpath path. Without it, imports that name no file aren't
   * checked, and their contexts count as known in part.
   */
  xmlInJar?(resource: string): string | undefined;
  /** Whether a class is in the project (sources, jars, class folders, generated). Without it, classes aren't checked. */
  classExists?(className: string): boolean;
  /** Classes with a simple name, for a class that moved package. */
  classesNamed?(simpleName: string): string[];
  /** Whether a class or its supertypes have a setter for a property; undefined when that can't be told. Without it, properties aren't checked. */
  hasSetter?(className: string, property: string): boolean | undefined;
  /** Whether a type code is declared by a loaded extension. Without it, interceptor mappings' types aren't checked. */
  typeExists?(code: string): boolean;
  /** OCC's field-level mappings. Without them, their fields aren't checked. */
  fieldMappings?(): FieldMappingIndex;
}

const simpleName = (className: string) => className.slice(className.lastIndexOf('.') + 1);

/** The fields of the own mappings that their DTO doesn't have. */
function unknownFields(mappings: FieldMappingIndex, isOwn: (extension: string) => boolean): SpringProblem[] {
  const problems: SpringProblem[] = [];
  const visit = (fields: readonly ResolvedField[]) => {
    for (const f of fields) {
      if (f.resolution === 'unknown' && f.owner) {
        problems.push({
          severity: 'warning',
          code: 'unknown-field',
          message: `No field "${f.name}" in ${simpleName(f.owner)} or its superclasses: a request whose fields reach this level fails with "Incorrect field:'${f.name}'" (400 Bad Request with OCC's default error settings)`,
          location: f.location,
          data: { owner: f.owner },
        });
      }
      if (f.children) visit(f.children);
    }
  };
  for (const mapping of mappings.mappings) {
    if (!isOwn(mapping.bean.extension) || jarEntryOf(mapping.bean.file)) continue;
    for (const level of mapping.levels) visit(level.fields ?? []);
  }
  return problems;
}

/** Classes of the JDK, which the jars don't hold. */
const JDK_PACKAGES = /^(java|javax|jdk|sun|com\.sun|org\.w3c\.dom|org\.xml\.sax|org\.ietf\.jgss)\./;

/** Beans every application context registers itself (AbstractApplicationContext). */
const CONTEXT_SINGLETONS = new Set(['messageSource', 'applicationEventMulticaster', 'lifecycleProcessor', 'environment', 'systemProperties', 'systemEnvironment', 'applicationStartup']);
/** And a web application context (WebApplicationContextUtils). */
const WEB_SINGLETONS = new Set(['servletContext', 'servletConfig', 'contextParameters', 'contextAttributes']);

const isPattern = (location: string) => location.includes('*') || location.includes('${');
const localOf = (bean: SpringBean) => bean.element.slice(bean.element.indexOf(':') + 1);
const isBeanElement = (bean: SpringBean) => localOf(bean) === 'bean';
/** Spring's util namespace, whose elements are registered under their id. */
const UTIL_ELEMENTS = new Set(['map', 'list', 'set', 'properties', 'constant', 'property-path']);

/** A classpath location as a path inside a jar; undefined for a file location (unless `bare` names are classpath paths too). */
function classpathPath(location: string, bare = false): string | undefined {
  const value = location.trim();
  if (value.startsWith('classpath:')) return value.slice('classpath:'.length).replace(/^\/+/, '');
  return bare && !value.includes(':') ? value.replace(/^\/+/, '') : undefined;
}

export function checkSpring(index: SpringIndex, context: SpringCheckContext): SpringProblem[] {
  if (!context.platformInstalled || !index.resources) return [];
  const resources = index.resources;
  const problems: SpringProblem[] = context.fieldMappings ? unknownFields(context.fieldMappings(), context.isOwn) : [];

  // Contexts known only in part: a location among its roots or imports that is in a jar, or has
  // a placeholder (or names no file, when the jars aren't known).
  const hides = (location: string, bare: boolean) => {
    if (location.includes('${')) return true;
    if (!context.xmlInJar) return true;
    const inJar = classpathPath(location, bare);
    return inJar !== undefined && context.xmlInJar(inJar) !== undefined;
  };
  const partly = new Set<string>();
  const unresolvedImports = new Map<SpringFile, SpringFile['imports']>();
  for (const file of index.files.values()) {
    const unresolved = file.imports.filter((i) => resources.resolveImport(i.resource, file.file, file.extension).length === 0 && !i.resource.includes('*'));
    if (unresolved.length) unresolvedImports.set(file, unresolved);
  }
  for (const c of index.contexts) {
    // The properties' locations are classpath paths without the prefix.
    if (c.unresolvedRoots?.some((r) => hides(r, true))) partly.add(c.id);
    if (c.files.some((f) => (unresolvedImports.get(index.files.get(f)!) ?? []).some((i) => hides(i.resource, false)))) partly.add(c.id);
  }
  const byId = new Map(index.contexts.map((c) => [c.id, c]));
  const knownInPart = (id: string): boolean => {
    for (let c: SpringContext | undefined = byId.get(id); c; c = c.parent ? byId.get(c.parent) : undefined) if (partly.has(c.id)) return true;
    return false;
  };

  for (const file of index.files.values()) {
    // Files in jars aren't yours to change, even in your own extensions' jars.
    if (!context.isOwn(file.extension) || jarEntryOf(file.file)) continue;

    // Imports Spring can't follow either.
    if (context.xmlInJar) {
      for (const i of unresolvedImports.get(file) ?? []) {
        if (isPattern(i.resource)) continue;
        const inJar = classpathPath(i.resource);
        if (inJar !== undefined && context.xmlInJar(inJar)) continue;
        problems.push({ severity: 'error', code: 'missing-import', message: `No file for the import "${i.resource}": Spring stops here when it starts`, location: i.location });
      }
    }

    const used = new Map<string, SpringBean>();
    for (const bean of file.beans) {
      if (bean.block === undefined || bean.implicit || !(isBeanElement(bean) || UTIL_ELEMENTS.has(localOf(bean)))) continue;
      for (const name of bean.names) {
        const key = `${bean.block}:${name}`;
        const first = used.get(key);
        if (!first) {
          used.set(key, bean);
          continue;
        }
        const line = first.location.range.start.line + 1;
        const both = isBeanElement(bean) && isBeanElement(first);
        problems.push({
          severity: both ? 'error' : 'warning',
          code: 'duplicate-bean',
          message: both
            ? `"${name}" is already a bean of this <beans> element (line ${line}): Spring stops here when it starts`
            : `"${name}" is defined again in this <beans> element: this one replaces the one on line ${line}`,
          location: bean.location,
        });
      }
    }

    if (context.classExists) {
      for (const bean of file.beans) {
        const name = bean.className;
        if (!name || !bean.classLocation || bean.implicit || /[${#]/.test(name) || JDK_PACKAGES.test(name) || context.classExists(name)) continue;
        const simple = name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf('$')) + 1);
        const replacements = (context.classesNamed?.(simple) ?? []).filter((c) => c !== name).sort().slice(0, 3);
        problems.push({ severity: 'error', code: 'unknown-class', message: `No class "${name}" in the project's sources, jars or generated classes`, location: bean.classLocation, ...(replacements.length ? { data: { replacements } } : {}) });
      }
    }

    if (context.hasSetter) {
      const contextId = index.contextsOf(file.file)[0];
      for (const bean of file.beans) {
        if (!bean.properties || bean.abstract || bean.factory || bean.implicit) continue;
        const className = contextId ? index.classOf(bean, contextId) : bean.className;
        if (!className || /[${#]/.test(className)) continue;
        for (const property of bean.properties) {
          // Nested paths (a.b, map[key]) set a property of another object.
          if (/[.[]/.test(property.name)) continue;
          if (context.hasSetter(className, property.name) === false) {
            problems.push({ severity: 'warning', code: 'unknown-property', message: `No setter for "${property.name}" in ${className} or its supertypes`, location: property.location });
          }
        }
      }
    }

    if (context.typeExists) {
      const contextId = index.contextsOf(file.file)[0];
      for (const bean of file.beans) {
        if (bean.abstract || (contextId ? index.classOf(bean, contextId) : bean.className) !== INTERCEPTOR_MAPPING_CLASS) continue;
        const value = bean.properties?.find((p) => p.name === 'typeCode')?.values?.[0];
        if (value?.kind !== 'value') continue;
        const code = interceptorTypeCode(value.value);
        if (!code || context.typeExists(code)) continue;
        const expression = code !== value.value.trim() ? ` (the type of ${code}Model)` : '';
        problems.push({ severity: 'warning', code: 'unknown-type', message: `No type "${code}"${expression} in the items.xml of the loaded extensions: this interceptor never runs`, location: value.location });
      }
    }

    problems.push(...loadOrderProblems(index, file, context.isOwn));

    const contexts = index.contextsOf(file.file).filter((id) => !knownInPart(id));
    if (contexts.length === 0) continue;
    const labelOf = (id: string) => byId.get(id)?.label ?? id;
    const known = (id: string, name: string) => CONTEXT_SINGLETONS.has(name) || (byId.get(id)?.kind === 'web' && WEB_SINGLETONS.has(name)) || index.resolve(id, name) !== undefined;
    for (const reference of file.references) {
      const missing = contexts.filter((id) => !known(id, reference.name));
      if (missing.length === 0) continue;
      if (missing.length === contexts.length) {
        const where = contexts.length === 1 ? `the ${labelOf(contexts[0]!)}` : `the contexts that read this file (${contexts.map(labelOf).join(', ')})`;
        problems.push({
          // An alias to a missing bean is accepted until something uses it.
          severity: reference.role === 'alias' ? 'warning' : 'error',
          code: 'unknown-bean',
          message: `No Spring bean or alias "${reference.name}" in ${where}`,
          location: reference.location,
          data: { context: contexts[0]! },
        });
      } else {
        const found = contexts.filter((id) => !missing.includes(id));
        problems.push({
          severity: 'warning',
          code: 'bean-not-in-every-context',
          message: `"${reference.name}" is in the ${found.map(labelOf).join(', ')}, but not in the ${missing.map(labelOf).join(', ')}, which reads this file too`,
          location: reference.location,
          data: { context: missing[0]! },
        });
      }
    }
  }
  return problems;
}

/**
 * The names a file defines in the core or global context whose winner the load order decides
 * against an extension that isn't yours: this definition replaces one of it, or one of it
 * replaces this, and neither extension requires the other (see `Resolution.uncertain`).
 */
export function loadOrderProblems(index: SpringIndex, file: SpringFile, isOwn: (extension: string) => boolean): SpringProblem[] {
  const problems: SpringProblem[] = [];
  const contexts = index.contextsOf(file.file).filter((id) => index.context(id)?.kind !== 'web');
  if (contexts.length === 0) return problems;
  const defined = [
    ...file.beans.filter((b) => b.topLevel && !b.implicit).flatMap((bean) => bean.names.map((name) => ({ name, location: bean.location, is: (r: Registration) => r.bean === bean }))),
    ...file.aliases.map((alias) => ({ name: alias.alias, location: alias.location, is: (r: Registration) => r.alias === alias })),
  ];
  const reported = new Set<string>();
  for (const { name, location, is } of defined) {
    for (const id of contexts) {
      const resolution = index.resolve(id, name);
      const winner = resolution?.steps[0];
      if (!resolution || !winner || winner.context !== id || resolution.uncertain.length === 0) continue;
      const extension = file.extension;
      let message: string | undefined;
      if (is(winner)) {
        const others = [...new Set(resolution.uncertain.filter((r) => r.extension !== extension && !isOwn(r.extension)).map((r) => r.extension))];
        if (others.length) {
          message = `This "${name}" replaces the one in ${others.join(', ')} only because ${extension} happens to load later: ${extension} doesn't require ${others.length === 1 ? 'it' : 'them'} (add ${others.length === 1 ? 'it' : 'them'} to extensioninfo.xml)`;
        }
      } else if (resolution.uncertain.some(is) && !isOwn(winner.extension) && !index.dependsOn(extension, winner.extension)) {
        message = `The "${name}" of ${winner.extension} replaces this one, so this one isn't used: ${extension} doesn't require ${winner.extension}, which loads later (add it to extensioninfo.xml for this one to win)`;
      }
      const key = `${name}@${location.range.start.line}:${location.range.start.character}`;
      if (!message || reported.has(key)) continue;
      reported.add(key);
      problems.push({ severity: 'warning', code: 'missing-dependency', message, location });
    }
  }
  return problems;
}
