// Spring contexts of a project, assembled the way the platform does, and bean name resolution.
//
// - global context: every loaded extension's `<ext>.global-context` files
// - core context (child of global): every loaded extension's `<ext>.application-context` files
// - one web context per web module (child of core): contextConfigLocation in its web.xml, plus
//   `<webext>.additionalWebSpringConfigs.<addon>` files from any loaded extension
// Files listed in a property are comma-separated, relative to the extension's resources folder or
// `classpath:` paths (the resources folders of all loaded extensions). Imports are followed;
// an imported file comes before the file importing it.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { isInside } from './paths';
import type { LoadedExtension, ProjectModel } from './discovery';
import { readProperties } from './properties';
import { parseSpringXml, type SpringAlias, type SpringBean, type SpringFile, type SpringReference } from './springXml';
import { childElement, childElements, parseXml } from './xml';
import { readText } from './readText';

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
}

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

/** Reads the extension's project.properties, with config/local.properties on top. */
export function projectProperties(project: ProjectModel): Map<string, string> {
  const merged = new Map<string, string>();
  for (const extension of project.extensions) {
    for (const [k, v] of readProperties(path.join(extension.dir, 'project.properties'))) merged.set(k, v);
  }
  for (const [k, v] of readProperties(path.join(project.layout.configDir, 'local.properties'))) merged.set(k, v);
  return merged;
}

/**
 * Finds the files of every Spring context. `readImports` returns the import resources of a
 * Spring file (from the cache when possible).
 */
export function springContextsOf(project: ProjectModel, readImports: (file: string, extension: string) => string[]): SpringContext[] {
  const properties = projectProperties(project);
  const resources = (e: LoadedExtension) => path.join(e.dir, 'resources');
  const classpath = (relative: string, first: LoadedExtension | undefined) => {
    const clean = relative.replace(/^\/+/, '');
    for (const e of first ? [first, ...project.extensions] : project.extensions) {
      const file = path.join(resources(e), clean);
      if (existsSync(file)) return { file, extension: e.name };
    }
    return undefined;
  };
  const extensionOf = (file: string) =>
    project.extensions.find((e) => isInside(e.dir, file))?.name ?? project.extensions[0]?.name ?? '';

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

  const expand = (roots: { file: string; extension: string }[]): string[] => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const visit = (file: string, extension: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const from = project.extensions.find((e) => e.name === extension);
      for (const resource of readImports(file, extension)) {
        const target = resolve(resource, from, resource.startsWith('classpath') ? undefined : path.dirname(file));
        if (target) visit(target.file, target.extension);
      }
      ordered.push(file);
    };
    for (const root of roots) visit(root.file, root.extension);
    return ordered;
  };

  const listed = (key: (e: LoadedExtension) => string) =>
    project.extensions.flatMap((e) =>
      (properties.get(key(e)) ?? '')
        .split(',')
        .flatMap((v) => resolve(v, e) ?? []),
    );

  const contexts: SpringContext[] = [
    { id: 'global', kind: 'global', label: 'global context', files: expand(listed((e) => `${e.name}.global-context`)) },
    { id: 'core', kind: 'core', label: 'core context', parent: 'global', files: expand(listed((e) => `${e.name}.application-context`)) },
  ];

  for (const web of project.extensions.filter((e) => e.webModule)) {
    const webroot = path.join(web.dir, 'web', 'webroot');
    const roots = webXmlConfigLocations(path.join(webroot, 'WEB-INF', 'web.xml')).flatMap((v) => resolve(v, web, webroot) ?? []);
    const prefix = `${web.name}.additionalWebSpringConfigs.`;
    for (const [key, value] of properties) {
      if (!key.startsWith(prefix)) continue;
      const addon = project.extensions.find((e) => e.name === key.slice(prefix.length));
      roots.push(...value.split(',').flatMap((v) => resolve(v, addon) ?? []));
    }
    contexts.push({
      id: `web:${web.name}`,
      kind: 'web',
      label: `${web.name} web context`,
      extension: web.name,
      parent: 'core',
      files: expand(roots),
    });
  }
  return contexts;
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

export class SpringIndex {
  private readonly registrations = new Map<string, Map<string, Registration[]>>();
  private readonly contextsByFile = new Map<string, string[]>();
  private readonly beansByClass = new Map<string, SpringBean[]>();
  private readonly referencesByName = new Map<string, SpringReference[]>();

  constructor(
    readonly contexts: readonly SpringContext[],
    readonly files: ReadonlyMap<string, SpringFile>,
    private readonly dependsOn: (extension: string, dependency: string) => boolean,
  ) {
    for (const context of contexts) {
      const names = new Map<string, Registration[]>();
      let order = 0;
      for (const file of context.files) {
        this.contextsByFile.set(file, [...(this.contextsByFile.get(file) ?? []), context.id]);
        const spring = files.get(file);
        if (!spring) continue;
        const add = (registration: Omit<Registration, 'order' | 'context'>) => {
          const list = names.get(registration.name) ?? [];
          list.push({ ...registration, context: context.id, order: order++ });
          names.set(registration.name, list);
        };
        // Document order: aliases and beans interleave, so sort by position.
        const entries = [
          ...spring.beans.filter((b) => b.topLevel).map((bean) => ({ at: bean.location.range.start, bean })),
          ...spring.aliases.map((alias) => ({ at: alias.location.range.start, alias })),
        ].sort((a, b) => a.at.line - b.at.line || a.at.character - b.at.character);
        for (const entry of entries) {
          if ('bean' in entry) for (const name of entry.bean.names) add({ name, kind: 'bean', bean: entry.bean, extension: spring.extension });
          else add({ name: entry.alias.alias, kind: 'alias', alias: entry.alias, extension: spring.extension });
        }
      }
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

/** Reads and parses every Spring file of the project's contexts. */
export function buildSpringIndex(project: ProjectModel): SpringIndex {
  const parsed = new Map<string, SpringFile>();
  const parse = (file: string, extension: string) => {
    let spring = parsed.get(file);
    if (!spring) {
      spring = parseSpringXml(readText(file), file, extension);
      parsed.set(file, spring);
    }
    return spring;
  };
  const contexts = springContextsOf(project, (file, extension) => parse(file, extension).imports.map((i) => i.resource));
  return new SpringIndex(contexts, parsed, dependencyChecker(project));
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
