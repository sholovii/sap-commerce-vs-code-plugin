import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { httpFetch } = await import('./librarySources');

describe('fetching from a repository', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/moved') response.writeHead(302, { Location: '/file' }).end();
      else if (request.url === '/file') response.writeHead(200).end(request.headers['user-agent'] === 'vscode-hybris' ? 'content' : 'no agent');
      else response.writeHead(404).end('not here');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('gets a file, follows redirects, and gives other statuses without a body', async () => {
    expect((await httpFetch(`${base}/file`)).body.toString()).toBe('content');
    expect((await httpFetch(`${base}/moved`)).body.toString()).toBe('content');
    expect(await httpFetch(`${base}/missing`)).toEqual({ status: 404, body: Buffer.alloc(0) });
  });

  it('answers status 0 when there is no server, or no URL', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect((await httpFetch(`http://127.0.0.1:${port}/file`)).status).toBe(0);
    expect((await httpFetch('not a url')).status).toBe(0);
  });
});
