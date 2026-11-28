// What happens when loading a project, a background task or a timer throws: the server stays up
// and answers, and the error is in its log. Nothing known makes them throw, so these tests do.
import { discoverProject } from '@vscode-hybris/core';
import type * as Core from '@vscode-hybris/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileChangeType, HoverRequest, type Hover } from 'vscode-languageserver';
import { impexFile } from './features/impex';
import { PROJECTS_CHANGED_NOTIFICATION, SERVER_INFO_METHOD, type ServerInfo } from './protocol';
import { HYBRIS_DIR, startServer, type TestServer } from './serverHarness';
import { ProjectState } from './workspace';

// Discovery as it is, replaced per test where a load must fail.
vi.mock('@vscode-hybris/core', async (importOriginal) => {
  const core = await importOriginal<typeof Core>();
  return { ...core, discoverProject: vi.fn(core.discoverProject) };
});

const shopcore = 'bin/custom/shop/shopcore';

let server: TestServer | undefined;

afterEach(async () => {
  await server?.stop();
  server = undefined;
  vi.restoreAllMocks();
  // Back to the discovery it wraps, should a test have left a failure unused.
  vi.mocked(discoverProject).mockReset();
});

const fail = (message: string) => () => {
  throw new Error(message);
};

async function serverInfo(): Promise<ServerInfo> {
  return server!.client.sendRequest(SERVER_INFO_METHOD);
}

describe('a project that fails to load', () => {
  it('leaves the server answering, tells the user once, and loads again when its configuration changes', async () => {
    vi.mocked(discoverProject).mockImplementationOnce(fail('first load broken')).mockImplementationOnce(fail('second load broken'));
    server = await startServer();

    // Ready anyway, with the project empty.
    expect((await serverInfo()).projects).toMatchObject([{ hybrisDir: HYBRIS_DIR, extensionCount: 0 }]);
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const hover = () => server!.client.sendRequest(HoverRequest.type, { textDocument: items.textDocument, position: items.at('code="Warranty"', 0, 7) }) as Promise<Hover | null>;
    expect(await hover()).toBeNull();
    const logged = await server.log('first load broken');
    expect(logged).toContain(`Loading the installation in ${HYBRIS_DIR} failed: Error: first load broken`);
    expect(logged).toMatch(/\n\s+at /);
    expect(server.shown).toEqual([expect.stringContaining(`the installation in ${HYBRIS_DIR} couldn't be loaded`)]);

    // Failing again is logged, not shown again.
    let changed = server.notification(PROJECTS_CHANGED_NOTIFICATION);
    await server.filesChanged([{ file: 'config/localextensions.xml', type: FileChangeType.Changed }]);
    await changed;
    expect(await server.log('second load broken')).toContain('failed: Error: second load broken');
    await serverInfo(); // Anything the server sent before its answer has arrived.
    expect(server.shown).toHaveLength(1);

    // Fixed: the project is back.
    changed = server.notification(PROJECTS_CHANGED_NOTIFICATION);
    await server.filesChanged([{ file: 'config/localextensions.xml', type: FileChangeType.Changed }]);
    await changed;
    expect((await serverInfo()).projects).toMatchObject([{ extensionCount: 10 }]);
    expect((await hover())?.contents).toMatchObject({ value: expect.stringContaining('**Warranty**: item type') });
  });
});

describe('a background task or timer that throws', () => {
  it('reading the jars: logged, and the server answers', async () => {
    vi.spyOn(ProjectState.prototype, 'readJarsInBackground').mockRejectedValueOnce(new Error('jar unreadable'));
    server = await startServer();
    const logged = await server.log('jar unreadable');
    expect(logged).toContain(`Reading the jars of ${HYBRIS_DIR} failed: Error: jar unreadable`);
    expect(logged).toMatch(/\n\s+at /);
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const hover: Hover | null = await server.client.sendRequest(HoverRequest.type, { textDocument: items.textDocument, position: items.at('code="Warranty"', 0, 7) });
    expect(hover?.contents).toMatchObject({ value: expect.stringContaining('**Warranty**: item type') });
  });

  it("checking one open file: logged, the other files are checked, and the next check of the same file works", async () => {
    vi.spyOn(impexFile.problems!, 'open').mockImplementationOnce(fail('check broken'));
    server = await startServer();
    const products = await server.open(`${shopcore}/resources/shopcore/import/sampledata-products.impex`);
    const warranties = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    const logged = await server.log('check broken');
    expect(logged).toMatch(/^Checking file:\/\/\S+\.impex failed: Error: check broken\n\s+at /);
    const [failed, other] = logged.includes(products.uri) ? [products, warranties] : [warranties, products];
    expect(await server.diagnostics(other.uri)).toEqual([]);
    await failed.change(failed.text.replace(/INSERT_UPDATE (\w+);/, 'INSERT_UPDATE $1Typo;'));
    expect(await server.diagnostics(failed.uri, (d) => d.length > 0)).toMatchObject([{ message: expect.stringContaining('Typo') }]);
  });
});
