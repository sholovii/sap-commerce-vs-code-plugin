// Spring contexts of a project, assembled the way the platform does, and bean name resolution.
//
// - global context: every loaded extension's `<ext>.global-context` files
// - core context (child of global): every loaded extension's `<ext>.application-context` files
// - one web context per web module (child of core): contextConfigLocation in its web.xml, plus
//   `<webext>.additionalWebSpringConfigs.<addon>` files from any loaded extension
// Files listed in a property are comma-separated, relative to the extension's resources folder or
// `classpath:` paths (the resources folders of all loaded extensions). Imports are followed;
// an imported file comes before the file importing it. `classpath*:` reads the file from every
// resources folder that has it, and `*` in a path matches names (OCC loads extensions' web
// configs with `classpath*:/occ/v2/*occ/web/spring/*-web-spring.xml`); `**` isn't followed.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { isInside } from '../paths';
import { jarEntryOf, jarEntryPath } from '../java/jarContents';
import type { LoadedExtension, ProjectModel } from '../project/discovery';
import { buildPropertyIndex } from '../project/propertyIndex';
import { ComponentScanner } from './componentScan';
import { JavaFiles } from '../java/javaFiles';
import { parseSpringXml, type SpringAlias, type SpringBean, type SpringFile, type SpringReference, type SpringScan } from './springXml';
import { childElement, childElements, parseXml } from '../xml';
import { readText } from '../readText';

export type SpringContextKind = 'global' | 'core' | 'web';

export interface SpringContext {
  id: string;
  kind: SpringContextKind;
  label: string;
  /** For web contexts: the web extension. */
  extension?: string;
  parent?: string;
  /** In registration order. */
  files: string[];
  /**
   * Configuration classes web.xml names instead of files (with
   * AnnotationConfigWebApplicationContext); read after the files.
   */
  configClasses?: string[];
  /** Locations web.xml or the properties list that name no file on disk (one in a jar, say). */
  unresolvedRoots?: string[];
  /** A Backoffice web application's context: it has the Backoffice modules' Spring files too. */
  backofficeModules?: boolean;
}

/** The Spring file a Backoffice web context imports to load the modules. */
const BACKOFFICE_MODULE_AGGREGATOR = 'cockpit-module-aggregator-spring.xml';

export interface Registration {
  name: string;
  kind: 'bean' | 'alias';
  bean?: SpringBean;
  alias?: SpringAlias;
  extension: string;
  context: string;
  order: number;
}

export interface Resolution {
  name: string;
  /** The registration that wins for `name`, then each alias step to the bean. */
  steps: Registration[];
  bean?: SpringBean;
  /** Earlier registrations of `name` that the winner replaces. */
  replaced: Registration[];
  /** Replaced registrations from extensions the winner doesn't depend on: the winner isn't certain. */
  uncertain: Registration[];
}

/** The project's properties with their winning values, from the property index (without an optional config folder). */
export function projectProperties(project: ProjectModel): Map<string, string> {
  return buildPropertyIndex({ layout: project.layout, extensions: project.extensions }).map();
}

/** Finds the Spring files that locations stand for, as the platform's contexts load them. */
export interface SpringResources {
  /** Every file a location stands for: relative to `baseDir`, or else on the classpath. */
  resolveAll(value: string, from?: LoadedExtension, baseDir?: string): Resolved[];
  /** The files and the files they import, each imported file before the file importing it. */
  expand(roots: Resolved[]): string[];
  /** The files of an @ImportResource location: on the classpath, or for a web context in its web root. */
  importResource(value: string, context: SpringContext): Resolved[];
  /** The files an `<import resource>` of `file` stands for, as the contexts follow it. */
  resolveImport(resource: string, file: string, extension: string): Resolved[];
  /** The loaded extension a file is in. */
  extensionOf(file: string): string;
}

/** `readImports` returns the import resources of a Spring file (from the cache when possible). */
/** XML files in the project's jars, for the classpath locations no resources folder has. */
export interface JarXml {
  /** The jar with the file at a classpath path. */
  xmlIn(resource: string): string | undefined;
  /** Every XML file of the jars, and the jar. */
  xmlFiles(): Iterable<[string, string]>;
}

export function springResources(project: ProjectModel, readImports: (file: string, extension: string) => string[], jars?: JarXml): SpringResources {
  const resources = (e: LoadedExtension) => path.join(e.dir, 'resources');
  const extensionOf = (file: string) =>
    project.extensions.find((e) => isInside(e.dir, jarEntryOf(file)?.jar ?? file))?.name ?? project.extensions[0]?.name ?? '';
  const inJar = (jar: string, entry: string): Resolved => ({ file: jarEntryPath(jar, entry), extension: extensionOf(jar) });
  const classpath = (relative: string, first: LoadedExtension | undefined) => {
    const clean = relative.replace(/^\/+/, '');
    for (const e of first ? [first, ...project.extensions] : project.extensions) {
      const file = path.join(resources(e), clean);
      if (existsSync(file)) return { file, extension: e.name };
    }
    // After the resources folders, the jars (SAP's cockpit beans are there).
    const jar = jars?.xmlIn(clean);
    return jar ? inJar(jar, clean) : undefined;
  };

  // What each resources folder holds at its top, read once: most extensions can be skipped.
  const topLevel = new Map<string, Set<string>>();
  const topOf = (e: LoadedExtension) => {
    let names = topLevel.get(e.name);
    if (!names) {
      try {
        names = new Set(readdirSync(resources(e)));
      } catch {
        names = new Set();
      }
      topLevel.set(e.name, names);
    }
    return names;
  };
  const segmentPattern = (segment: string) => new RegExp(`^${segment.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

  /** The files matching a classpath path, in every resources folder, in load order. */
  const classpathAll = (relative: string): Resolved[] => {
    const segments = relative.split('/').filter(Boolean);
    if (segments.length === 0 || segments.includes('**')) return [];
    const first = segments[0]!;
    const firstPattern = /[*?]/.test(first) ? segmentPattern(first) : undefined;
    const found: Resolved[] = [];
    for (const e of project.extensions) {
      const top = topOf(e);
      if (firstPattern ? ![...top].some((n) => firstPattern.test(n)) : !top.has(first)) continue;
      let candidates = [resources(e)];
      for (const segment of segments) {
        if (!/[*?]/.test(segment)) {
          candidates = candidates.map((c) => path.join(c, segment));
          continue;
        }
        const pattern = segmentPattern(segment);
        candidates = candidates.flatMap((c) => {
          try {
            return readdirSync(c).filter((n) => pattern.test(n)).sort().map((n) => path.join(c, n));
          } catch {
            return [];
          }
        });
        if (candidates.length === 0) break;
      }
      for (const file of candidates) if (isFile(file)) found.push({ file, extension: e.name });
    }
    // Files in jars match too, after the resources folders.
    if (jars) {
      const patterns = segments.map(segmentPattern);
      for (const [entry, jar] of jars.xmlFiles()) {
        const parts = entry.split('/');
        if (parts.length === patterns.length && parts.every((part, i) => patterns[i]!.test(part))) found.push(inJar(jar, entry));
      }
    }
    return found;
  };

  /** Every file a location stands for: one, several for classpath*: and patterns, or none. */
  const resolveAll = (value: string, from: LoadedExtension | undefined, baseDir?: string): Resolved[] => {
    const location = value.trim().replace(/\$\{[^}:]*:?([^}]*)\}/g, '$1');
    if (location.startsWith('classpath*:')) return classpathAll(location.slice('classpath*:'.length));
    if (location.includes('*')) {
      // classpath: with a pattern: the matches of the first folder that has any.
      if (!location.startsWith('classpath:')) return [];
      const all = classpathAll(location.slice('classpath:'.length));
      return all.filter((r) => r.extension === all[0]?.extension);
    }
    const one = resolve(location, from, baseDir);
    return one ? [one] : [];
  };

  /** Resolves one location; `baseDir` is used for relative paths, otherwise the classpath. */
  const resolve = (value: string, from: LoadedExtension | undefined, baseDir?: string) => {
    let location = value.trim().replace(/\$\{[^}:]*:?([^}]*)\}/g, '$1');
    if (!location || location.includes('*')) return undefined;
    if (location.startsWith('classpath:')) return classpath(location.slice('classpath:'.length), from);
    if (location.startsWith('file:')) location = location.slice('file:'.length);
    if (path.isAbsolute(location) && !baseDir) return existsSync(location) ? { file: location, extension: extensionOf(location) } : undefined;
    if (baseDir) {
      const file = path.resolve(baseDir, location.replace(/^\/+/, ''));
      return existsSync(file) ? { file, extension: extensionOf(file) } : undefined;
    }
    return classpath(location, from);
  };

  const resolveImport = (resource: string, file: string, extension: string): Resolved[] => {
    const value = resource.trim();
    // A relative import in a jar's file is another file of that jar.
    const at = jarEntryOf(file);
    if (at && !value.startsWith('classpath')) {
      const entry = path.posix.normalize(path.posix.join(path.posix.dirname(at.entry), value.replace(/^\/+/, '')));
      return jars?.xmlIn(entry) === at.jar ? [inJar(at.jar, entry)] : [];
    }
    return resolveAll(resource, project.extensions.find((e) => e.name === extension), value.startsWith('classpath') ? undefined : path.dirname(file));
  };

  const expand = (roots: Resolved[]): string[] => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const visit = (file: string, extension: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const resource of readImports(file, extension)) for (const target of resolveImport(resource, file, extension)) visit(target.file, target.extension);
      ordered.push(file);
    };
    for (const root of roots) visit(root.file, root.extension);
    return ordered;
  };

  const importResource = (value: string, context: SpringContext): Resolved[] => {
    const web = context.kind === 'web' ? project.extensions.find((e) => e.name === context.extension) : undefined;
    if (value.trim().startsWith('classpath') || !web) return resolveAll(value, undefined);
    return resolveAll(value, web, path.join(web.dir, 'web', 'webroot'));
  };

  return { resolveAll: (value, from, baseDir) => resolveAll(value, from, baseDir), expand, importResource, resolveImport, extensionOf };
}

/** Finds the files of every Spring context. */
export function springContextsOf(
  project: ProjectModel,
  readImports: (file: string, extension: string) => string[],
  resources: SpringResources = springResources(project, readImports),
  /** The project's properties (the property index's winning values). */
  properties: ReadonlyMap<string, string> = projectProperties(project),
): SpringContext[] {
  const { resolveAll, expand } = resources;
  const extensionOfFile = (file: string) => resources.extensionOf(file);
  const resourcesFolder = (e: LoadedExtension) => path.join(e.dir, 'resources');
  // A location that resolves to no file: one in a jar, a placeholder, or a mistake.
  const resolving = (unresolved: string[]) => (value: string, from: LoadedExtension | undefined, baseDir?: string) => {
    const found = resolveAll(value, from, baseDir);
    if (found.length === 0 && value.trim() && !value.includes('*')) unresolved.push(value.trim());
    return found;
  };
  const listed = (key: (e: LoadedExtension) => string, unresolved: string[]) =>
    project.extensions.flatMap((e) =>
      (properties.get(key(e)) ?? '')
        .split(',')
        .flatMap((v) => resolving(unresolved)(v, e)),
    );
  const withUnresolved = (context: SpringContext, unresolved: string[]): SpringContext => (unresolved.length ? { ...context, unresolvedRoots: unresolved } : context);

  const globalUnresolved: string[] = [];
  const coreUnresolved: string[] = [];
  const contexts: SpringContext[] = [
    withUnresolved({ id: 'global', kind: 'global', label: 'global context', files: expand(listed((e) => `${e.name}.global-context`, globalUnresolved)) }, globalUnresolved),
    withUnresolved({ id: 'core', kind: 'core', label: 'core context', parent: 'global', files: expand(listed((e) => `${e.name}.application-context`, coreUnresolved)) }, coreUnresolved),
  ];

  for (const web of project.extensions.filter((e) => e.webModule)) {
    const webroot = path.join(web.dir, 'web', 'webroot');
    const locations = webXmlConfigLocations(path.join(webroot, 'WEB-INF', 'web.xml'));
    // A class name instead of a file: Java configuration.
    const isClass = (v: string) => /^[\w$]+(\.[\w$]+)+$/.test(v) && !/\.xml$/i.test(v);
    const unresolved: string[] = [];
    const roots = locations.filter((v) => !isClass(v)).flatMap((v) => resolving(unresolved)(v, web, webroot));
    const configClasses = locations.filter(isClass);
    const prefix = `${web.name}.additionalWebSpringConfigs.`;
    for (const [key, value] of properties) {
      if (!key.startsWith(prefix)) continue;
      const addon = project.extensions.find((e) => e.name === key.slice(prefix.length));
      roots.push(...value.split(',').flatMap((v) => resolving(unresolved)(v, addon)));
    }
    contexts.push(
      withUnresolved(
        {
          id: `web:${web.name}`,
          kind: 'web',
          label: `${web.name} web context`,
          extension: web.name,
          parent: 'core',
          files: expand(roots),
          ...(configClasses.length ? { configClasses } : {}),
        },
        unresolved,
      ),
    );
  }
  // Backoffice modules: an extension with <meta key="backoffice-module" value="true"/> has its
  // resources/<ext>-backoffice-spring.xml loaded by the Backoffice in code (the cockpit module
  // connector), into each Backoffice web application's context, after that context's own files:
  // the web context of a module may name a module's bean. A Backoffice web context is one that
  // imports the module aggregator.
  const modules = project.extensions.flatMap((e) => {
    if (e.meta['backoffice-module'] !== 'true') return [];
    const file = path.join(resourcesFolder(e), `${e.name}-backoffice-spring.xml`);
    return isFile(file) ? [{ file, extension: e.name }] : [];
  });
  if (modules.length) {
    const moduleFiles = expand(modules);
    for (const context of contexts) {
      if (context.kind !== 'web') continue;
      const loadsModules = context.files.some((file) => readImports(file, extensionOfFile(file)).some((i) => i.trim().endsWith(BACKOFFICE_MODULE_AGGREGATOR)));
      if (!loadsModules) continue;
      const seen = new Set(context.files);
      context.files.push(...moduleFiles.filter((f) => !seen.has(f)));
      context.backofficeModules = true;
    }
  }
  return contexts;
}

export interface Resolved {
  file: string;
  extension: string;
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** contextConfigLocation values (context-param and servlet init-param) of a web.xml. */
export function webXmlConfigLocations(file: string): string[] {
  if (!existsSync(file)) return [];
  const root = parseXml(readText(file)).root;
  if (!root) return [];
  const params = [
    ...childElements(root, 'context-param'),
    ...childElements(root, 'servlet').flatMap((s) => childElements(s, 'init-param')),
  ];
  return params
    .filter((p) => childElement(p, 'param-name')?.text.trim() === 'contextConfigLocation')
    .flatMap((p) => (childElement(p, 'param-value')?.text ?? '').split(/[\s,]+/).filter(Boolean));
}

/** What a configuration class adds to its context. */
export interface JavaConfiguration {
  className: string;
  /** Beans of its @Bean methods. */
  beans: SpringBean[];
  /** Its @ComponentScan packages. */
  scans: SpringScan[];
  /** Configuration classes it imports. */
  imports: string[];
  /** Its @ImportResource locations. */
  importResources: string[];
}

/** Beans that Java declares: component scans, and configuration classes. */
export interface SpringJava {
  beans(scan: SpringScan, context: SpringContext): SpringBean[];
  /**
   * What a class adds as a configuration class; undefined when it isn't one, or isn't found.
   * `extension` narrows where its source is looked for.
   */
  configuration?(className: string, context: SpringContext, extension?: string): JavaConfiguration | undefined;
}

export interface SpringIndexOptions {
  java?: SpringJava;
  /** For the XML files a configuration's @ImportResource adds. */
  resources?: SpringResources;
  parse?: (file: string, extension: string) => SpringFile;
}

/** XML beans whose class is read as a possible configuration class (by Spring's naming habit). */
const CONFIG_CLASS_NAME = /Config(uration)?$/;

/** A classpath location without its prefix and leading slashes: `classpath:/a/b.xml` → `a/b.xml`. */
export function classpathPath(value: string): string {
  return value.trim().replace(/^classpath\*?:/, '').replace(/^\/+/, '');
}

export class SpringIndex {
  private readonly registrations = new Map<string, Map<string, Registration[]>>();
  private readonly contextsByFile = new Map<string, string[]>();
  private readonly beansByClass = new Map<string, SpringBean[]>();
  private readonly referencesByName = new Map<string, SpringReference[]>();
  private readonly processResources = new Map<string, Map<string, SpringBean>>();
  /** Contexts each class is a bean in, and the packages each context's component scans cover. */
  private readonly classContexts = new Map<string, Set<string>>();
  private readonly scannedPackages = new Map<string, string[]>();
  /** Contexts of the scanned classes that extend or implement each type. */
  private readonly subclassContexts = new Map<string, Set<string>>();
  private readonly live = new Map<string, SpringBean[]>();

  readonly contexts: readonly SpringContext[];
  /** How locations resolve to files (when the index was built with them). */
  readonly resources: SpringResources | undefined;

  constructor(
    contexts: readonly SpringContext[],
    readonly files: ReadonlyMap<string, SpringFile>,
    /** Whether `extension` loads after `dependency` for sure: it requires it, directly or not. */
    readonly dependsOn: (extension: string, dependency: string) => boolean,
    options: SpringIndexOptions = {},
  ) {
    const { java, resources, parse } = options;
    this.resources = resources;
    // Configuration classes can add files to a context: work on copies.
    const copies = contexts.map((c) => ({ ...c, files: [...c.files] }));
    this.contexts = copies;
    for (const context of copies) {
      const names = new Map<string, Registration[]>();
      const scanned = new Set<string>();
      const configured = new Set<string>();
      const inContext = new Set(context.files);
      let order = 0;
      const add = (registration: Omit<Registration, 'order' | 'context'>) => {
        const list = names.get(registration.name) ?? [];
        list.push({ ...registration, context: context.id, order: order++ });
        names.set(registration.name, list);
        const className = registration.bean?.className;
        if (className) this.classContexts.set(className, (this.classContexts.get(className) ?? new Set()).add(context.id));
        for (const supertype of registration.bean?.supertypes ?? []) {
          this.subclassContexts.set(supertype, (this.subclassContexts.get(supertype) ?? new Set()).add(context.id));
        }
      };
      const notePackages = (packages: string[]) => this.scannedPackages.set(context.id, [...(this.scannedPackages.get(context.id) ?? []), ...packages]);

      const scan = (s: SpringScan) => {
        for (const bean of java?.beans(s, context) ?? []) {
          // A class two scans find is registered once, as Spring skips a compatible candidate.
          const key = `${bean.file}#${bean.className}`;
          if (scanned.has(key)) continue;
          scanned.add(key);
          for (const name of bean.names) add({ name, kind: 'bean', bean, extension: bean.extension });
          if (bean.className) configure(bean.className);
        }
      };

      /** A configuration class: its @Bean methods, scans, imports and imported XML. */
      const configure = (className: string, extension?: string) => {
        if (!java?.configuration || configured.has(className)) return;
        configured.add(className);
        const config = java.configuration(className, context, extension);
        if (!config) return;
        this.classContexts.set(className, (this.classContexts.get(className) ?? new Set()).add(context.id));
        for (const bean of config.beans) for (const name of bean.names) add({ name, kind: 'bean', bean, extension: bean.extension });
        for (const s of config.scans) {
          notePackages(s.packages);
          scan(s);
        }
        for (const imported of config.imports) configure(imported);
        for (const location of config.importResources) {
          for (const file of resources ? resources.expand(resources.importResource(location, context)) : []) {
            if (inContext.has(file)) continue;
            inContext.add(file);
            context.files.push(file);
            register(file);
          }
        }
      };

      const register = (file: string) => {
        this.contextsByFile.set(file, [...(this.contextsByFile.get(file) ?? []), context.id]);
        const spring = files.get(file) ?? (parse && resources ? parse(file, resources.extensionOf(file)) : undefined);
        if (!spring) return;
        for (const s of spring.scans) notePackages(s.packages);
        // Document order: aliases, beans and component scans interleave, so sort by position.
        const entries = [
          ...spring.beans.filter((b) => b.topLevel).map((bean) => ({ at: bean.location.range.start, bean })),
          ...spring.aliases.map((alias) => ({ at: alias.location.range.start, alias })),
          ...(java ? spring.scans : []).map((scan) => ({ at: scan.location.range.start, scan })),
        ].sort((a, b) => a.at.line - b.at.line || a.at.character - b.at.character);
        for (const entry of entries) {
          if ('bean' in entry) {
            for (const name of entry.bean.names) add({ name, kind: 'bean', bean: entry.bean, extension: spring.extension });
            // Looked for next to the XML: a lookup in every source folder costs too much for each.
            if (entry.bean.className && CONFIG_CLASS_NAME.test(entry.bean.className)) configure(entry.bean.className, spring.extension);
          } else if ('alias' in entry) add({ name: entry.alias.alias, kind: 'alias', alias: entry.alias, extension: spring.extension });
          else scan(entry.scan);
        }
      };

      for (const file of [...context.files]) register(file);
      for (const className of context.configClasses ?? []) configure(className);
      this.registrations.set(context.id, names);
    }
    for (const spring of files.values()) {
      for (const bean of spring.beans) {
        if (bean.className) this.beansByClass.set(bean.className, [...(this.beansByClass.get(bean.className) ?? []), bean]);
      }
      for (const reference of spring.references) {
        this.referencesByName.set(reference.name, [...(this.referencesByName.get(reference.name) ?? []), reference]);
      }
    }
  }

  context(id: string): SpringContext | undefined {
    return this.contexts.find((c) => c.id === id);
  }

  /** Every context a file is read in. */
  contextsOf(file: string): readonly string[] {
    return this.contextsByFile.get(file) ?? [];
  }

  /** The context a file is read in: a web context for files of a web module, otherwise core. */
  contextFor(file: string, webExtension?: string): string {
    if (webExtension && this.registrations.has(`web:${webExtension}`)) return `web:${webExtension}`;
    const contexts = this.contextsByFile.get(file) ?? [];
    return contexts.find((c) => c.startsWith('web:')) ?? contexts.find((c) => c === 'core') ?? contexts[0] ?? 'core';
  }

  /** Who wins for `name` in a context (looking in parent contexts too), following aliases. */
  resolve(contextId: string, name: string): Resolution | undefined {
    const first = this.lookup(contextId, name);
    if (!first) return undefined;
    const steps: Registration[] = [first.winner];
    const seen = new Set([name]);
    let current = first.winner;
    while (current.kind === 'alias' && current.alias && !seen.has(current.alias.name)) {
      seen.add(current.alias.name);
      const next = this.lookup(contextId, current.alias.name);
      if (!next) break;
      steps.push(next.winner);
      current = next.winner;
    }
    const replaced = first.replaced;
    const uncertain = replaced.filter((r) => r.extension !== first.winner.extension && !this.dependsOn(first.winner.extension, r.extension));
    const result: Resolution = { name, steps, replaced, uncertain };
    if (current.bean) result.bean = current.bean;
    return result;
  }

  /** Every registration of a name, in every context. */
  registrationsOf(name: string): Registration[] {
    return [...this.registrations.values()].flatMap((names) => names.get(name) ?? []);
  }

  beansWithClass(className: string): SpringBean[] {
    return this.beansByClass.get(className) ?? [];
  }

  referencesTo(name: string): SpringReference[] {
    return this.referencesByName.get(name) ?? [];
  }

  /**
   * The business process files a context loads: the `resource` of each ProcessDefinitionResource
   * bean that wins for its name, by classpath path (`a/b/order-process.xml`).
   */
  processDefinitions(contextId: string): ReadonlyMap<string, SpringBean> {
    let found = this.processResources.get(contextId);
    if (found) return found;
    found = new Map();
    const seen = new Set<string>();
    for (let id: string | undefined = contextId; id; id = this.context(id)?.parent) {
      for (const [name, list] of this.registrations.get(id) ?? []) {
        if (seen.has(name) || !list.some((r) => r.bean?.resource)) continue;
        seen.add(name);
        const bean = this.lookup(contextId, name)?.winner.bean;
        if (bean?.resource) found.set(classpathPath(bean.resource), bean);
      }
      // Beans without a name are registered too, under a generated one.
      for (const file of this.context(id)?.files ?? []) {
        for (const bean of this.files.get(file)?.beans ?? []) {
          if (bean.topLevel && !bean.id && bean.resource) found.set(classpathPath(bean.resource), bean);
        }
      }
    }
    this.processResources.set(contextId, found);
    return found;
  }

  /**
   * The contexts a class belongs to: those with a bean of the class, else those whose component
   * scans cover its package, else those of the scanned classes that extend it (an abstract base
   * controller).
   */
  contextsOfClass(className: string): string[] {
    const beans = this.classContexts.get(className);
    if (beans?.size) return [...beans];
    const packageName = className.slice(0, className.lastIndexOf('.'));
    const scanning = [...this.scannedPackages].filter(([, packages]) => packages.some((p) => packageName === p || packageName.startsWith(`${p}.`))).map(([id]) => id);
    if (scanning.length) return scanning;
    return [...(this.subclassContexts.get(className) ?? [])];
  }

  /**
   * The beans a context makes from its XML files (not its parents'), in the order Spring lists
   * them: top-level and not abstract; for a name, the bean definition that wins it, where the name
   * was first registered (Spring keeps that place when a later file replaces the bean), also when
   * an alias of that name came later (the definition is still made); a bean without a name where
   * it stands. What assembles beans by type (the interceptor registry's mappings, the post
   * processors of populator lists) sees these.
   */
  liveBeans(contextId: string): readonly SpringBean[] {
    const known = this.live.get(contextId);
    if (known) return known;
    const found: SpringBean[] = [];
    const seen = new Set<string>();
    for (const file of this.context(contextId)?.files ?? []) {
      for (const bean of this.files.get(file)?.beans ?? []) {
        if (!bean.topLevel || bean.implicit) continue;
        const name = bean.names[0];
        if (!name) {
          if (!bean.abstract) found.push(bean);
          continue;
        }
        if (seen.has(name)) continue;
        seen.add(name);
        const winner = this.definitionIn(contextId, name);
        if (winner && !winner.abstract) found.push(winner);
      }
    }
    this.live.set(contextId, found);
    return found;
  }

  /**
   * The bean a context itself defines under this name as its bean name (its id, or else its first
   * name), as Spring's getBeanDefinition finds it: in the context's own definitions only, and
   * whatever aliases say. An alias registered under a bean's name later takes the name for
   * getBean and for `parent`, but leaves the definition there (Spring 6.2: registerAlias doesn't
   * remove it; a bean registered under an alias's name removes the alias).
   */
  definitionIn(contextId: string, name: string): SpringBean | undefined {
    const list = this.registrations.get(contextId)?.get(name) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const bean = list[i]!.bean;
      if (list[i]!.kind === 'bean' && bean?.names[0] === name) return bean;
    }
    return undefined;
  }

  /**
   * Every bean definition a context registers itself (not its parents'), as Spring's
   * getBeanNamesForType goes through them: for each bean name the definition that wins it
   * (`definitionIn`), XML beans, scanned components and @Bean methods alike, and the top-level XML
   * beans without a name, which Spring registers under a generated one. Abstract definitions and
   * implicit ones are left out.
   */
  ownBeans(contextId: string): readonly SpringBean[] {
    const found = new Set<SpringBean>();
    for (const name of this.registrations.get(contextId)?.keys() ?? []) {
      const bean = this.definitionIn(contextId, name);
      if (bean && !bean.abstract && !bean.implicit) found.add(bean);
    }
    for (const file of this.context(contextId)?.files ?? []) {
      for (const bean of this.files.get(file)?.beans ?? []) {
        if (bean.topLevel && !bean.names.length && !bean.abstract && !bean.implicit) found.add(bean);
      }
    }
    return [...found];
  }

  /** Whether a context itself registers the name, as a bean or an alias (Spring's containsLocalBean, near enough). */
  hasOwnName(contextId: string, name: string): boolean {
    return Boolean(this.registrations.get(contextId)?.get(name)?.length);
  }

  /** A bean's class: its own, or the nearest parent's (up a few levels); undefined for a bean a factory makes. */
  classOf(bean: SpringBean, contextId: string): string | undefined {
    let current: SpringBean | undefined = bean;
    for (let depth = 0; current && depth < 10; depth++) {
      if (current.className) return current.className;
      if (current.factory || !current.parent) return undefined;
      current = this.resolve(contextId, current.parent)?.bean;
    }
    return undefined;
  }

  /** Registered names of a context and its parents, for completion and search. */
  namesIn(contextId: string): string[] {
    const names = new Set<string>();
    for (let id: string | undefined = contextId; id; id = this.context(id)?.parent) {
      for (const name of this.registrations.get(id)?.keys() ?? []) names.add(name);
    }
    return [...names];
  }

  private lookup(contextId: string, name: string): { winner: Registration; replaced: Registration[] } | undefined {
    for (let id: string | undefined = contextId; id; id = this.context(id)?.parent) {
      const list = this.registrations.get(id)?.get(name);
      if (list?.length) return { winner: list.at(-1)!, replaced: list.slice(0, -1) };
    }
    return undefined;
  }
}

/** Reads and parses every Spring file of the project's contexts, and what Java declares. */
export function buildSpringIndex(project: ProjectModel, java: SpringJava = new ComponentScanner(project, new JavaFiles(project))): SpringIndex {
  const parsed = new Map<string, SpringFile>();
  const parse = (file: string, extension: string) => {
    let spring = parsed.get(file);
    if (!spring) {
      spring = parseSpringXml(readText(file), file, extension);
      parsed.set(file, spring);
    }
    return spring;
  };
  const readImports = (file: string, extension: string) => parse(file, extension).imports.map((i) => i.resource);
  const resources = springResources(project, readImports);
  const contexts = springContextsOf(project, readImports, resources);
  return new SpringIndex(contexts, parsed, dependencyChecker(project), { java, resources, parse });
}

/** Whether `extension` loads after `dependency` for sure: it requires it, directly or not. */
export function dependencyChecker(project: ProjectModel): (extension: string, dependency: string) => boolean {
  const byName = new Map(project.extensions.map((e) => [e.name, e]));
  const platform = new Set(project.extensions.filter((e) => e.reason === 'platform').map((e) => e.name));
  const closure = new Map<string, Set<string>>();
  const dependenciesOf = (name: string): Set<string> => {
    const cached = closure.get(name);
    if (cached) return cached;
    const result = new Set<string>();
    closure.set(name, result);
    const extension = byName.get(name);
    const direct = [...(extension?.requires ?? []), ...(name !== 'core' ? ['core'] : []), ...(platform.has(name) ? [] : platform)];
    for (const dependency of direct) {
      if (dependency === name || result.has(dependency)) continue;
      result.add(dependency);
      for (const transitive of dependenciesOf(dependency)) result.add(transitive);
    }
    return result;
  };
  return (extension, dependency) => dependenciesOf(extension).has(dependency);
}
