// The client's side of the review of type system changes against the base branch: it tells the
// server when the workspace becomes trusted (git runs only then) and when git's state may have
// changed (the built-in Git extension's events, and the window getting focus back, since .git is
// outside the file watcher), and shows the summary as a read-only Markdown preview.
import * as vscode from 'vscode';
import type { LanguageClient } from 'vscode-languageclient/node';
import { GIT_CHANGED, REVIEW_CHANGED, TYPE_SYSTEM_REVIEW_REQUEST, WORKSPACE_TRUSTED } from '@vscode-hybris/server/protocol';
import { previewLinks } from './reviewLinks';

export const REVIEW_SCHEME = 'hybris-review';
export const REVIEW_URI = vscode.Uri.from({ scheme: REVIEW_SCHEME, path: '/Type System Changes.md' });

/** The part of the built-in Git extension's API used here. */
interface GitApi {
  repositories: { state: { onDidChange: vscode.Event<void> } }[];
  onDidOpenRepository: vscode.Event<{ state: { onDidChange: vscode.Event<void> } }>;
}

export function registerTypeSystemReview(context: vscode.ExtensionContext, client: LanguageClient): { show(): Promise<vscode.TextDocument | undefined> } {
  let text = '';
  const changed = new vscode.EventEmitter<vscode.Uri>();
  context.subscriptions.push(
    changed,
    vscode.workspace.registerTextDocumentContentProvider(REVIEW_SCHEME, { onDidChange: changed.event, provideTextDocumentContent: () => text }),
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Several of git's events come at once: one notification. */
  const gitChanged = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void client.sendNotification(GIT_CHANGED).catch(() => {}), 500);
  };
  context.subscriptions.push({ dispose: () => clearTimeout(timer) });

  const watchGit = () => {
    context.subscriptions.push(vscode.window.onDidChangeWindowState((state) => state.focused && gitChanged()));
    const git = vscode.extensions.getExtension<{ getAPI(version: 1): GitApi }>('vscode.git');
    if (!git) return;
    void Promise.resolve(git.isActive ? git.exports : git.activate()).then(
      (exports) => {
        const api = exports.getAPI(1);
        const watch = (repository: GitApi['repositories'][number]) => context.subscriptions.push(repository.state.onDidChange(gitChanged));
        api.repositories.forEach(watch);
        context.subscriptions.push(api.onDidOpenRepository(watch));
      },
      () => {},
    );
  };
  if (vscode.workspace.isTrusted) watchGit();
  else
    context.subscriptions.push(
      vscode.workspace.onDidGrantWorkspaceTrust(() => {
        void client.sendNotification(WORKSPACE_TRUSTED).catch(() => {});
        watchGit();
      }),
    );

  // One handler per method on the connection: what waits for the review listens to this.
  const reviewed = new vscode.EventEmitter<void>();
  context.subscriptions.push(reviewed, client.onNotification(REVIEW_CHANGED, () => reviewed.fire()));
  // The page follows the review while it's open.
  context.subscriptions.push(
    reviewed.event(async () => {
      if (!vscode.workspace.textDocuments.some((d) => d.uri.toString() === REVIEW_URI.toString())) return;
      const answer = await client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST).catch(() => undefined);
      if (answer) update(answer.markdown);
    }),
  );

  const update = (markdown: string) => {
    text = previewLinks(markdown, vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
    changed.fire(REVIEW_URI);
  };

  async function show(): Promise<vscode.TextDocument | undefined> {
    let answer = await client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST);
    if (answer.state === 'reading') {
      // git runs in the background on the server: wait for it, at most half a minute.
      answer = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'SAP Commerce: reading the base branch' }, async () => {
        await new Promise<void>((resolve) => {
          const done = reviewed.event(() => {
            done.dispose();
            clearTimeout(timeout);
            resolve();
          });
          const timeout = setTimeout(() => {
            done.dispose();
            resolve();
          }, 30_000);
        });
        return client.sendRequest(TYPE_SYSTEM_REVIEW_REQUEST);
      });
    }
    update(answer.markdown);
    const document = await vscode.workspace.openTextDocument(REVIEW_URI);
    await vscode.commands.executeCommand('markdown.showPreview', REVIEW_URI);
    return document;
  }

  return { show };
}
