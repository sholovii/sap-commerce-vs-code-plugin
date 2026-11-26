// Optional integration with the Red Hat Java extension (redhat.java), when it's installed:
// - classes without source in the project (in jars) are looked up through its workspace symbols;
// - our links are added to its Java hovers.
import * as vscode from 'vscode';

const RED_HAT_JAVA = 'redhat.java';

interface RedHatJavaApi {
  registerHoverCommand?(provide: (params: { textDocument: { uri: string }; position: vscode.Position }, token: vscode.CancellationToken) => Promise<vscode.Command[]>): void;
}

/**
 * Whether Red Hat Java answers for the name at the position, so this extension shouldn't too
 * (or every class would show up twice): it runs, the workspace is set up for it, and the
 * position is a name in one of the project's own Java files, not in a string (a bean or
 * process name) nor in a generated class (whose names go to items.xml and beans.xml).
 */
export function redHatJavaAnswers(document: vscode.TextDocument, position: vscode.Position): boolean {
  if (document.languageId !== 'java' || document.uri.scheme !== 'file' || /[\\/]bootstrap[\\/]gensrc[\\/]/.test(document.uri.fsPath)) return false;
  if (!vscode.extensions.getExtension(RED_HAT_JAVA)?.isActive) return false;
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!vscode.workspace.getConfiguration('java', folder?.uri).get<string[]>('project.sourcePaths')?.length) return false;
  const before = document.lineAt(position.line).text.slice(0, position.character);
  return (before.match(/(?<!\\)"/g) ?? []).length % 2 === 0;
}

/** The fully qualified class name under the cursor in an XML attribute, if any. */
export function classNameAt(document: vscode.TextDocument, position: vscode.Position): string | undefined {
  const range = document.getWordRangeAtPosition(position, /[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+/);
  const name = range && document.getText(range);
  return name && /\.[A-Z][\w$]*$/.test(name) ? name : undefined;
}

/** Asks the Java extension where a class is, when it's running. */
export async function findClassWithJava(className: string): Promise<vscode.Location | undefined> {
  if (!vscode.extensions.getExtension(RED_HAT_JAVA)?.isActive) return undefined;
  const outer = className.replace(/\$.*$/, '');
  const simple = outer.slice(outer.lastIndexOf('.') + 1);
  const packageName = outer.slice(0, outer.lastIndexOf('.'));
  const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', simple);
  const match = symbols?.find(
    (s) => s.name === simple && (s.containerName === packageName || s.location.uri.path.endsWith(`/${outer.replaceAll('.', '/')}.java`)),
  );
  return match?.location;
}

/** Adds links to the Java extension's hovers, once it's active (it starts with the first Java file). */
export function registerJavaHoverLinks(
  context: vscode.ExtensionContext,
  links: (params: { textDocument: { uri: string }; position: vscode.Position }, token: vscode.CancellationToken) => Promise<vscode.Command[]>,
): void {
  const extension = vscode.extensions.getExtension<RedHatJavaApi>(RED_HAT_JAVA);
  if (!extension) return;
  let registered = false;
  const register = async () => {
    if (registered) return;
    registered = true;
    const api = await extension.activate();
    api?.registerHoverCommand?.(links);
  };
  if (extension.isActive) {
    void register();
    return;
  }
  const listener = vscode.workspace.onDidOpenTextDocument((document) => {
    if (document.languageId !== 'java') return;
    listener.dispose();
    void register();
  });
  context.subscriptions.push(listener);
}
