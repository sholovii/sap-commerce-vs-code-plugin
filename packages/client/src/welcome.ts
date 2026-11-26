// Getting started and what's new: the walkthrough opens by itself the first time a SAP Commerce
// workspace is opened (SAP Commerce: Get Started opens it any time); after an update, one
// notification names the new version and its headline, with What's New opening the changelog.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as vscode from 'vscode';

const WALKTHROUGH_SHOWN = 'hybris.walkthroughShown';
const LAST_VERSION = 'hybris.lastVersion';

/** The first sentence of the first bullet of a version's section in the changelog (`## 0.13.0`). */
export function releaseHeadline(changelog: string, version: string): string | undefined {
  const section = changelog.split(/^## /m).find((s) => s.startsWith(`${version} `) || s.startsWith(`${version}\n`) || s.startsWith(`${version}\r\n`));
  const lines = section?.split(/\r?\n/) ?? [];
  const start = lines.findIndex((line) => /^[-*] /.test(line));
  if (start < 0) return undefined;
  // The bullet, with its indented continuation lines.
  const bullet = [lines[start]!.slice(2), ...lines.slice(start + 1).filter((_l, i, rest) => rest.slice(0, i + 1).every((l) => /^\s+\S/.test(l)))].map((l) => l.trim()).join(' ');
  const sentence = /^.*?[.;](?=\s|$)/.exec(bullet)?.[0] ?? bullet;
  return sentence.replace(/\*\*/g, '').replace(/[.;]$/, '');
}

export function registerWelcome(context: vscode.ExtensionContext): void {
  const walkthrough = `${context.extension.id}#gettingStarted`;
  context.subscriptions.push(vscode.commands.registerCommand('hybris.getStarted', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', walkthrough, false)));
  // Not in the extension's own tests: an editor of its own would get in their way.
  if (context.extensionMode === vscode.ExtensionMode.Test) return;

  const version = String(context.extension.packageJSON.version);
  const previous = context.globalState.get<string>(LAST_VERSION);
  void context.globalState.update(LAST_VERSION, version);
  if (!context.globalState.get<boolean>(WALKTHROUGH_SHOWN)) {
    void context.globalState.update(WALKTHROUGH_SHOWN, true);
    void vscode.commands.executeCommand('workbench.action.openWalkthrough', walkthrough, false);
    return;
  }
  if (!previous || previous === version) return;
  // vsce packs it as changelog.md; in the repository it's CHANGELOG.md.
  let name = 'CHANGELOG.md';
  try {
    name = readdirSync(context.extensionPath).find((f) => f.toLowerCase() === 'changelog.md') ?? name;
  } catch {
    // Keep the default name.
  }
  const changelog = path.join(context.extensionPath, name);
  let headline: string | undefined;
  try {
    headline = releaseHeadline(readFileSync(changelog, 'utf8'), version);
  } catch {
    // No changelog: just the version.
  }
  void vscode.window
    .showInformationMessage(`SAP Commerce updated to ${version}${headline ? `: ${headline}` : ''}`, "What's New")
    .then((answer) => (answer ? vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(changelog)) : undefined));
}
