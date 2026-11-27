// Set Up Java Navigation's requests on HYBRIS_SMOKE_PROJECT (or the shop fixture), over the
// protocol: the classpath the server answers against what discovery gives, and how long the
// pack and the status check take and the longest stretch the server doesn't answer meanwhile.
// The jars are packed into a temp folder, removed afterwards; nothing is written into the project.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundledJars, classpathFingerprint, discoverProject, findLayoutsInFolder, javaClasspath } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { JAVA_CLASSPATH_CURRENT_REQUEST, JAVA_CLASSPATH_REQUEST, JAVA_PACK_REQUEST, SERVER_INFO_REQUEST } from '../src/protocol';
import { startServer, type TestServer } from '../src/serverHarness';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

/**
 * Wall time of a request, the longest stretch the event loop (the server's, shared with the
 * harness's client here) was held, and the slowest of serverInfo requests sent one after another
 * meanwhile.
 */
async function measured<T>(server: TestServer, run: () => Promise<T>): Promise<{ value: T; ms: number; longest: number; slowestAnswer: number; answers: number }> {
  const started = performance.now();
  let last = started;
  let longest = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    longest = Math.max(longest, now - last);
    last = now;
  }, 1);
  let done = false;
  let slowestAnswer = 0;
  let answers = 0;
  const probe = (async () => {
    while (!done) {
      const sent = performance.now();
      await server.client.sendRequest(SERVER_INFO_REQUEST);
      slowestAnswer = Math.max(slowestAnswer, performance.now() - sent);
      answers++;
    }
  })();
  const value = await run();
  done = true;
  await probe;
  clearInterval(timer);
  longest = Math.max(longest, performance.now() - last);
  return { value, ms: Math.round(performance.now() - started), longest: Math.round(longest), slowestAnswer: Math.round(slowestAnswer), answers };
}

describe(`the Java setup on ${project}`, () => {
  it('answers the classpath discovery gives, and packs and checks while answering', async () => {
    const layouts = findLayoutsInFolder(project);
    const layout = layouts.find((l) => l.platformDir) ?? layouts[0]!;
    const server = await startServer({ initializationOptions: { layouts, workspaceFolders: [project] } });
    const jarDir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-java-smoke-'));
    try {
      // After the ImpEx warm-up (3 s after start) and what follows it, so only the Java work runs.
      await new Promise((resolve) => setTimeout(resolve, 3500));
      await server.settled();
      const hybrisDir = layout.hybrisDir;
      const lines = ['', `Java setup on ${project}`];
      const asked = await measured(server, () => server.client.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir }));
      const classpath = javaClasspath(discoverProject(layout));
      expect(asked.value).toEqual({ classpath, fingerprint: classpathFingerprint(classpath), bundles: bundledJars(classpath.jars).map((b) => b.jar) });
      const { classFolders, jars } = asked.value!.classpath;
      lines.push(`  classpath: ${jars.length} jars, ${classFolders.length} class folders, ${asked.value!.bundles.length} bundles; ${asked.ms} ms (longest stretch ${asked.longest} ms, slowest answer meanwhile ${asked.slowestAnswer} ms)`);

      const first = await measured(server, () => server.client.sendRequest(JAVA_PACK_REQUEST, { hybrisDir, jarDir }));
      expect(first.value!.written).toBe(classFolders.length);
      lines.push(`  pack into an empty folder: ${first.value!.written} jars written, ${Object.keys(first.value!.replaced).length} bundles copied; ${first.ms} ms (longest stretch ${first.longest} ms, slowest of ${first.answers} answers meanwhile ${first.slowestAnswer} ms)`);

      const copies = Object.entries(first.value!.replaced);
      const check = await measured(server, () => server.client.sendRequest(JAVA_CLASSPATH_CURRENT_REQUEST, { hybrisDir, jarDir, copies }));
      expect(check.value).toEqual({ fingerprint: first.value!.fingerprint, jarsCurrent: true });
      lines.push(`  status check, all current: ${check.ms} ms (longest stretch ${check.longest} ms, slowest of ${check.answers} answers meanwhile ${check.slowestAnswer} ms)`);

      const again = await measured(server, () => server.client.sendRequest(JAVA_PACK_REQUEST, { hybrisDir, jarDir }));
      expect(again.value!.written).toBe(0);
      lines.push(`  pack again, all current: ${again.ms} ms (longest stretch ${again.longest} ms)`);
      console.log([...lines, ''].join('\n'));
    } finally {
      await server.stop();
      rmSync(jarDir, { recursive: true, force: true });
    }
  });
});
