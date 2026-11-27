// SAP Commerce: Download Library Sources. Red Hat Java finds the sources of jars that name their
// Maven artifact (pom.properties); the rest, Spring's, Tomcat's and Groovy's among them, open
// decompiled. This looks those up in a Maven repository (Maven Central, or the mirror in
// hybris.java.sourcesRepository), downloads their sources jars into this extension's global
// storage, which workspaces share, and lists them in java.project.referencedLibraries, where Set
// Up Java Navigation keeps them. It asks first: the lookup sends the names of SAP's third-party
// libraries to the repository, and checksums of the project's own to Maven Central's search.
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import * as vscode from 'vscode';
import {
  fetchLibrarySources,
  knownLibrarySources,
  libraryCandidates,
  libraryName,
  MAVEN_CENTRAL,
  MAVEN_CENTRAL_SEARCH,
  readLibraryCache,
  settingsPath,
  writeLibraryCache,
  type Fetch,
  type HybrisLayout,
  type LibrarySourcesResult,
} from '@vscode-hybris/core';
import { JAVA_CLASSPATH_REQUEST } from '@vscode-hybris/server/protocol';
import type { JavaServer } from './javaSetup';

const OFFERED_KEY = 'hybris.java.sourcesOffered';
/** The bundles Set Up Java Navigation lists as copies (classpathBundles.ts): [original, copy] pairs. */
export const BUNDLE_COPIES_KEY = 'hybris.java.bundleCopies';
const EMPTY = Buffer.alloc(0);

/** A GET through Node's http and https, which VS Code sends through its proxy settings; follows redirects. */
export const httpFetch: Fetch = (url) => get(url, 5);

function get(url: string, redirects: number): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve) => {
    let target: URL;
    try {
      target = new URL(url);
    } catch {
      resolve({ status: 0, body: EMPTY });
      return;
    }
    const client = target.protocol === 'http:' ? http : https;
    const request = client.get(target, { headers: { 'User-Agent': 'vscode-hybris' }, timeout: 30_000 }, (response) => {
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (status >= 300 && status < 400 && location && redirects > 0) {
        response.resume();
        resolve(get(new URL(location, target).toString(), redirects - 1));
        return;
      }
      if (status !== 200) {
        response.resume();
        resolve({ status, body: EMPTY });
        return;
      }
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status, body: Buffer.concat(chunks) }));
      response.on('error', () => resolve({ status: 0, body: EMPTY }));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve({ status: 0, body: EMPTY }));
  });
}

function storage(context: vscode.ExtensionContext): { storageDir: string; cacheFile: string } {
  const dir = context.globalStorageUri.fsPath;
  return { storageDir: path.join(dir, 'sources'), cacheFile: path.join(dir, 'library-sources.json') };
}

/** Jar → sources jar for the jars whose sources were downloaded before: for the setup. */
export function downloadedLibrarySources(context: vscode.ExtensionContext, jars: readonly string[]): Record<string, string> {
  const { storageDir, cacheFile } = storage(context);
  return knownLibrarySources(jars, storageDir, readLibraryCache(cacheFile));
}

function repositoryFor(folder: vscode.WorkspaceFolder): string {
  return (vscode.workspace.getConfiguration('hybris.java', folder.uri).get<string>('sourcesRepository')?.trim() || MAVEN_CENTRAL).replace(/\/+$/, '');
}

/** A library to name in a message: Spring's if there is one. */
function example(jars: readonly string[]): string {
  const names = jars.map((j) => libraryName(path.basename(j)));
  return names.find((n) => n === 'spring-core') ?? names.find((n) => n.startsWith('spring-')) ?? names[0] ?? '';
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export interface LibrarySourcesOptions {
  /** For tests: false skips the question. */
  confirm?: boolean;
}

export async function downloadLibrarySources(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext, server: JavaServer, options: LibrarySourcesOptions = {}): Promise<LibrarySourcesResult | undefined> {
  const layout = layouts.find((l) => l.platformDir) ?? layouts[0];
  const folder = layout && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layout.hybrisDir));
  if (!layout || !folder) {
    void vscode.window.showWarningMessage('Open the folder that holds the SAP Commerce installation to download library sources.');
    return undefined;
  }
  const current = vscode.workspace.getConfiguration('java', folder.uri).inspect<unknown>('project.referencedLibraries')?.workspaceValue;
  if (!current || typeof current !== 'object') {
    const answer = await vscode.window.showInformationMessage(
      "Library sources go into the Java settings that Set Up Java Navigation writes, and this workspace doesn't have them yet.",
      'Set Up Java Navigation',
    );
    if (answer) await vscode.commands.executeCommand('hybris.java.setUp');
    return undefined;
  }
  // The classpath of the project the language server has loaded.
  const found = await server.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir: layout.hybrisDir });
  if (!found) {
    void vscode.window.showWarningMessage(`The SAP Commerce language server hasn't loaded the installation in ${layout.hybrisDir}: download library sources once it has.`);
    return undefined;
  }
  const { classpath } = found;
  const candidates = libraryCandidates(classpath.jars);
  if (candidates.length === 0) {
    void vscode.window.showInformationMessage("Every library here names its Maven artifact, so Red Hat Java finds their sources itself: there's nothing to download.");
    return undefined;
  }
  const repository = repositoryFor(folder);
  const central = repository === MAVEN_CENTRAL;
  const host = hostOf(repository);
  if (options.confirm !== false) {
    const own = candidates.filter((j) => classpath.ownJars.includes(j)).length;
    const answer = await vscode.window.showInformationMessage(
      `Download the sources of ${candidates.length} libraries?`,
      {
        modal: true,
        detail:
          `Red Hat Java opens these libraries decompiled (${example(candidates)} among them): they don't name their Maven artifact, and the search it falls back on doesn't answer.\n\n` +
          `This looks them up in ${host}, by file name and package for the libraries SAP ships` +
          (own ? (central ? `, and by checksum only on central.sonatype.com for the ${own} of your own extensions` : `; the ${own} of your own extensions aren't looked up`) : '') +
          `. The sources it has go into this extension's storage, which your workspaces share, and into the Java settings.\n\n` +
          `SAP's own jars have no public sources and aren't looked up. hybris.java.sourcesRepository can name a mirror of Maven Central.`,
      },
      'Download',
    );
    if (answer !== 'Download') return undefined;
  }

  const { storageDir, cacheFile } = storage(context);
  const cache = readLibraryCache(cacheFile);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Library sources', cancellable: true },
    (progress, token) =>
      fetchLibrarySources({
        jars: candidates,
        ownJars: new Set(classpath.ownJars),
        storageDir,
        cache,
        repository,
        ...(central ? { search: MAVEN_CENTRAL_SEARCH } : {}),
        fetch: httpFetch,
        progress: (message) => progress.report({ message }),
        cancelled: () => token.isCancellationRequested,
      }),
  );
  writeLibraryCache(cacheFile, cache);
  const copies = new Map(context.workspaceState.get<[string, string][]>(BUNDLE_COPIES_KEY) ?? []);
  await writeSources(folder, current, Object.fromEntries(Object.entries(result.sources).map(([jar, src]) => [copies.get(jar) ?? jar, src])));

  const here = Object.keys(result.sources).length;
  const parts = [
    `Sources of ${here} libraries are attached${result.downloaded ? ` (${result.downloaded} downloaded now)` : ''}.`,
    result.missing ? `${result.missing} have no sources in ${host}.` : '',
    result.unknown ? `${result.unknown} weren't found there (other builds than the published ones, or not published).` : '',
    result.pending ? `${result.pending} are left for the next run: Maven Central's search allows only a few lookups at a time.` : '',
    here ? 'Classes opened from now on show their sources; one shown decompiled before may need Developer: Reload Window.' : '',
  ];
  void vscode.window.showInformationMessage(parts.filter(Boolean).join(' '));
  return result;
}

/** Adds the sources to java.project.referencedLibraries, keeping what's there. */
async function writeSources(folder: vscode.WorkspaceFolder, current: object, sources: Record<string, string>): Promise<void> {
  const root = folder.uri.fsPath;
  const value = (Array.isArray(current) ? { include: current } : current) as { include?: unknown; sources?: Record<string, string> };
  const merged = { ...(value.sources ?? {}) };
  for (const [jar, src] of Object.entries(sources)) merged[settingsPath(root, jar)] = settingsPath(root, src);
  if (JSON.stringify(merged) === JSON.stringify(value.sources ?? {})) return;
  await vscode.workspace.getConfiguration(undefined, folder.uri).update('java.project.referencedLibraries', { ...value, sources: merged }, vscode.ConfigurationTarget.Workspace);
}

/** After the first setup, once per workspace: the download, when there are libraries it would help. */
export async function offerLibrarySources(layouts: readonly HybrisLayout[], context: vscode.ExtensionContext, server: JavaServer, jars: readonly string[]): Promise<void> {
  if (context.workspaceState.get(OFFERED_KEY)) return;
  const known = downloadedLibrarySources(context, jars);
  const candidates = libraryCandidates(jars).filter((j) => !known[j]);
  if (candidates.length === 0) return;
  await context.workspaceState.update(OFFERED_KEY, true);
  const answer = await vscode.window.showInformationMessage(
    `Red Hat Java opens ${candidates.length} of the project's libraries decompiled, ${example(candidates)} among them: they don't name their Maven artifact. Download their sources?`,
    'Download…',
    'Not Now',
  );
  if (answer === 'Download…') await downloadLibrarySources(layouts, context, server);
}
