// Read-only views of a Java file (Git's index or HEAD, the left side of a diff) are no part of the
// Java project: Red Hat Java doesn't navigate in them. Go to Definition and hover there are
// answered from the working copy of the same file instead: the same line where it's unchanged,
// else the nearest line with the same text. Where no line matches, nothing is forwarded.
import { existsSync } from 'node:fs';
import * as vscode from 'vscode';

/** The place in `fileText` that has the text of `line` in `viewText`: the same line, or the nearest identical one (indentation aside). */
export function matchingPosition(viewText: string, fileText: string, line: number, character: number): { line: number; character: number } | undefined {
  const viewLine = viewText.split(/\r?\n/)[line];
  if (viewLine === undefined || !viewLine.trim()) return undefined;
  const fileLines = fileText.split(/\r?\n/);
  const indent = (text: string) => text.length - text.trimStart().length;
  for (let distance = 0; distance < fileLines.length; distance++) {
    for (const candidate of distance === 0 ? [line] : [line - distance, line + distance]) {
      const fileLine = fileLines[candidate];
      if (fileLine === undefined || fileLine.trim() !== viewLine.trim()) continue;
      return { line: candidate, character: Math.max(0, character - indent(viewLine) + indent(fileLine)) };
    }
  }
  return undefined;
}

/** The working copy of a Java file shown read-only (any scheme but `file:` whose path is a file of the workspace). */
export function workingFileOf(document: vscode.TextDocument): vscode.Uri | undefined {
  if (document.languageId !== 'java' || document.uri.scheme === 'file' || document.uri.scheme === 'untitled') return undefined;
  const file = vscode.Uri.file(document.uri.fsPath);
  return vscode.workspace.getWorkspaceFolder(file) && existsSync(file.fsPath) ? file : undefined;
}

/** The working copy and the place in it for a position in a read-only view. */
async function inWorkingCopy(document: vscode.TextDocument, position: vscode.Position): Promise<{ uri: vscode.Uri; position: vscode.Position } | undefined> {
  const uri = workingFileOf(document);
  if (!uri) return undefined;
  const working = await vscode.workspace.openTextDocument(uri);
  const at = matchingPosition(document.getText(), working.getText(), position.line, position.character);
  return at ? { uri, position: new vscode.Position(at.line, at.character) } : undefined;
}

/** Go to Definition in a read-only view, answered by the working copy's providers (Red Hat Java's among them). */
export async function definitionFromWorkingCopy(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location[] | vscode.LocationLink[] | undefined> {
  const at = await inWorkingCopy(document, position);
  if (!at) return undefined;
  const found = await vscode.commands.executeCommand<vscode.Location[] | vscode.LocationLink[]>('vscode.executeDefinitionProvider', at.uri, at.position);
  return found?.length ? found : undefined;
}

/** The hover of the working copy, for a read-only view. */
export async function hoverFromWorkingCopy(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Hover | undefined> {
  const at = await inWorkingCopy(document, position);
  if (!at) return undefined;
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', at.uri, at.position);
  return hovers?.length ? new vscode.Hover(hovers.flatMap((h) => h.contents)) : undefined;
}
