// Set Up Java Navigation's requests over the protocol, on a copy of the shop fixture (class files
// are touched in the copy) with the jars packed into a temp folder.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bundledJars, classpathFingerprint, discoverProject, findLayoutsInFolder, javaClasspath, readJarEntries } from '@vscode-hybris/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoverRequest, type MarkupContent } from 'vscode-languageserver';
import { javaSteps } from './javaSetup';
import { JAVA_CLASSPATH_CURRENT_REQUEST, JAVA_CLASSPATH_REQUEST, JAVA_PACK_REQUEST, SERVER_INFO_REQUEST } from './protocol';
import { startServer, type TestServer } from './serverHarness';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

describe('the Java setup over the protocol', () => {
  let root: string;
  let hybris: string;
  let jarDir: string;
  let server: TestServer;
  const commerceservices = () => path.join(hybris, 'bin', 'modules', 'commerce-services', 'commerceservices');
  const pack = () => server.client.sendRequest(JAVA_PACK_REQUEST, { hybrisDir: hybris, jarDir });
  const current = (copies: [string, string][] = []) => server.client.sendRequest(JAVA_CLASSPATH_CURRENT_REQUEST, { hybrisDir: hybris, jarDir, copies });
  /** A class file newer than its jar: the jar an hour older, the class file now. */
  const touch = (file: string, jar = path.join(jarDir, 'commerceservices.jar')) => {
    const hourAgo = new Date(Date.now() - 3_600_000);
    utimesSync(jar, hourAgo, hourAgo);
    utimesSync(file, new Date(), new Date());
  };

  beforeEach(async () => {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-java-'));
    cpSync(fixture, root, { recursive: true });
    hybris = path.join(root, 'hybris');
    jarDir = path.join(root, 'storage', 'classpath', 'shop');
    server = await startServer({ initializationOptions: { layouts: findLayoutsInFolder(root), workspaceFolders: [root] } });
    await server.settled();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await server?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it('answers the classpath the client worked out before, from the project the server has loaded', async () => {
    const layout = findLayoutsInFolder(root).find((l) => l.platformDir)!;
    const classpath = javaClasspath(discoverProject(layout));
    const answer = await server.client.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir: hybris });
    expect(answer).toEqual({ classpath, fingerprint: classpathFingerprint(classpath), bundles: bundledJars(classpath.jars).map((b) => b.jar) });
    expect(answer!.classpath.classFolders.map((c) => c.extension)).toEqual(['commerceservices']);
    expect(await server.client.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir: path.join(root, 'elsewhere') })).toBeNull();
  });

  it('packs the class folders, packs nothing when all are current, and packs a touched one again', async () => {
    expect(await current()).toMatchObject({ jarsCurrent: false });
    const first = await pack();
    const jar = path.join(jarDir, 'commerceservices.jar');
    expect(first).toMatchObject({ written: 1, packed: [{ jar }], replaced: {} });
    expect(first!.fingerprint).toBe((await server.client.sendRequest(JAVA_CLASSPATH_REQUEST, { hybrisDir: hybris }))!.fingerprint);
    expect(readJarEntries(jar).map((e) => e.name)).toEqual(['de/hybris/platform/commerceservices/sample/SamplePriceHelper.class']);
    expect(await current()).toEqual({ fingerprint: first!.fingerprint, jarsCurrent: true });

    expect(await pack()).toMatchObject({ written: 0 });

    touch(path.join(commerceservices(), 'classes', 'de', 'hybris', 'platform', 'commerceservices', 'sample', 'SamplePriceHelper.class'));
    expect(await current()).toMatchObject({ jarsCurrent: false });
    expect(await pack()).toMatchObject({ written: 1 });
    expect(await current()).toMatchObject({ jarsCurrent: true });
    // A bundle's copy older than its bundle, or gone, is out of date too.
    const bundle = path.join(hybris, 'bin', 'modules', 'commerce-services', 'commercefacades', 'bin', 'commercefacadesserver.jar');
    expect(await current([[bundle, jar]])).toMatchObject({ jarsCurrent: true });
    expect(await current([[bundle, path.join(jarDir, 'bundles', 'gone.jar')]])).toMatchObject({ jarsCurrent: false });
  });

  it('answers a hover sent while a pack is running before the pack finishes', async () => {
    // Class folders in the copy: three in each of SAP's extensions (12, packed one per turn).
    const extensions = ['bin/platform/ext/core', 'bin/platform/ext/catalog', 'bin/modules/commerce-services/commerceservices', 'bin/modules/commerce-services/commercefacades'];
    for (const extension of extensions) {
      for (const folder of ['classes', 'web/webroot/WEB-INF/classes', 'backoffice/classes']) {
        const dir = path.join(hybris, extension, ...folder.split('/'));
        if (!existsSync(dir)) cpSync(path.join(commerceservices(), 'classes'), dir, { recursive: true });
      }
    }
    const items = await server.open(path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml'));
    const order: string[] = [];
    let firstWritten: () => void = () => {};
    const written = new Promise<void>((resolve) => (firstWritten = resolve));
    const writeJar = javaSteps.writeJar;
    vi.spyOn(javaSteps, 'writeJar').mockImplementation((dir, jar) => {
      order.push(`packed ${path.basename(jar)}`);
      firstWritten();
      return writeJar(dir, jar);
    });
    const packed = pack().then((result) => {
      order.push('pack answered');
      return result;
    });
    await written;
    order.push('hover sent');
    const hover = await server.client.sendRequest(HoverRequest.type, { textDocument: items.textDocument, position: items.at('code="Warranty"', 0, 7) });
    order.push('hover answered');
    expect((hover?.contents as MarkupContent).value).toContain('**Warranty**: item type');
    expect((await packed)!.written).toBe(12);
    // Sent once the first jar was written; answered while jars were still being packed (the round
    // trip takes a few turns of the event loop on both ends, which share one here).
    expect(order.slice(0, 2)).toEqual(['packed core.jar', 'hover sent']);
    expect(order.indexOf('hover answered')).toBeLessThan(order.lastIndexOf('packed commercefacades-backoffice.jar'));
    expect(order.filter((o) => o.startsWith('packed'))).toHaveLength(12);
    expect(order.at(-1)).toBe('pack answered');
  });

  it('fails the request when a class folder can\'t be packed, keeps the jar it had, and goes on answering', async () => {
    await pack();
    const jar = path.join(jarDir, 'commerceservices.jar');
    const before = readFileSync(jar);
    touch(path.join(commerceservices(), 'classes', 'de', 'hybris', 'platform', 'commerceservices', 'sample', 'SamplePriceHelper.class'));
    vi.spyOn(javaSteps, 'writeJar').mockImplementation(() => {
      throw new Error('EACCES: permission denied');
    });
    await expect(pack()).rejects.toThrow(/^EACCES: permission denied$/);
    expect(readFileSync(jar).equals(before)).toBe(true);
    expect(await server.log('Packing the class folders of')).toContain('EACCES: permission denied');
    expect((await server.client.sendRequest(SERVER_INFO_REQUEST)).projects).toHaveLength(1);
    expect(await current()).toMatchObject({ jarsCurrent: false });
  });

  it('packs one request at a time: a second pack waits for the first', async () => {
    const both = await Promise.all([pack(), pack()]);
    expect(both.map((b) => b!.written)).toEqual([1, 0]);
    expect(existsSync(`${path.join(jarDir, 'commerceservices.jar')}.partial`)).toBe(false);
    expect(statSync(path.join(jarDir, 'commerceservices.jar')).size).toBeGreaterThan(0);
  });
});
