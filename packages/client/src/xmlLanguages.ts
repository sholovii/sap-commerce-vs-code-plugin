// This extension's own XML languages (items.xml, beans.xml, business processes), there for their
// file icons. Business process files have no fixed name: those the name patterns miss switch
// language by content when opened, and back if they aren't one. Red Hat XML closes tags only
// for `xml` and `xsl`; for ours this does, honouring its xml.completion.autoCloseTags setting.
import { isProcessDefinition } from '@vscode-hybris/core';
import { PROCESS_LANGUAGE, XML_LANGUAGES } from '@vscode-hybris/server/protocol';
import * as vscode from 'vscode';

const OWN = new Set<string>(XML_LANGUAGES.filter((l) => l !== 'xml'));

/** A files.associations glob as a regular expression, matched as VS Code does: the file name, or the whole path with a `/`. */
export function associationMatches(glob: string, filePath: string): boolean {
  let pattern = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (glob.startsWith('**/', i)) {
      pattern += '(?:.*/)?';
      i += 2;
    } else if (glob.startsWith('**', i)) {
      pattern += '.*';
      i += 1;
    } else if (c === '*') pattern += '[^/]*';
    else if (c === '?') pattern += '[^/]';
    else pattern += c.replace(/[.+^${}()|[\]\\]/, '\\$&');
  }
  const path = filePath.replaceAll('\\', '/');
  const isPath = glob.includes('/');
  // A path pattern may match the end of the path (as a workspace-relative path would).
  return new RegExp(`^${isPath && !glob.startsWith('/') ? '(?:.*/)?' : ''}${pattern}$`, 'i').test(isPath ? path : path.split('/').at(-1)!);
}

/** Whether the user mapped the file to plain XML themselves. */
function associatedWithXml(document: vscode.TextDocument): boolean {
  const associations = vscode.workspace.getConfiguration('files', document.uri).get<Record<string, string>>('associations') ?? {};
  return Object.entries(associations).some(([glob, language]) => language === 'xml' && associationMatches(glob, document.uri.fsPath));
}

async function adjustLanguage(document: vscode.TextDocument): Promise<void> {
  if (document.uri.scheme !== 'file' || !document.uri.fsPath.toLowerCase().endsWith('.xml')) return;
  const isProcess = isProcessDefinition(document.getText());
  if (document.languageId === 'xml' && isProcess && !associatedWithXml(document)) await vscode.languages.setTextDocumentLanguage(document, PROCESS_LANGUAGE);
  else if (document.languageId === PROCESS_LANGUAGE && !isProcess) await vscode.languages.setTextDocumentLanguage(document, 'xml');
}

/** `</name>` to close the start tag just typed before `offset`, if there is one. */
export function closingForStartTag(text: string, offset: number): string | undefined {
  const before = text.slice(Math.max(0, offset - 2000), offset);
  const tag = /<([A-Za-z_][\w:.-]*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?>$/.exec(before);
  if (!tag || before.endsWith('/>')) return undefined;
  const closing = `</${tag[1]}>`;
  return text.startsWith(closing, offset) ? undefined : closing;
}

/** The name that `</` just typed before `offset` closes: the innermost element left open. */
export function closingForEndTag(text: string, offset: number): string | undefined {
  if (!text.slice(0, offset).endsWith('</')) return undefined;
  const before = text
    .slice(0, offset - 2)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    .replace(/<[?!][^>]*>/g, '');
  const open: string[] = [];
  for (const m of before.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?(\/?)>/g)) {
    if (m[3]) continue;
    if (!m[1]) open.push(m[2]!);
    else {
      const at = open.lastIndexOf(m[2]!);
      if (at >= 0) open.length = at;
    }
  }
  const name = open.at(-1);
  if (!name) return undefined;
  return text.startsWith(`${name}>`, offset) ? undefined : `${name}>`;
}

export function registerXmlLanguages(context: vscode.ExtensionContext): void {
  for (const document of vscode.workspace.textDocuments) void adjustLanguage(document);
  let pending: ReturnType<typeof setTimeout> | undefined;
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((document) => void adjustLanguage(document)),
    vscode.workspace.onDidChangeTextDocument((event) => {
      const editor = vscode.window.activeTextEditor;
      const document = event.document;
      if (!editor || editor.document !== document || !OWN.has(document.languageId) || event.contentChanges.length === 0) return;
      if (vscode.workspace.getConfiguration('xml', document.uri).get<boolean>('completion.autoCloseTags', true) === false) return;
      const change = event.contentChanges[event.contentChanges.length - 1]!;
      const typed = change.text.at(-1);
      if (change.rangeLength > 0 || (typed !== '>' && typed !== '/')) return;
      const position = change.range.start.translate(0, change.text.length);
      clearTimeout(pending);
      pending = setTimeout(() => {
        // Only while the cursor is still right after what was typed.
        const active = vscode.window.activeTextEditor;
        if (active?.document !== document || !active.selection.isEmpty || !active.selection.active.isEqual(position)) return;
        const offset = document.offsetAt(position);
        const text = document.getText();
        const closing = typed === '>' ? closingForStartTag(text, offset) : closingForEndTag(text, offset);
        if (!closing) return;
        void active.edit((builder) => builder.insert(position, closing), { undoStopBefore: false, undoStopAfter: false }).then((done) => {
          // After a start tag, the cursor stays between the tags; after `</`, it goes past the name.
          if (done && typed === '>') active.selection = new vscode.Selection(position, position);
        });
      }, 100);
    }),
  );
}
