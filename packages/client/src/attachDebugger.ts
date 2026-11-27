// "SAP Commerce: Attach Debugger to Server": attaches Debugger for Java to a server started
// with `hybrisserver.sh debug`, on the port from tomcat.debugjavaoptions.
import * as vscode from 'vscode';
import { buildPropertyIndex, debugPort, discoverProject, type HybrisLayout } from '@vscode-hybris/core';

const JAVA_DEBUGGER = 'vscjava.vscode-java-debug';

export async function attachDebugger(layouts: readonly HybrisLayout[]): Promise<void> {
  const layout = layouts.length > 1 ? await pickLayout(layouts) : layouts[0];
  if (!layout) return;
  if (!vscode.extensions.getExtension(JAVA_DEBUGGER)) {
    const install = 'Show Debugger for Java';
    const answer = await vscode.window.showInformationMessage('Attaching needs the Debugger for Java extension.', install);
    if (answer === install) await vscode.commands.executeCommand('workbench.extensions.search', `@id:${JAVA_DEBUGGER}`);
    return;
  }
  const optionalConfig = vscode.workspace.getConfiguration('hybris.tests').get<Record<string, string>>('environment', {}).HYBRIS_OPT_CONFIG_DIR;
  const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
  const optionalConfigDir = optionalConfig?.replaceAll('${workspaceFolder}', folder?.uri.fsPath ?? '');
  // The same properties the server reads: the extensions' too, and the optional config folder.
  const port = debugPort(buildPropertyIndex({ layout, extensions: discoverProject(layout).extensions, optionalConfigDir }));
  await vscode.debug.startDebugging(folder, {
    type: 'java',
    request: 'attach',
    name: `SAP Commerce server (port ${port})`,
    hostName: 'localhost',
    port,
  });
}

async function pickLayout(layouts: readonly HybrisLayout[]): Promise<HybrisLayout | undefined> {
  const picked = await vscode.window.showQuickPick(
    layouts.map((layout) => ({ label: vscode.workspace.asRelativePath(layout.hybrisDir), layout })),
    { placeHolder: 'Which installation is running?' },
  );
  return picked?.layout;
}
