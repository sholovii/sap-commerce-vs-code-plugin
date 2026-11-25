// SAP's code is read-only through VS Code's own files.readonlyInclude, whose default this
// extension sets in package.json. If the user or the project set that setting themselves, VS Code
// uses their value instead of ours; offer once per workspace to add our patterns to it.
import * as vscode from 'vscode';
import { missingReadOnlyPatterns, withReadOnlyPatterns } from './readOnlyPatterns';

const ASKED_KEY = 'hybris.readOnly.asked';

export async function checkReadOnlySetting(context: vscode.ExtensionContext): Promise<void> {
  const files = vscode.workspace.getConfiguration('files');
  const missing = missingReadOnlyPatterns(files.get<Record<string, boolean>>('readonlyInclude'));
  if (missing.length === 0 || context.workspaceState.get<boolean>(ASKED_KEY)) return;
  await context.workspaceState.update(ASKED_KEY, true);

  const add = 'Add SAP Commerce folders';
  const answer = await vscode.window.showInformationMessage(
    "Your files.readonlyInclude setting replaces the one that makes SAP Commerce's platform and module code read-only.",
    add,
    'Not now',
  );
  if (answer !== add) return;
  const current = files.inspect<Record<string, boolean>>('readonlyInclude')?.workspaceValue;
  await files.update('readonlyInclude', withReadOnlyPatterns(current), vscode.ConfigurationTarget.Workspace);
}
