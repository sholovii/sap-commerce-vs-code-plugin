// Tree of loaded extensions in the Explorer: custom, modules, platform; each with its key files
// and dependencies.
import * as vscode from 'vscode';
import type { ExtensionArea } from '@vscode-hybris/core';
import type { ExtensionListEntry } from '@vscode-hybris/server/protocol';

type Node =
  | { kind: 'installation'; hybrisDir: string }
  | { kind: 'area'; hybrisDir: string; area: ExtensionArea; count: number }
  | { kind: 'extension'; entry: ExtensionListEntry }
  | { kind: 'file'; label: string; file: string }
  | { kind: 'dependencies'; entry: ExtensionListEntry; direction: 'requires' | 'requiredBy'; names: string[] }
  | { kind: 'dependency'; entry: ExtensionListEntry };

const AREA_LABELS: Record<ExtensionArea, string> = { custom: 'Custom', modules: 'Modules', platform: 'Platform', other: 'Other' };
const AREA_ORDER: ExtensionArea[] = ['custom', 'modules', 'platform', 'other'];

export class ExtensionsTree implements vscode.TreeDataProvider<Node> {
  private entries: ExtensionListEntry[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly load: () => Promise<ExtensionListEntry[]>) {}

  async refresh(): Promise<void> {
    this.entries = await this.load();
    this.changed.fire();
  }

  /** Top-level labels, for tests. */
  rootLabels(): string[] {
    return this.getChildren().map((n) => this.getTreeItem(n).label as string);
  }

  getChildren(node?: Node): Node[] {
    const installations = [...new Set(this.entries.map((e) => e.hybrisDir))];
    if (!node) {
      return installations.length > 1
        ? installations.map((hybrisDir) => ({ kind: 'installation', hybrisDir }))
        : this.areas(installations[0]);
    }
    switch (node.kind) {
      case 'installation':
        return this.areas(node.hybrisDir);
      case 'area':
        return this.inInstallation(node.hybrisDir)
          .filter((e) => e.area === node.area)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((entry) => ({ kind: 'extension', entry }));
      case 'extension': {
        const requiredBy = this.inInstallation(node.entry.hybrisDir)
          .filter((e) => e.requires.includes(node.entry.name))
          .map((e) => e.name);
        const children: Node[] = node.entry.files.map((f) => ({ kind: 'file', ...f }));
        if (node.entry.requires.length) children.push({ kind: 'dependencies', entry: node.entry, direction: 'requires', names: node.entry.requires });
        if (requiredBy.length) children.push({ kind: 'dependencies', entry: node.entry, direction: 'requiredBy', names: requiredBy });
        return children;
      }
      case 'dependencies': {
        const byName = new Map(this.inInstallation(node.entry.hybrisDir).map((e) => [e.name, e]));
        return node.names.flatMap((name) => {
          const entry = byName.get(name);
          return entry ? [{ kind: 'dependency', entry }] : [];
        });
      }
      default:
        return [];
    }
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const collapsed = vscode.TreeItemCollapsibleState.Collapsed;
    switch (node.kind) {
      case 'installation': {
        const item = new vscode.TreeItem(vscode.workspace.asRelativePath(node.hybrisDir), vscode.TreeItemCollapsibleState.Expanded);
        item.iconPath = new vscode.ThemeIcon('database');
        return item;
      }
      case 'area': {
        const item = new vscode.TreeItem(`${AREA_LABELS[node.area]} (${node.count})`, node.area === 'custom' ? vscode.TreeItemCollapsibleState.Expanded : collapsed);
        item.iconPath = new vscode.ThemeIcon(node.area === 'custom' ? 'folder-library' : 'library');
        return item;
      }
      case 'extension': {
        const e = node.entry;
        const item = new vscode.TreeItem(e.name, collapsed);
        item.description = [describeReason(e), e.webRoot].filter(Boolean).join(' · ');
        item.tooltip = new vscode.MarkdownString(`**${e.name}**\n\n\`${e.dir}\`\n\n${describeReason(e)}`);
        item.iconPath = new vscode.ThemeIcon(e.webRoot ? 'globe' : 'package');
        item.resourceUri = vscode.Uri.file(e.dir);
        item.contextValue = 'hybrisExtension';
        return item;
      }
      case 'file': {
        const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
        item.resourceUri = vscode.Uri.file(node.file);
        item.command = { command: 'vscode.open', title: 'Open', arguments: [vscode.Uri.file(node.file)] };
        return item;
      }
      case 'dependencies': {
        const label = node.direction === 'requires' ? 'Requires' : 'Required by';
        const item = new vscode.TreeItem(`${label} (${node.names.length})`, collapsed);
        item.iconPath = new vscode.ThemeIcon(node.direction === 'requires' ? 'arrow-right' : 'arrow-left');
        return item;
      }
      case 'dependency': {
        const item = new vscode.TreeItem(node.entry.name, vscode.TreeItemCollapsibleState.None);
        item.description = AREA_LABELS[node.entry.area].toLowerCase();
        item.iconPath = new vscode.ThemeIcon('package');
        const info = node.entry.files.find((f) => f.label === 'extensioninfo.xml');
        if (info) item.command = { command: 'vscode.open', title: 'Open', arguments: [vscode.Uri.file(info.file)] };
        return item;
      }
    }
  }

  private inInstallation(hybrisDir: string): ExtensionListEntry[] {
    return this.entries.filter((e) => e.hybrisDir === hybrisDir);
  }

  private areas(hybrisDir: string | undefined): Node[] {
    if (!hybrisDir) return [];
    const extensions = this.inInstallation(hybrisDir);
    return AREA_ORDER.flatMap((area) => {
      const count = extensions.filter((e) => e.area === area).length;
      return count ? [{ kind: 'area', hybrisDir, area, count } as Node] : [];
    });
  }
}

function describeReason(e: ExtensionListEntry): string {
  switch (e.reason) {
    case 'platform':
      return 'platform';
    case 'listed':
      return 'listed';
    case 'autoload':
      return 'autoloaded';
    case 'required':
      return e.requiredBy ? `required by ${e.requiredBy}` : 'required';
  }
}
