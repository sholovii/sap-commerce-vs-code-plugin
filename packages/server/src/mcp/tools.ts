// The tools the MCP server offers: names, descriptions and schemas. What each answers is in
// answers.ts; this file is what a client lists, so it reads nothing of the project.
import { CHECK_KINDS } from '@vscode-hybris/core';
import type { ToolDefinition } from './protocol';
import type { JsonSchema } from './schema';

export const MAX_TEXT = 1_000_000;
const NAME = { type: 'string', minLength: 1, maxLength: 500 } as const;

const project: JsonSchema = {
  type: 'string',
  minLength: 1,
  maxLength: 1000,
  description: 'The installation, as its hybris folder relative to the project folder (for example "core-customize/hybris"). Only needed when the project folder holds more than one; the first is used otherwise.',
};
const limit = (byDefault: number, max: number, what: string): JsonSchema => ({ type: 'integer', minimum: 1, maximum: max, description: `How many ${what} to list at most (default ${byDefault}).` });
const severity: JsonSchema = { type: 'string', enum: ['error', 'warning', 'info', 'hint'] };

/** "path:line", relative to the project folder; a file in a jar is "<jar>!/<entry>:line". */
const at: JsonSchema = { type: 'string', description: 'path:line, relative to the project folder; inside a jar <jar>!/<entry>:line.' };
const string: JsonSchema = { type: 'string' };
const strings: JsonSchema = { type: 'array', items: string };
const object: JsonSchema = { type: 'object' };
const objects: JsonSchema = { type: 'array', items: object };
const integer: JsonSchema = { type: 'integer' };
const boolean: JsonSchema = { type: 'boolean' };

/** The fields every answer has. */
const answer = (properties: Record<string, JsonSchema>, required: string[]): JsonSchema & { type: 'object' } => ({
  type: 'object',
  properties: { project: { type: 'string', description: 'The hybris folder answered for, relative to the project folder.' }, notes: strings, ...properties },
  required: ['project', ...required],
});

const placeList: JsonSchema = {
  type: 'array',
  items: { type: 'object', properties: { at, kind: string, what: string }, required: ['at'] },
};

const fileList: JsonSchema = {
  type: 'array',
  items: { type: 'object', properties: { path: string, kind: string, places: objects }, required: ['path', 'kind', 'places'] },
};

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: 'extensions',
    title: 'Loaded extensions',
    description:
      'The extensions the platform loads, in load order, from localextensions.xml and the requires-extension entries of extensioninfo.xml. ' +
      'Without "name": the list (by default the project\'s own extensions; "area" for others), with why each is loaded. ' +
      'With "name": that extension: whether and why it is loaded (the chain from localextensions.xml), its folder, what it requires and what requires it, its web module. ' +
      'Use it to learn which extensions exist and where their files are before searching.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { ...NAME, description: 'One extension, by name.' },
        area: { type: 'string', enum: ['own', 'custom', 'other', 'modules', 'platform', 'all'], description: 'Which loaded extensions to list: own (custom and other, the default), custom (bin/custom), other, modules (SAP\'s bin/modules), platform, or all.' },
        limit: limit(200, 2000, 'extensions'),
        project,
      },
      additionalProperties: false,
    },
    outputSchema: answer(
      {
        extensions: { type: 'array', items: { type: 'object', properties: { name: string, area: string, reason: string, requiredBy: string, path: string }, required: ['name', 'area', 'reason', 'path'] } },
        counts: object,
        extension: object,
        shown: integer,
      },
      [],
    ),
  },
  {
    name: 'item_type',
    title: 'Item type',
    description:
      'A type of the type system as the loaded extensions merge their items.xml files: where it is declared and where extended, the supertype chain, the deployment (table and typecode), ' +
      'its attributes (own and inherited, with type, modifiers and the extension that declares each), the relations it is an end of, its indexes, the interceptors that run for it, the Model class; ' +
      'for an enum its values, for a relation its ends, for a collection or map its types. Type codes are case-insensitive. ' +
      'An attribute\'s line is in its extension\'s items.xml, named in "itemsFiles". With "attribute": that attribute in full (description, persistence, default, handler). With "subtypes": every subtype. Use it instead of reading items.xml files.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { ...NAME, description: 'The type code, for example "Product" or "ArticleApprovalStatus".' },
        attribute: { ...NAME, description: 'One attribute (qualifier) of the type, own or inherited, to show in full.' },
        inherited: { type: 'boolean', description: 'List inherited attributes too (default true).' },
        subtypes: { type: 'boolean', description: 'List every subtype, not only the direct ones (default false).' },
        detail: { type: 'boolean', description: 'Also the ends of the relations, the keys of the indexes and each interceptor with its mapping and order (default false: their names and counts).' },
        limit: limit(50, 2000, 'attributes and subtypes'),
        project,
      },
      required: ['code'],
      additionalProperties: false,
    },
    outputSchema: answer(
      {
        code: string,
        kind: string,
        created: object,
        extendedIn: objects,
        supertypes: strings,
        deployment: object,
        modelClass: string,
        itemsFiles: object,
        attributes: objects,
        attributeCounts: object,
        attribute: object,
        relations: { type: 'array' },
        indexes: { type: 'array' },
        interceptors: objects,
        interceptorCounts: object,
        values: objects,
        subtypes: strings,
        subtypeCount: integer,
      },
      ['code', 'kind'],
    ),
  },
  {
    name: 'dto',
    title: 'DTO bean',
    description:
      'A bean, enum or event of the beans.xml files (DTOs such as ProductData) as the loaded extensions merge them: where it is declared and extended, its superclass, its properties ' +
      '(type, the extension that declares each and the line in its beans.xml, named in "beansFiles"; inherited ones too), an enum\'s values. Takes the full class name or the simple name.',
    inputSchema: {
      type: 'object',
      properties: { name: { ...NAME, description: 'The class, for example "de.hybris.platform.commercefacades.product.data.ProductData" or "ProductData".' }, limit: limit(60, 2000, 'properties'), project },
      required: ['name'],
      additionalProperties: false,
    },
    outputSchema: answer({ className: string, kind: string, declaredIn: objects, extends: string, beansFiles: object, properties: objects, propertyCount: integer, values: strings }, ['className', 'kind']),
  },
  {
    name: 'spring_contexts',
    title: 'Spring contexts',
    description:
      'The Spring application contexts the project has: the core context, and a web context for each web module (a storefront, OCC, Backoffice), with the id spring_bean takes, ' +
      'the extension, the parent context and how many files and names each has. Use it to name a web context for spring_bean.',
    inputSchema: { type: 'object', properties: { project }, additionalProperties: false },
    outputSchema: answer({ contexts: { type: 'array', items: { type: 'object', properties: { id: string, kind: string, label: string, extension: string, parent: string, files: integer }, required: ['id', 'kind', 'label'] } } }, ['contexts']),
  },
  {
    name: 'spring_bean',
    title: 'Spring bean',
    description:
      'The Spring bean a name means in a context, as the platform loads the Spring files: the registration that wins (bean or alias) with each step of the alias chain, ' +
      'the bean definition it ends at (class, parent, file and line), the earlier definitions of the name it replaces, and whether the winner is certain or only decided by the order ' +
      'the platform happens to load extensions that don\'t require each other. For a converter or populator list also its populators in the order they run. ' +
      'Names are looked up in the context and then its parent (a web context\'s parent is the core context).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { ...NAME, description: 'A bean name or alias.' },
        context: { ...NAME, description: 'The context: "core" (the default), a web context\'s id from spring_contexts ("web:<extension>"), or the web extension\'s name.' },
        project,
      },
      required: ['name'],
      additionalProperties: false,
    },
    outputSchema: answer(
      { name: string, context: object, found: boolean, steps: objects, bean: object, replaces: objects, certain: boolean, uncertainBecause: string, populators: objects, otherContexts: objects },
      ['name', 'context', 'found'],
    ),
  },
  {
    name: 'references',
    title: 'References',
    description:
      'Where the project uses an item type, an attribute, a Spring bean name, a DTO class or a configuration property, as Find References in the editor finds them: ' +
      'items.xml, ImpEx headers of the own extensions, Spring XML, business processes, interceptor mappings, type localization files, beans.xml, properties files and reads in Java, Spring XML and ImpEx. ' +
      'Counted by kind of file, with the places up to "limit". Not Java code that uses a Model class or a bean by type: ask the Java tools for that.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['type', 'attribute', 'bean', 'dto', 'property'] },
        name: { ...NAME, description: 'A type code; "Type.qualifier" for an attribute; a bean name; a DTO class (full or simple name); a property key.' },
        limit: limit(50, 1000, 'places'),
        project,
      },
      required: ['kind', 'name'],
      additionalProperties: false,
    },
    outputSchema: answer({ kind: string, name: string, declarations: placeList, total: integer, byKind: object, files: fileList, shown: integer }, ['kind', 'name', 'total', 'byKind', 'files']),
  },
  {
    name: 'check_impex',
    title: 'Check ImpEx text',
    description:
      'Checks ImpEx text given as a string against the project\'s type system, as the editor checks an .impex file: unknown types, attributes, enum values, macros, classes and beans, ' +
      'values that don\'t fit their column, syntax. Lines and columns count from 1 within the text. The text is kept in memory only. Use it before writing or running ImpEx.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', minLength: 1, maxLength: MAX_TEXT, description: 'The ImpEx text.' }, minSeverity: { ...severity, description: 'Leave out problems below this (default info).' }, limit: limit(100, 1000, 'problems'), project },
      required: ['text'],
      additionalProperties: false,
    },
    outputSchema: answer({ problems: objects, counts: object, shown: integer }, ['problems', 'counts']),
  },
  {
    name: 'check_query',
    title: 'Check a query',
    description:
      'Checks a FlexibleSearch or Polyglot query given as a string against the project\'s type system, as the editor checks a query: syntax, unknown types and attributes, ' +
      'languages of localized attributes, where a ?parameter belongs. Lines and columns count from 1 within the text. The text is kept in memory only.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: MAX_TEXT, description: 'The query, without the quotes of a Java string.' },
        language: { type: 'string', enum: ['flexibleSearch', 'polyglot'], description: 'flexibleSearch (the default) or polyglot.' },
        minSeverity: { ...severity, description: 'Leave out problems below this (default info).' },
        limit: limit(100, 1000, 'problems'),
        project,
      },
      required: ['text'],
      additionalProperties: false,
    },
    outputSchema: answer({ problems: objects, counts: object, shown: integer }, ['problems', 'counts']),
  },
  {
    name: 'project_problems',
    title: 'Project problems',
    description:
      'The problems the editor\'s checks find in the project\'s own files (what the command line hybris-check reports): items.xml, beans.xml, Spring XML, properties, localization, Backoffice, ' +
      'extension configuration, the ImpEx, query, process and Groovy files of the own extensions, and the queries in the strings of own Java files. ' +
      'Filtered by path prefix, kind of check, code and severity, errors first, grouped by file; totals of everything. The first call reads every file, which takes a few seconds on a large project; later calls reuse it until a file changes.',
    inputSchema: {
      type: 'object',
      properties: {
        pathPrefix: { type: 'string', maxLength: 1000, description: 'Only files below this path, relative to the project folder (for example "hybris/bin/custom/shopcore").' },
        kind: { type: 'string', enum: Object.keys(CHECK_KINDS), description: 'Only problems of this kind of check.' },
        code: { ...NAME, description: 'Only problems with this code, for example "unknown-attribute".' },
        minSeverity: { ...severity, description: 'Leave out problems below this (default info).' },
        java: { type: 'boolean', description: 'Include the queries in own Java files (default true).' },
        limit: limit(30, 1000, 'problems'),
        project,
      },
      additionalProperties: false,
    },
    outputSchema: answer({ totals: object, matching: object, files: { type: 'array', items: { type: 'object', properties: { path: string, problems: objects }, required: ['path', 'problems'] } }, shown: integer }, ['totals', 'matching', 'files']),
  },
  {
    name: 'property',
    title: 'Configuration property',
    description:
      'A configuration property as the platform reads the properties files (platform, each loaded extension in load order, local.properties, the optional config folder): ' +
      'the value that wins, the value with ${…} expanded, and every file that sets it, in order. Values of keys whose names look like secrets (password, pwd, secret, token, credential, an API, access or private key) are left out, also where the value of another key refers to one.',
    inputSchema: { type: 'object', properties: { key: { ...NAME, description: 'The property key, for example "website.electronics.http".' }, project }, required: ['key'], additionalProperties: false },
    outputSchema: answer({ key: string, defined: boolean, value: string, expanded: string, hidden: boolean, definedIn: objects, similar: strings }, ['key', 'defined']),
  },
  {
    name: 'reload',
    title: 'Read the project again',
    description:
      'Reads the settings and the whole project again. Changes to the project\'s files are taken in by themselves before each call where the file watcher runs (every answer says so in "notes" when it doesn\'t); ' +
      'use this after changes it can\'t see, such as the project folder\'s .vscode/settings.json or SAP\'s jars.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: { type: 'object', properties: { projects: strings, notes: strings, ms: integer }, required: ['projects'] },
  },
];

/** The tool's definition; throws for a name that isn't one (a mistake of ours). */
export function toolNamed(name: string): ToolDefinition {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`No tool named ${name}`);
  return tool;
}
