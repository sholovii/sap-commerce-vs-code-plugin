// Connects the platform's XSDs to Red Hat XML (redhat.vscode-xml), when it's installed, for
// schema validation and completion. The XSDs are read from the user's platform, never bundled.
import { existsSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';
import type { HybrisLayout } from '@vscode-hybris/core';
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

/**
 * Registers the associations once Red Hat XML is active. Doesn't activate it early: it
 * starts by itself when the first XML file opens.
 */
export function connectSchemas(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext): Promise<number> {
  const associations = schemaAssociations(layouts);
  const extension = vscode.extensions.getExtension<RedHatXmlApi>(RED_HAT_XML);
  if (!extension || associations.length === 0) return Promise.resolve(0);

  return new Promise((resolve) => {
    const register = async () => {
      const api = await extension.activate();
      if (typeof api?.addXMLFileAssociations !== 'function') return resolve(0);
      api.addXMLFileAssociations(associations);
      resolve(associations.length);
    };
    // Red Hat XML starts with an xml file, not with ours: start it for those too.
    if (extension.isActive || vscode.workspace.textDocuments.some(isXml)) {
      void register();
      return;
    }
    const listener = vscode.workspace.onDidOpenTextDocument((document) => {
      if (!isXml(document)) return;
      listener.dispose();
      void register();
    });
    context.subscriptions.push(listener);
  });
}
