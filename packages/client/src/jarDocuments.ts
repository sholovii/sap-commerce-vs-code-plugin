// Files inside jars, opened read-only: a Spring bean the Backoffice's cockpit jars declare goes to
// its XML there. The server names them `hybris-jar:/<jar>!/<entry>`; the text comes from the jar.
import { readJarEntryText } from '@vscode-hybris/core';
import { JAR_SCHEME } from '@vscode-hybris/server/protocol';
import * as vscode from 'vscode';

/** The `<jar>!/<entry>` path of such a URI (a Windows path comes as /C:/…). */
export function jarPathOf(uri: vscode.Uri): string {
  return /^\/[A-Za-z]:\//.test(uri.path) ? uri.path.slice(1) : uri.path;
}

export function registerJarDocuments(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(JAR_SCHEME, {
      provideTextDocumentContent: (uri) => readJarEntryText(jarPathOf(uri)) ?? `<!-- ${jarPathOf(uri)} isn't in its jar any more. -->`,
    }),
  );
}
