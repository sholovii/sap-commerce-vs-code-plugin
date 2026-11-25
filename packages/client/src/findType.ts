// "SAP Commerce: Find Type": a picker over every item, enum, relation, collection and map type.
import * as vscode from 'vscode';
import type { TypeListEntry } from '@vscode-hybris/server/protocol';

export async function findType(load: () => Promise<TypeListEntry[]>): Promise<void> {
  const picker = vscode.window.createQuickPick<vscode.QuickPickItem & { entry: TypeListEntry }>();
  picker.placeholder = 'Type code or DTO bean, for example Product or ProductData';
  picker.matchOnDescription = true;
  picker.busy = true;
  picker.show();
  const entries = await load();
  picker.items = entries.map((entry) => ({
    entry,
    label: entry.code,
    description: `${entry.kind}${entry.extends ? ` → ${entry.extends}` : ''}`,
    detail: entry.extension,
  }));
  picker.busy = false;
  picker.onDidAccept(async () => {
    const chosen = picker.selectedItems[0]?.entry;
    picker.hide();
    if (!chosen) return;
    const { start, end } = chosen.location.range;
    await vscode.window.showTextDocument(vscode.Uri.parse(chosen.location.uri), {
      selection: new vscode.Range(start.line, start.character, end.line, end.character),
    });
  });
  picker.onDidHide(() => picker.dispose());
}
