// What each tool answers, read from the indexes the language server's hovers and Find References
// read: facts as JSON, paths relative to the project folder with the line ("path:line"), small by
// default with a limit to get more. Nothing here reads a file the indexes haven't read.
import path from 'node:path';
import {
  attributeKey,
  parseFlexibleSearch,
  parseImpex,
  setByPlatform,
  type AttributeDeclaration,
  type CheckSeverity,
  type Location as CoreLocation,
  type Registration,
  type SpringBean,
  type TypeInfo,
} from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import { collectProblems } from '../cli/projectRun';
import { relativePath, SEVERITY_ORDER, toReported, type ReportedProblem } from '../cli/reports';
import { flexibleSearchFixes, fxsDiagnostics, type QueryLanguage } from '../features/flexibleSearch';
import { impexDiagnostics, impexFile } from '../features/impex';
import { closest, quickFixes, type QuickFixes } from '../features/quickFixes';
import { registrationLocation } from '../features/springBeans';
import { formatType } from '../features/typeMarkdown';
import type { ProjectState } from '../workspace';
import type { ToolResult } from './protocol';
import type { ProjectHost, Stage } from './projectHost';

export type Args = Record<string, unknown>;

/** What an answer is worked out from. */
export interface Ask {
  host: ProjectHost;
  project: ProjectState;
}

type Answer = { structured: Record<string, unknown> } | { error: string };

const SEVERITY: Record<number, CheckSeverity> = {
  [DiagnosticSeverity.Error]: 'error',
  [DiagnosticSeverity.Warning]: 'warning',
  [DiagnosticSeverity.Information]: 'info',
  [DiagnosticSeverity.Hint]: 'hint',
};

/** Keys whose values aren't given out: they look like secrets. */
const SECRET_KEY = /passw|pwd|secret|token|credential|private[._-]?key|api[._-]?key|access[._-]?key/i;

const str = (args: Args, name: string): string | undefined => (typeof args[name] === 'string' ? (args[name] as string) : undefined);
const num = (args: Args, name: string, byDefault: number): number => (typeof args[name] === 'number' ? (args[name] as number) : byDefault);
const bool = (args: Args, name: string, byDefault: boolean): boolean => (typeof args[name] === 'boolean' ? (args[name] as boolean) : byDefault);

/** The stage of reading a tool waits for. */
export function stageOf(tool: string, args: Args): Stage {
  switch (tool) {
    case 'extensions':
    case 'dto':
    case 'check_query':
    case 'property':
      return 'loaded';
    case 'references':
      return args.kind === 'type' || args.kind === 'attribute' ? 'impex' : args.kind === 'property' ? 'properties' : args.kind === 'dto' ? 'loaded' : 'jars';
    case 'project_problems':
      return 'localizations';
    default:
      // The Spring index with the jars' XML: item_type (interceptors), spring_*, check_impex (classes and beans).
      return 'jars';
  }
}

/** Works out a tool's answer; a tool that isn't here is a mistake of ours. */
export function answer(tool: string, ask: Ask, args: Args): Answer {
  switch (tool) {
    case 'extensions':
      return extensions(ask, args);
    case 'item_type':
      return itemType(ask, args);
    case 'dto':
      return dto(ask, args);
    case 'spring_contexts':
      return springContexts(ask);
    case 'spring_bean':
      return springBean(ask, args);
    case 'references':
      return references(ask, args);
    case 'check_impex':
      return checkImpex(ask, args);
    case 'check_query':
      return checkQuery(ask, args);
    case 'project_problems':
      return projectProblems(ask, args);
    case 'property':
      return property(ask, args);
    default:
      throw new Error(`No answer for the tool ${tool}`);
  }
}

/** An answer as a tool result: with the project and the notes first. */
export function toResult(ask: Ask, found: Answer, notes: readonly string[]): ToolResult {
  if ('error' in found) return { isError: true, text: [found.error, ...notes].join('\n') };
  const project = relativePath(ask.host.folder, ask.project.layout.hybrisDir) || '.';
  const { notes: own, ...rest } = found.structured as { notes?: string[] };
  const all = [...notes, ...(own ?? [])];
  return { structured: { project, ...(all.length ? { notes: all } : {}), ...rest } };
}

// --- Places ---------------------------------------------------------------------------

function rel(ask: Ask, file: string): string {
  return relativePath(ask.host.folder, file);
}

/** "path:line", relative to the project folder. */
function at(ask: Ask, location: CoreLocation | { file: string; range: { start: { line: number } } }): string {
  return `${rel(ask, location.file)}:${location.range.start.line + 1}`;
}

/** Up to `count` close names, as a sentence's end; empty when there are none. */
function didYouMean(word: string, candidates: Iterable<string>, count = 5): string {
  const names = closest(word, candidates, count);
  return names.length ? ` Close names: ${names.join(', ')}.` : '';
}

function truncated(notes: string[], shown: number, total: number, what: string): void {
  if (shown < total) notes.push(`${total - shown} more ${what} not shown; raise "limit" to see them.`);
}

// --- extensions -------------------------------------------------------------------------

const REASONS = {
  platform: 'a platform extension, always loaded',
  listed: 'listed in localextensions.xml',
  autoload: 'found in a path of localextensions.xml with autoload="true"',
  required: 'required by another loaded extension',
} as const;

function extensions(ask: Ask, args: Args): Answer {
  const model = ask.project.model;
  const name = str(args, 'name');
  if (name !== undefined) return extension(ask, name);
  const area = str(args, 'area') ?? 'own';
  const limit = num(args, 'limit', 200);
  const picked = model.extensions.filter((e) => area === 'all' || (area === 'own' ? e.area === 'custom' || e.area === 'other' : e.area === area));
  const byArea: Record<string, number> = {};
  for (const e of model.extensions) byArea[e.area] = (byArea[e.area] ?? 0) + 1;
  const notes: string[] = [];
  truncated(notes, Math.min(limit, picked.length), picked.length, 'extensions');
  return {
    structured: {
      ...(notes.length ? { notes } : {}),
      counts: { loaded: model.extensions.length, byArea, onDisk: model.availableCount, listed: picked.length },
      extensions: picked.slice(0, limit).map((e) => ({ name: e.name, area: e.area, reason: e.reason, ...(e.requiredBy ? { requiredBy: e.requiredBy } : {}), path: rel(ask, e.dir) })),
      shown: Math.min(limit, picked.length),
    },
  };
}

function extension(ask: Ask, name: string): Answer {
  const model = ask.project.model;
  const info = model.available.find((e) => e.name === name) ?? model.available.find((e) => e.name.toLowerCase() === name.toLowerCase());
  if (!info) return { error: `No extension named ${name} in the folders the platform searches.${didYouMean(name, model.available.map((e) => e.name))}` };
  const loadedNames = new Set(model.extensions.map((e) => e.name));
  const loaded = model.extensions.find((e) => e.name === info.name);
  // From the reason it's loaded at the start (localextensions.xml) to this extension.
  const why: string[] = [];
  const seen = new Set<string>();
  for (let current = loaded; current && !seen.has(current.name); current = current.requiredBy ? model.extensions.find((e) => e.name === current!.requiredBy) : undefined) {
    seen.add(current.name);
    why.unshift(current.reason === 'required' ? `${current.name} is required by ${current.requiredBy}` : `${current.name} is ${REASONS[current.reason]}`);
    if (current.reason !== 'required') break;
  }
  const spring = ask.project.spring;
  const webContext = info.webModule ? spring.contexts.find((c) => c.kind === 'web' && c.extension === info.name) : undefined;
  return {
    structured: {
      extension: {
        name: info.name,
        area: info.area,
        loaded: Boolean(loaded),
        ...(loaded ? { loadOrder: model.extensions.indexOf(loaded) + 1, reason: loaded.reason, why } : { why: ['not listed in localextensions.xml, in no autoload path, and no loaded extension requires it'] }),
        path: rel(ask, info.dir),
        extensionInfo: at(ask, { file: info.file, range: info.nameRange }),
        requires: info.requires.map((r) => ({ name: r, loaded: loadedNames.has(r) })),
        requiredBy: model.extensions.filter((e) => e.requires.includes(info.name)).map((e) => e.name),
        ...(info.requiredByAll ? { requiredByAll: true } : {}),
        ...(info.coreModule ? { coreModule: true } : {}),
        ...(info.webModule ? { webModule: { ...(info.webModule.webRoot ? { webRoot: info.webModule.webRoot } : {}), ...(webContext ? { springContext: webContext.id } : {}) } } : {}),
        ...(Object.keys(info.meta).length ? { meta: info.meta } : {}),
      },
    },
  };
}

// --- item_type ----------------------------------------------------------------------------

/** What an attribute's modifiers are when items.xml doesn't set them (items.xsd's defaults). */
const MODIFIER_DEFAULTS: Record<string, string> = { read: 'true', write: 'true', search: 'true', optional: 'true', initial: 'false', unique: 'false', partof: 'false', private: 'false', removable: 'true', dontOptimize: 'false', encrypted: 'false' };

/** The modifiers that differ from the defaults; undefined when none do. */
function setModifiers(modifiers: Record<string, string>): Record<string, string> | undefined {
  const set = Object.entries(modifiers).filter(([k, v]) => MODIFIER_DEFAULTS[k] !== v.toLowerCase());
  return set.length ? Object.fromEntries(set) : undefined;
}

/** An attribute in a list: the line is in its extension's items.xml, which `itemsFiles` names. */
function attributeEntry(a: AttributeDeclaration, declaredOn: string, code: string): Record<string, unknown> {
  return {
    qualifier: a.qualifier,
    type: formatType(a),
    ...(declaredOn.toLowerCase() !== code.toLowerCase() ? { declaredOn } : {}),
    extension: a.extension,
    line: a.location.range.start.line + 1,
    ...(setModifiers(a.modifiers) ? { modifiers: setModifiers(a.modifiers) } : {}),
    ...(a.persistence && a.persistence !== 'property' ? { persistence: a.persistence } : {}),
    ...(a.relation ? { relation: a.relation } : {}),
  };
}

/** extension → its file, for the lines of a list (each extension has one items.xml and one beans.xml). */
function filesOf(ask: Ask, located: readonly { extension: string; location: CoreLocation }[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const { extension, location } of located) files[extension] ??= rel(ask, location.file);
  return files;
}

function itemType(ask: Ask, args: Args): Answer {
  const { types } = ask.project;
  const code = str(args, 'code')!.trim();
  const info = types.get(code);
  if (!info) {
    const platform = ask.project.layout.platformDir ? '' : " SAP's platform isn't in the project folder, so its types are unknown.";
    return { error: `No type ${code} in the items.xml files of the loaded extensions.${didYouMean(code, types.all().map((t) => t.code))}${platform}` };
  }
  if (info.builtIn) return { structured: { code: info.code, kind: 'atomic', builtIn: true, description: 'Java primitive type' } };
  const limit = num(args, 'limit', 50);
  const notes: string[] = [];
  const out: Record<string, unknown> = { code: info.code, kind: info.kind };
  if (info.creator?.abstract) out.abstract = true;
  out.created = info.creator ? { extension: info.creator.extension, at: at(ask, info.creator.location) } : null;
  if (!info.creator) notes.push('No loaded extension creates this type; it is only extended or used.');
  const extendedIn = info.declarations.filter((d) => d !== info.creator && !d.generatedBy).map((d) => ({ extension: d.extension, at: at(ask, d.location) }));
  if (extendedIn.length) out.extendedIn = extendedIn;
  if (info.creator?.description) out.description = info.creator.description;
  if (info.creator?.generatedBy) out.generatedFor = info.creator.generatedBy;

  const qualifier = str(args, 'attribute');
  if (qualifier !== undefined) {
    const found = types.findAttribute(info.code, qualifier.trim());
    if (!found) return { error: `${info.code} has no attribute ${qualifier}, own or inherited.${didYouMean(qualifier, types.attributesOf(info.code).map((a) => a.attribute.qualifier))}` };
    const a = found.attribute;
    out.attribute = {
      qualifier: a.qualifier,
      declaredOn: found.declaredOn,
      type: formatType(a),
      extension: a.extension,
      at: at(ask, a.location),
      ...(a.description ? { description: a.description } : {}),
      ...(a.persistence ? { persistence: a.persistence } : {}),
      ...(a.columnTypes?.length ? { columnTypes: a.columnTypes } : {}),
      ...(a.attributeHandler ? { attributeHandler: a.attributeHandler } : {}),
      ...(a.metatype ? { metatype: a.metatype } : {}),
      modifiers: a.modifiers,
      ...(a.defaultValue ? { defaultValue: a.defaultValue } : {}),
      ...(a.relation ? { relation: a.relation } : {}),
      ...(a.redeclare ? { redeclare: true } : {}),
    };
    return { structured: { ...(notes.length ? { notes } : {}), ...out } };
  }

  if (info.kind === 'item') {
    const supertypes = types.superTypes(info.code);
    out.supertypes = supertypes.map((t) => t.code);
    const deployed = [info, ...supertypes].find((t) => t.creator?.deployment);
    if (deployed?.creator?.deployment) {
      const d = deployed.creator.deployment;
      out.deployment = { table: d.table, typecode: d.typecode, ...(deployed !== info ? { declaredOn: deployed.code } : {}), at: at(ask, d.location) };
    }
    const model = modelClassOf(ask, info);
    if (model) out.modelClass = model;
    const inherited = bool(args, 'inherited', true);
    const all = types.attributesOf(info.code);
    const own = all.filter((a) => a.declaredOn.toLowerCase() === info.code.toLowerCase());
    const listed = inherited ? all : own;
    const shown = listed.slice(0, limit);
    out.itemsFiles = filesOf(ask, shown.map((a) => a.attribute));
    out.attributes = shown.map((a) => attributeEntry(a.attribute, a.declaredOn, info.code));
    out.attributeCounts = { own: own.length, inherited: all.length - own.length, shown: Math.min(limit, listed.length) };
    truncated(notes, Math.min(limit, listed.length), listed.length, 'attributes');
    const relations = types.all().filter((t) => {
      const r = t.creator?.relation;
      return r && (r.source.type.toLowerCase() === info.code.toLowerCase() || r.target.type.toLowerCase() === info.code.toLowerCase());
    });
    // The relations' ends, the indexes and the interceptors with "detail"; their names and counts without.
    const detail = bool(args, 'detail', false);
    if (relations.length) {
      const end = (e: { type: string; qualifier?: string; many: boolean }) => `${e.type}${e.qualifier ? ` as ${e.qualifier}` : ''} (${e.many ? 'many' : 'one'})`;
      out.relations = detail
        ? relations.map((t) => ({ code: t.code, extension: t.creator!.extension, at: at(ask, t.creator!.location), source: end(t.creator!.relation!.source), target: end(t.creator!.relation!.target) }))
        : relations.map((t) => t.code);
    }
    const indexes = info.declarations.flatMap((d) => d.indexes ?? []);
    if (indexes.length) out.indexes = detail ? indexes.map((i) => ({ name: i.name, unique: i.unique, keys: i.keys, at: at(ask, i.location) })) : indexes.map((i) => i.name);
    const interceptors = interceptorsOf(ask, info.code);
    if (interceptors.length) {
      if (detail) out.interceptors = interceptors;
      else {
        const byKind: Record<string, number> = {};
        for (const i of interceptors) if (!i.notRun) byKind[i.kind as string] = (byKind[i.kind as string] ?? 0) + 1;
        out.interceptorCounts = byKind;
      }
    }
    if (!detail && (relations.length || indexes.length || interceptors.length)) notes.push('"detail": true lists the ends of the relations, the keys of the indexes and each interceptor with its mapping.');
  } else if (info.kind === 'enum') {
    out.values = info.enumValues.slice(0, limit).map((v) => ({ code: v.code, extension: v.extension }));
    if (info.creator?.dynamic) out.dynamic = true;
    truncated(notes, Math.min(limit, info.enumValues.length), info.enumValues.length, 'values');
  } else if (info.kind === 'collection' && info.creator) {
    out.elementType = info.creator.elementType;
    out.collectionType = info.creator.collectionType ?? 'collection';
  } else if (info.kind === 'map' && info.creator) {
    out.argumentType = info.creator.argumentType;
    out.returnType = info.creator.returnType;
  } else if (info.kind === 'relation' && info.creator?.relation) {
    const r = info.creator.relation;
    const end = (e: typeof r.source) => ({ type: e.type, ...(e.qualifier ? { qualifier: e.qualifier } : {}), cardinality: e.many ? 'many' : 'one', navigable: e.navigable, ...(e.many ? { collectionType: e.collectionType ?? 'collection', ordered: e.ordered } : {}) });
    out.source = end(r.source);
    out.target = end(r.target);
    if (r.localized) out.localized = true;
  }

  const direct = types.subTypes(info.code);
  const descendants = allSubtypes(info, types);
  if (descendants.length) {
    const listed = bool(args, 'subtypes', false) ? descendants : direct;
    out.subtypes = listed.slice(0, limit).map((t) => t.code);
    out.subtypeCount = descendants.length;
    if (!bool(args, 'subtypes', false) && descendants.length > direct.length) notes.push(`Only the ${direct.length} direct subtypes are listed of ${descendants.length}; "subtypes": true lists them all.`);
    else truncated(notes, Math.min(limit, listed.length), listed.length, 'subtypes');
  }
  return { structured: { ...(notes.length ? { notes } : {}), ...out } };
}

function allSubtypes(info: TypeInfo, types: ProjectState['types']): TypeInfo[] {
  const found: TypeInfo[] = [];
  const seen = new Set<string>([info.code.toLowerCase()]);
  const pending = [...types.subTypes(info.code)];
  for (let t = pending.shift(); t; t = pending.shift()) {
    if (seen.has(t.code.toLowerCase())) continue;
    seen.add(t.code.toLowerCase());
    found.push(t);
    pending.push(...types.subTypes(t.code));
  }
  return found;
}

/** The generated Model class's file (or an enum's class), when the generated sources are on disk. */
function modelClassOf(ask: Ask, info: TypeInfo): string | undefined {
  const name = info.kind === 'item' ? `${info.code}Model` : info.code;
  const [file] = ask.project.java.findGenerated(name).filter((f) => info.kind === 'item' || f.includes(`${path.sep}enums${path.sep}`));
  return file ? rel(ask, file) : undefined;
}

function interceptorsOf(ask: Ask, code: string): Record<string, unknown>[] {
  const project = ask.project;
  const index = project.interceptors();
  if (!index.mappings.length) return [];
  const found = index.interceptorsOf(project.types, code, (className) => project.interceptorKinds(className));
  const entry = (kind: string, item: { mapping: { bean: SpringBean; interceptor?: { name?: string; className?: string }; order: number; orderExpression?: string }; declaredOn: string }) => ({
    kind,
    interceptor: item.mapping.interceptor?.name ?? `inner bean ${item.mapping.interceptor?.className ?? ''}`.trim(),
    ...(item.mapping.interceptor?.className ? { class: item.mapping.interceptor.className } : {}),
    ...(item.declaredOn.toLowerCase() !== code.toLowerCase() ? { declaredOn: item.declaredOn } : {}),
    ...(item.mapping.orderExpression ? { order: item.mapping.orderExpression } : item.mapping.order !== 2147483647 ? { order: item.mapping.order } : {}),
    mapping: at(ask, item.mapping.bean.location),
  });
  const list: Record<string, unknown>[] = [];
  for (const [kind, items] of found.byKind) for (const item of items) list.push(entry(kind, item));
  for (const item of found.unknownKind) list.push(entry('unknown (the class can\'t be read)', item));
  for (const r of found.replaced) list.push({ ...entry(r.kind, r.removed), notRun: true, replacedBy: r.by.mapping.interceptor?.name ?? 'an inner bean' });
  return list;
}

// --- dto ------------------------------------------------------------------------------------

function findDto(ask: Ask, name: string): { info: NonNullable<ReturnType<ProjectState['beans']['get']>> } | { error: string } {
  const beans = ask.project.beans;
  const exact = beans.get(name.trim());
  if (exact) return { info: exact };
  const simple = name.trim().slice(name.trim().lastIndexOf('.') + 1);
  const matches = beans.all().filter((b) => b.simpleName === simple);
  if (matches.length === 1) return { info: matches[0]! };
  if (matches.length > 1) return { error: `${matches.length} beans are named ${simple}: ${matches.map((m) => m.className).join(', ')}. Give the full class name.` };
  return { error: `No bean, enum or event ${name} in the beans.xml files of the loaded extensions.${didYouMean(simple, beans.all().map((b) => b.simpleName))}` };
}

function dto(ask: Ask, args: Args): Answer {
  const found = findDto(ask, str(args, 'name')!);
  if ('error' in found) return found;
  const { info } = found;
  const limit = num(args, 'limit', 60);
  const beans = ask.project.beans;
  const notes: string[] = [];
  const chain: string[] = [];
  for (let current = info.extends; current && !chain.includes(current) && chain.length < 20; current = beans.get(current)?.extends) chain.push(current);
  const properties = beans.propertiesOf(info.className);
  const generated = ask.project.java.find(info.className);
  truncated(notes, Math.min(limit, properties.length), properties.length, 'properties');
  const first = info.declarations[0]!;
  return {
    structured: {
      ...(notes.length ? { notes } : {}),
      className: info.className,
      kind: info.kind,
      declaredIn: info.declarations.map((d) => ({ extension: d.extension, at: at(ask, d.location), ...(d.abstract ? { abstract: true } : {}), ...(d.deprecated ? { deprecated: d.deprecated } : {}) })),
      ...(info.extends ? { extends: info.extends, superclasses: chain } : {}),
      ...(first.description ? { description: first.description } : {}),
      ...(generated ? { generatedClass: rel(ask, generated) } : {}),
      ...(info.kind === 'enum'
        ? { values: info.values.map((v) => v.name) }
        : {
            beansFiles: filesOf(ask, properties.slice(0, limit).map((p) => p.property)),
            properties: properties.slice(0, limit).map(({ property: p, declaredOn }) => ({ name: p.name, type: p.type, ...(declaredOn !== info.className ? { declaredOn } : {}), extension: p.extension, line: p.location.range.start.line + 1 })),
            propertyCount: properties.length,
          }),
    },
  };
}

// --- spring_contexts, spring_bean ---------------------------------------------------------------

function springContexts(ask: Ask): Answer {
  const spring = ask.project.spring;
  return {
    structured: {
      contexts: spring.contexts.map((c) => ({ id: c.id, kind: c.kind, label: c.label, ...(c.extension ? { extension: c.extension } : {}), ...(c.parent ? { parent: c.parent } : {}), files: c.files.length, ...(c.unresolvedRoots?.length ? { unresolvedRoots: c.unresolvedRoots } : {}) })),
    },
  };
}

/** The context an argument names: its id, a web extension's name, or a label's word. */
function contextNamed(ask: Ask, given: string): string | { error: string } {
  const spring = ask.project.spring;
  const wanted = given.trim();
  const found =
    spring.context(wanted) ??
    spring.contexts.find((c) => c.id.toLowerCase() === wanted.toLowerCase()) ??
    spring.contexts.find((c) => c.kind === 'web' && c.extension?.toLowerCase() === wanted.toLowerCase()) ??
    spring.contexts.find((c) => `web:${c.extension ?? ''}`.toLowerCase() === `web:${wanted}`.toLowerCase());
  if (found) return found.id;
  // A word of a web extension's name ("storefront"), when one web context has it.
  const partial = spring.contexts.filter((c) => c.kind === 'web' && c.extension?.toLowerCase().includes(wanted.toLowerCase()));
  if (partial.length === 1) return partial[0]!.id;
  const list = (partial.length ? partial : spring.contexts).map((c) => `${c.id} (${c.label})`).join(', ');
  return { error: partial.length ? `${partial.length} web contexts match ${given}: ${list}. Name one by its id.` : `No Spring context ${given}. The contexts are ${list}.` };
}

function registrationKind(r: Registration): string {
  if (r.bean?.beanMethod) return '@Bean method';
  if (r.bean?.scanned) return `${r.bean.element} class (component scan)`;
  return r.kind;
}

function registrationAt(ask: Ask, r: Registration): string {
  const compiled = r.bean?.compiled;
  return compiled ? `${rel(ask, compiled)} (compiled, no source)` : at(ask, registrationLocation(r));
}

function beanFacts(ask: Ask, bean: SpringBean, contextId: string): Record<string, unknown> {
  const className = ask.project.spring.classOf(bean, contextId);
  return {
    ...(bean.id ? { id: bean.id } : {}),
    ...(bean.names.length > 1 ? { names: bean.names } : {}),
    ...(className ? { class: className } : {}),
    ...(className && !bean.className ? { classFrom: 'parent' } : {}),
    ...(bean.parent ? { parent: bean.parent } : {}),
    ...(bean.abstract ? { abstract: true } : {}),
    ...(bean.factory ? { factory: true } : {}),
    element: bean.element,
    ...(bean.beanMethod ? { beanMethod: bean.beanMethod } : {}),
    extension: bean.extension,
    at: bean.compiled ? `${rel(ask, bean.compiled)} (compiled, no source)` : at(ask, bean.location),
  };
}

function springBean(ask: Ask, args: Args): Answer {
  const spring = ask.project.spring;
  const name = str(args, 'name')!.trim();
  const contextId = contextNamed(ask, str(args, 'context') ?? 'core');
  if (typeof contextId !== 'string') return contextId;
  const context = spring.context(contextId)!;
  const resolution = spring.resolve(contextId, name);
  if (!resolution) {
    const elsewhere = [...new Set(spring.registrationsOf(name).map((r) => r.context))];
    const there = elsewhere.length ? ` It is defined in ${elsewhere.join(', ')}.` : '';
    return { error: `No bean or alias named ${name} in the ${context.label}${context.parent ? ` or its parent (${context.parent})` : ''}.${there}${elsewhere.length ? '' : didYouMean(name, spring.namesIn(contextId))}` };
  }
  const winner = resolution.steps[0]!;
  const out: Record<string, unknown> = {
    name,
    context: { id: context.id, label: context.label, ...(context.parent ? { parent: context.parent } : {}) },
    found: true,
    steps: resolution.steps.map((r) => ({ name: r.name, kind: registrationKind(r), extension: r.extension, ...(r.context !== contextId ? { context: r.context } : {}), at: registrationAt(ask, r), ...(r.kind === 'alias' && r.alias ? { to: r.alias.name } : {}) })),
  };
  if (resolution.bean) out.bean = beanFacts(ask, resolution.bean, contextId);
  else out.bean = null;
  if (resolution.replaced.length) out.replaces = resolution.replaced.map((r) => ({ kind: registrationKind(r), extension: r.extension, at: registrationAt(ask, r) }));
  out.certain = resolution.uncertain.length === 0;
  if (resolution.uncertain.length) {
    const others = [...new Set(resolution.uncertain.map((r) => r.extension))];
    out.uncertainBecause = `${winner.extension} doesn't require ${others.join(', ')}, so which definition is used depends on the order the platform happens to load these extensions in; the one shown wins in the current order. A requires-extension entry in the extension whose definition should win, naming the others, decides it.`;
  }
  const populators = populatorsOf(ask, contextId, name);
  if (populators) Object.assign(out, populators);
  // Where the name means another bean: a web context's own definition, or the core's.
  const other = spring.contexts
    .filter((c) => c.id !== contextId)
    .flatMap((c) => {
      const there = spring.resolve(c.id, name);
      return there?.bean && there.bean !== resolution.bean ? [{ context: c.id, ...beanFacts(ask, there.bean, c.id) }] : [];
    });
  if (other.length) out.otherContexts = other;
  return { structured: out };
}

function populatorsOf(ask: Ask, contextId: string, name: string): Record<string, unknown> | undefined {
  const index = ask.project.populators();
  const assembled = index.forName(contextId, name);
  if (!assembled) return undefined;
  const ref = (r: { name?: string; className?: string; bean?: SpringBean }) => r.name ?? `inner bean ${r.className ?? r.bean?.className ?? ''}`.trim();
  const by = (m: { bean: SpringBean } | undefined) => (m ? { addedBy: `${m.bean.extension}, ${at(ask, m.bean.location)}` } : {});
  const out: Record<string, unknown> = {};
  if (assembled.kind === 'list') {
    out.populators = assembled.populators.map((e) => ({ populator: ref(e.populator), ...(e.populator.className ? { class: e.populator.className } : {}), ...by(e.addedBy), ...(e.again ? { runsTwice: true } : {}) }));
    if (assembled.removed.length) out.populatorsRemoved = assembled.removed.map((r) => ({ populator: ref(r.entry.populator), by: `${r.by.bean.extension}, ${at(ask, r.by.bean.location)}` }));
  } else {
    out.options = assembled.options.map((o) => ({ option: o.key, populator: ref(o.populator), ...(o.populator.className ? { class: o.populator.className } : {}), ...by(o.addedBy) }));
  }
  if (assembled.uncertain.length) {
    out.populatorOrderUncertain = assembled.uncertain.map((u) => `${u.first.bean.extension} and ${u.second.bean.extension} change it and neither requires the other`);
  }
  if (assembled.unread) out.populatorsNotAllKnown = assembled.unread;
  return out;
}

// --- references -------------------------------------------------------------------------------

interface Place {
  file: string;
  line: number;
  kind: string;
  what?: string;
}

const place = (location: CoreLocation, kind: string, what?: string): Place => ({ file: location.file, line: location.range.start.line, kind, ...(what ? { what } : {}) });

function references(ask: Ask, args: Args): Answer {
  const kind = str(args, 'kind')!;
  const name = str(args, 'name')!.trim();
  const limit = num(args, 'limit', 50);
  const project = ask.project;
  const types = project.types;
  let declarations: Place[] = [];
  let places: Place[] = [];
  let shownName = name;
  switch (kind) {
    case 'type': {
      const info = types.get(name);
      if (!info) return { error: `No type ${name} in the items.xml files of the loaded extensions.${didYouMean(name, types.all().map((t) => t.code))}` };
      shownName = info.code;
      declarations = info.declarations.filter((d) => !d.generatedBy).map((d) => place(d.location, 'items.xml', d.creates ? 'created' : 'extended'));
      places = [
        ...types.referencesTo(info.code).map((r) => place(r.location, 'items.xml', r.role)),
        ...project.impex.usages(types, 'type', info.code).map((l) => place(l, 'impex')),
        ...project.interceptors().mappingsOf(info.code).flatMap((m) => (m.typeCodeLocation ? [place(m.typeCodeLocation, 'interceptor mapping')] : [])),
        ...project.localizations.index().referencesTo(types, { kind: 'type', code: info.code }).map((e) => place({ file: e.file, range: e.keyRange }, 'localization')),
      ];
      break;
    }
    case 'attribute': {
      const dot = name.lastIndexOf('.');
      if (dot <= 0 || dot === name.length - 1) return { error: `Name an attribute as Type.qualifier, for example Product.code; got ${name}.` };
      const owner = name.slice(0, dot);
      const qualifier = name.slice(dot + 1);
      if (!types.get(owner)) return { error: `No type ${owner} in the items.xml files of the loaded extensions.${didYouMean(owner, types.all().map((t) => t.code))}` };
      const found = types.findAttribute(owner, qualifier);
      if (!found) return { error: `${owner} has no attribute ${qualifier}, own or inherited.${didYouMean(qualifier, types.attributesOf(owner).map((a) => a.attribute.qualifier))}` };
      shownName = `${found.declaredOn}.${found.attribute.qualifier}`;
      declarations = attributeDeclarations(types, owner, qualifier).map((a) => place(a.location, 'items.xml', a.owner));
      places = [
        ...project.impex.usages(types, 'attribute', attributeKey(found.declaredOn, found.attribute.qualifier)).map((l) => place(l, 'impex')),
        ...project.localizations.index().referencesTo(types, { kind: 'attribute', owner, qualifier }).map((e) => place({ file: e.file, range: e.keyRange }, 'localization')),
      ];
      break;
    }
    case 'bean': {
      const spring = project.spring;
      const registrations = spring.registrationsOf(name);
      if (!registrations.length && !spring.referencesTo(name).length) return { error: `No bean or alias named ${name} in any Spring context, and nothing refers to it.${didYouMean(name, new Set(spring.contexts.flatMap((c) => spring.namesIn(c.id))))}` };
      declarations = registrations.flatMap((r) => (r.bean?.compiled ? [] : [place(registrationLocation(r), 'spring', `${registrationKind(r)} in ${r.context}`)]));
      places = [
        ...spring.referencesTo(name).map((r) => place(r.location, 'spring', r.role)),
        ...project.processes.beanUsages(spring, name).map((u) => ({ file: u.file, line: u.range.start.line, kind: 'process' })),
      ];
      break;
    }
    case 'dto': {
      const found = findDto(ask, name);
      if ('error' in found) return found;
      shownName = found.info.className;
      declarations = found.info.declarations.map((d) => place(d.location, 'beans.xml', d.extension));
      places = project.beans.referencesTo(found.info.className).map((r) => place(r.location, 'beans.xml'));
      break;
    }
    case 'property': {
      const definitions = project.propertyIndex().definitions(name);
      const uses = project.propertyUses.usesOf(name);
      if (!definitions.length && !uses.length) return { error: `No properties file the platform reads sets ${name}, and nothing reads it.${didYouMean(name, project.propertyIndex().keys())}` };
      declarations = definitions.map((d) => place({ file: d.file, range: d.keyRange }, 'properties'));
      places = uses.map((u) => ({ file: u.file, line: u.range.start.line, kind: u.kind, ...(u.constant ? { what: `through ${u.constant}` } : u.hasDefault ? { what: 'with a default' } : {}) }));
      break;
    }
  }
  const unique = dedupe(places).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const byKind: Record<string, number> = {};
  for (const p of unique) byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
  const notes: string[] = [];
  truncated(notes, Math.min(limit, unique.length), unique.length, 'places');
  if (kind === 'type' || kind === 'dto') notes.push('Java code that uses the class is not counted here.');
  const shown = (p: Place) => ({ at: `${rel(ask, p.file)}:${p.line + 1}`, kind: p.kind, ...(p.what ? { what: p.what } : {}) });
  // The places by file, in the order of the list: a path once, then its lines.
  const byFile = new Map<string, { path: string; kind: string; places: Record<string, unknown>[] }>();
  for (const p of unique.slice(0, limit)) {
    const key = `${p.file}\0${p.kind}`;
    const entry = byFile.get(key) ?? { path: rel(ask, p.file), kind: p.kind, places: [] };
    entry.places.push({ line: p.line + 1, ...(p.what ? { what: p.what } : {}) });
    byFile.set(key, entry);
  }
  return {
    structured: {
      ...(notes.length ? { notes } : {}),
      kind,
      name: shownName,
      declarations: dedupe(declarations).map(shown),
      total: unique.length,
      byKind,
      files: [...byFile.values()],
      shown: Math.min(limit, unique.length),
    },
  };
}

function dedupe(places: Place[]): Place[] {
  const seen = new Set<string>();
  return places.filter((p) => {
    const key = `${p.file}:${p.line}:${p.kind}:${p.what ?? ''}`;
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

/** The declarations of an attribute's qualifier on the type, its supertypes and its subtypes. */
function attributeDeclarations(types: ProjectState['types'], owner: string, qualifier: string): AttributeDeclaration[] {
  const key = qualifier.toLowerCase();
  const info = types.get(owner);
  if (!info) return [];
  const related = [info, ...types.superTypes(owner), ...allSubtypes(info, types)];
  return related.flatMap((t) => t.attributes.filter((a) => a.qualifier.toLowerCase() === key));
}

// --- check_impex, check_query ---------------------------------------------------------------------

/** The problems of a text, with the titles of the editor's quick fixes for each (`Change to "name"`). */
function textProblems(diagnostics: Diagnostic[], args: Args, fixes: (diagnostic: Diagnostic) => string[]): Record<string, unknown> {
  const floor = (str(args, 'minSeverity') ?? 'info') as CheckSeverity;
  const limit = num(args, 'limit', 100);
  const counts = { error: 0, warning: 0, info: 0, hint: 0 };
  const kept = diagnostics
    .map((d) => ({ d, severity: SEVERITY[d.severity ?? DiagnosticSeverity.Error] ?? 'error' }))
    .filter(({ severity }) => SEVERITY_ORDER.indexOf(severity) <= SEVERITY_ORDER.indexOf(floor))
    .sort((a, b) => a.d.range.start.line - b.d.range.start.line || a.d.range.start.character - b.d.range.start.character);
  for (const { severity } of kept) counts[severity]++;
  const notes: string[] = [];
  truncated(notes, Math.min(limit, kept.length), kept.length, 'problems');
  return {
    ...(notes.length ? { notes } : {}),
    problems: kept.slice(0, limit).map(({ d, severity }) => {
      const titles = fixes(d);
      return {
      line: d.range.start.line + 1,
      column: d.range.start.character + 1,
      endLine: d.range.end.line + 1,
      endColumn: d.range.end.character + 1,
      severity,
      code: typeof d.code === 'string' || typeof d.code === 'number' ? String(d.code) : 'problem',
      message: typeof d.message === 'string' ? d.message : String(d.message),
      ...(titles.length ? { fixes: titles } : {}),
      };
    }),
    counts,
    shown: Math.min(limit, kept.length),
  };
}

/** The titles of the quick fixes the editor offers for a problem of the text. */
function fixTitles(ask: Ask, fixes: QuickFixes | undefined, text: string): (diagnostic: Diagnostic) => string[] {
  return (diagnostic) => quickFixes(fixes, { project: ask.project, uri: 'mcp:text', text }, diagnostic).map((a) => a.title);
}

function checkImpex(ask: Ask, args: Args): Answer {
  const text = str(args, 'text')!;
  const doc = parseImpex(text);
  return { structured: textProblems(ask.host.checks.apply('impex', impexDiagnostics(ask.project, doc)), args, fixTitles(ask, impexFile.quickFixes, text)) };
}

function checkQuery(ask: Ask, args: Args): Answer {
  const text = str(args, 'text')!;
  const language = (str(args, 'language') ?? 'flexibleSearch') as QueryLanguage;
  const doc = parseFlexibleSearch(text);
  return { structured: textProblems(ask.host.checks.apply('flexibleSearch', fxsDiagnostics(ask.project, doc, language)), args, fixTitles(ask, flexibleSearchFixes, text)) };
}

// --- project_problems ------------------------------------------------------------------------------

/** The project's problems, worked out once per state of the files. */
const problemCache = new WeakMap<ProjectState, { generation: number; java: boolean; problems: ReportedProblem[]; ms: number }>();

function projectProblems(ask: Ask, args: Args): Answer {
  const prefixArg = str(args, 'pathPrefix');
  let prefix = '';
  if (prefixArg !== undefined && prefixArg.trim() !== '' && prefixArg.trim() !== '.') {
    const given = prefixArg.trim().replaceAll('\\', '/');
    if (path.isAbsolute(given) || /^[A-Za-z]:/.test(given)) return { error: `"pathPrefix" must be relative to the project folder; got ${prefixArg}.` };
    const normal = path.posix.normalize(given).replace(/\/$/, '');
    if (normal === '..' || normal.startsWith('../')) return { error: `"pathPrefix" must stay inside the project folder; got ${prefixArg}.` };
    prefix = normal === '.' ? '' : normal;
  }
  const java = bool(args, 'java', true);
  let cached = problemCache.get(ask.project);
  if (!cached || cached.generation !== ask.host.generation || cached.java !== java) {
    const started = performance.now();
    const found = collectProblems(ask.project, ask.host.checks, { scope: 'customExtensions', java });
    cached = { generation: ask.host.generation, java, problems: toReported(found, ask.host.folder), ms: Math.round(performance.now() - started) };
    problemCache.set(ask.project, cached);
  }
  const floor = (str(args, 'minSeverity') ?? 'info') as CheckSeverity;
  const kind = str(args, 'kind');
  const code = str(args, 'code');
  const limit = num(args, 'limit', 30);
  const tally = (list: readonly ReportedProblem[]) => {
    const bySeverity = { error: 0, warning: 0, info: 0, hint: 0 };
    const byKind: Record<string, number> = {};
    for (const p of list) {
      bySeverity[p.severity]++;
      byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
    }
    return { ...bySeverity, files: new Set(list.map((p) => p.path)).size, byKind };
  };
  // Errors first, then by path and line: what a limit leaves out is the least severe.
  const matching = cached.problems
    .filter((p) => SEVERITY_ORDER.indexOf(p.severity) <= SEVERITY_ORDER.indexOf(floor) && (!kind || p.kind === kind) && (!code || p.code === code) && (!prefix || p.path === prefix || p.path.startsWith(`${prefix}/`)))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const notes: string[] = [];
  truncated(notes, Math.min(limit, matching.length), matching.length, 'problems');
  return {
    structured: {
      ...(notes.length ? { notes } : {}),
      totals: tally(cached.problems),
      matching: tally(matching),
      files: groupProblems(matching.slice(0, limit)),
      shown: Math.min(limit, matching.length),
      checkedInMs: cached.ms,
    },
  };
}

/** Problems by file, in the order of the list: a path once, then each problem's place and what it is. */
function groupProblems(problems: readonly ReportedProblem[]): { path: string; problems: Record<string, unknown>[] }[] {
  const byFile = new Map<string, { path: string; problems: Record<string, unknown>[] }>();
  for (const p of problems) {
    const entry = byFile.get(p.path) ?? { path: p.path, problems: [] };
    entry.problems.push({ line: p.range.start.line, column: p.range.start.column, severity: p.severity, kind: p.kind, code: p.code, message: p.message });
    byFile.set(p.path, entry);
  }
  return [...byFile.values()];
}

// --- property ---------------------------------------------------------------------------------------

function property(ask: Ask, args: Args): Answer {
  const key = str(args, 'key')!.trim();
  const index = ask.project.propertyIndex();
  const definitions = index.definitions(key);
  const hidden = SECRET_KEY.test(key);
  if (!definitions.length) {
    const why = setByPlatform(key) ? 'The platform sets it at startup.' : "It may come from an environment variable (y_…), HYBRIS_RUNTIME_PROPERTIES or the cloud's configuration, which can't be seen from the files.";
    const similar = closest(key, index.keys(), 5);
    return { structured: { key, defined: false, explanation: `No properties file the platform reads sets ${key}. ${why}`, ...(similar.length ? { similar } : {}) } };
  }
  const winner = definitions.at(-1)!;
  // A secret isn't given out through a key that refers to it either: its `${…}` stays as written.
  const expanded = index.expanded(key, (name) => SECRET_KEY.test(name));
  const keptSecret = !hidden && expanded !== index.expanded(key);
  const source = (d: (typeof definitions)[number]) => (d.extension ? `${d.kind} (${d.extension})` : d.kind);
  return {
    structured: {
      key,
      defined: true,
      ...(hidden ? { hidden: true } : { value: winner.value, ...(expanded !== undefined && expanded !== winner.value ? { expanded } : {}) }),
      definedIn: definitions.map((d, i) => ({ at: at(ask, { file: d.file, range: d.keyRange }), source: source(d), ...(hidden ? {} : { value: d.value }), ...(i === definitions.length - 1 ? { wins: true } : {}) })),
      ...(hidden ? { notes: ['The key looks like a secret: its values are left out. The files are listed in "definedIn".'] } : {}),
      ...(keptSecret ? { notes: ['A ${…} of a key that looks like a secret is left as written: its value is left out.'] } : {}),
    },
  };
}
