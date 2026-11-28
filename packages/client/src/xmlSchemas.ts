// Connects the platform's XSDs to Red Hat XML (redhat.vscode-xml), when it's installed, for
// schema validation and completion. The XSDs are read from the user's platform, never bundled:
// the four of bin/platform/resources/schemas, and the widgets schema from inside the Backoffice's
// cockpit jar (a `jar:` URI, which Red Hat XML reads), once the server has found the `backoffice`
// extension. Widgets files name their schema by URL (`xsi:noNamespaceSchemaLocation=
// "http://www.hybris.com/schema/cockpitng/widgets.xsd"`), and Red Hat XML takes a file
// association only for a file that names none: for those it reads an XML catalog, before it would
// download the URL. The catalog is a small file of ours in the extension's storage folder that maps
// the URL to the schema in the jar; nothing of SAP's is copied.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import { readJarEntries, type HybrisLayout } from '@vscode-hybris/core';
import { XML_LANGUAGES } from '@vscode-hybris/server/protocol';

const isXml = (document: vscode.TextDocument) => (XML_LANGUAGES as readonly string[]).includes(document.languageId);

const RED_HAT_XML = 'redhat.vscode-xml';

/** File pattern → schema file in bin/platform/resources/schemas. */
const SCHEMAS: [pattern: string, schema: string][] = [
  ['**/*-items.xml', 'items.xsd'],
  ['**/*-beans.xml', 'beans.xsd'],
  ['**/extensioninfo.xml', 'extensioninfo.xsd'],
  ['**/localextensions.xml', 'extensions.xsd'],
];

interface XmlFileAssociation {
  pattern: string;
  systemId: string;
}

interface RedHatXmlApi {
  addXMLFileAssociations(associations: XmlFileAssociation[]): void;
  addXMLCatalogs?(catalogs: string[]): void;
}

/** What was given to Red Hat XML for widgets files. */
export interface WidgetsSchema {
  associations: number;
  /** The catalog file, when one was registered. */
  catalog?: string;
}

export function schemaAssociations(layouts: readonly HybrisLayout[]): XmlFileAssociation[] {
  return layouts.flatMap((layout) => {
    if (!layout.platformDir) return [];
    const dir = path.join(layout.platformDir, 'resources', 'schemas');
    return SCHEMAS.flatMap(([pattern, schema]) => {
      const file = path.join(dir, schema);
      return existsSync(file) ? [{ pattern, systemId: vscode.Uri.file(file).toString() }] : [];
    });
  });
}

/** Widgets files: a module's, the Backoffice's own, and the files in the folders they import from. */
export const WIDGETS_PATTERNS = ['**/*-backoffice-widgets.xml', '**/*-backoffice-widgets/**/*.xml', '**/backoffice-widgets.xml', '**/backoffice-widgets/**/*.xml'];
/** Where cockpit NG keeps the widgets schema. */
const WIDGETS_XSD = 'schemas/widgets.xsd';

/** The URLs widgets files name their schema by. */
export const WIDGETS_SCHEMA_URLS = ['http://www.hybris.com/schema/cockpitng/widgets.xsd', 'https://www.hybris.com/schema/cockpitng/widgets.xsd'];

/** The widgets schema in the cockpit jar of the first `backoffice` extension folder that has one (its WEB-INF/lib), as a `jar:` URI. */
export function widgetsSchemaUri(backofficeDirs: readonly string[]): string | undefined {
  for (const dir of backofficeDirs) {
    const lib = path.join(dir, 'web', 'webroot', 'WEB-INF', 'lib');
    let names: string[];
    try {
      names = readdirSync(lib).filter((n) => n.startsWith('cockpitcore') && n.endsWith('.jar')).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const jar = path.join(lib, name);
      if (readJarEntries(jar).some((e) => e.name === WIDGETS_XSD)) return `jar:${vscode.Uri.file(jar).toString()}!/${WIDGETS_XSD}`;
    }
  }
  return undefined;
}

/** The widgets files without a schema of their own get the schema by their name. */
export function widgetsSchemaAssociations(schemaUri: string): XmlFileAssociation[] {
  return WIDGETS_PATTERNS.map((pattern) => ({ pattern, systemId: schemaUri }));
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** An OASIS XML catalog that maps the URLs widgets files name to the schema in the jar. */
export function widgetsCatalog(schemaUri: string): string {
  const entries = WIDGETS_SCHEMA_URLS.flatMap((url) => [
    `  <system systemId="${escapeAttribute(url)}" uri="${escapeAttribute(schemaUri)}"/>`,
    `  <uri name="${escapeAttribute(url)}" uri="${escapeAttribute(schemaUri)}"/>`,
  ]);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- Written by the SAP Commerce extension: the widgets schema of your platform\'s Backoffice, read from its jar. -->',
    '<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">',
    ...entries,
    '</catalog>',
    '',
  ].join('\n');
}

/** Writes the catalog into `dir` (only when it changed) and returns its path. */
export function writeWidgetsCatalog(dir: string, schemaUri: string): string {
  const file = path.join(dir, 'widgets-catalog.xml');
  const text = widgetsCatalog(schemaUri);
  let current: string | undefined;
  try {
    current = readFileSync(file, 'utf8');
  } catch {
    current = undefined;
  }
  if (current !== text) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
  }
  return file;
}

/**
 * Registers the associations once Red Hat XML is active. Doesn't activate it early: it
 * starts by itself when the first XML file opens.
 */
export async function connectSchemas(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext): Promise<number> {
  const associations = schemaAssociations(layouts);
  const api = associations.length ? await redHatXml(context) : undefined;
  if (!api) return 0;
  api.addXMLFileAssociations(associations);
  return associations.length;
}

/** The widgets schema, once the `backoffice` extension's folders are known: a catalog for the files that name it, associations for the others. */
export async function connectWidgetsSchema(backofficeDirs: readonly string[], context: vscode.ExtensionContext): Promise<WidgetsSchema> {
  const schemaUri = widgetsSchemaUri(backofficeDirs);
  const api = schemaUri ? await redHatXml(context) : undefined;
  if (!api || !schemaUri) return { associations: 0 };
  const associations = widgetsSchemaAssociations(schemaUri);
  api.addXMLFileAssociations(associations);
  if (typeof api.addXMLCatalogs !== 'function') return { associations: associations.length };
  const catalog = writeWidgetsCatalog(path.join(context.globalStorageUri.fsPath, 'xml-catalogs'), schemaUri);
  api.addXMLCatalogs([catalog]);
  return { associations: associations.length, catalog };
}

/** Red Hat XML's API once it's active; undefined without it. */
function redHatXml(context: vscode.ExtensionContext): Promise<RedHatXmlApi | undefined> {
  const extension = vscode.extensions.getExtension<RedHatXmlApi>(RED_HAT_XML);
  if (!extension) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const activate = async () => {
      try {
        const api = await extension.activate();
        resolve(typeof api?.addXMLFileAssociations === 'function' ? api : undefined);
      } catch {
        resolve(undefined);
      }
    };
    // Red Hat XML starts with an xml file, not with ours: start it for those too.
    if (extension.isActive || vscode.workspace.textDocuments.some(isXml)) {
      void activate();
      return;
    }
    const listener = vscode.workspace.onDidOpenTextDocument((document) => {
      if (!isXml(document)) return;
      listener.dispose();
      void activate();
    });
    context.subscriptions.push(listener);
  });
}
