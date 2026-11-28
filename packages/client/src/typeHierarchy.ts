// Show Item Type Hierarchy: the Type Hierarchy view of the item type named at the cursor in Java
// (a Model class, or a type in a query string). VS Code asks only the first Type Hierarchy
// provider of a document, and Red Hat Java has its own for Java, so ours isn't registered there;
// the view is opened on the type's declaration in items.xml, where ours is the only one.
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { ITEM_TYPE_AT_REQUEST, type ItemTypeAtAnswer } from '@vscode-hybris/server/protocol';

export async function showItemTypeHierarchy(languageClient: LanguageClient): Promise<ItemTypeAtAnswer | undefined> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return undefined;
  const answer = await languageClient.sendRequest(ITEM_TYPE_AT_REQUEST, {
    textDocument: { uri: editor.document.uri.toString() },
    position: editor.selection.active,
  });
  if (!answer) {
    void vscode.window.showInformationMessage('The name under the cursor is no item type the type system knows: no Model class, and no type in a query.');
    return undefined;
  }
  const { start, end } = answer.location.range;
  const location = new vscode.Location(vscode.Uri.parse(answer.location.uri), new vscode.Range(start.line, start.character, end.line, end.character));
  // The built-in References view takes a location and asks the provider there; the Java editor
  // stays. Its commands are only listed once it's active, so it's looked for as an extension.
  if (vscode.extensions.getExtension('vscode.references-view')) {
    await vscode.commands.executeCommand('references-view.showSubtypes', location);
  } else {
    // That extension turned off: the peek, in items.xml at the declaration.
    await vscode.window.showTextDocument(location.uri, { selection: location.range });
    await vscode.commands.executeCommand('editor.showTypeHierarchy');
  }
  return answer;
}
