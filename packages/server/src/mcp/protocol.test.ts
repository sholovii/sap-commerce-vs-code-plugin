// The protocol in-process, with the real tool list and a stand-in for the tools: both eras, the
// errors JSON-RPC and MCP ask for, argument checks, cancellation and progress.
import { describe, expect, it } from 'vitest';
import { McpProtocol, type CallContext, type ToolResult } from './protocol';
import { MAX_TEXT, TOOLS } from './tools';
import { unknownKeywords, validate } from './schema';

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

interface Sent {
  id?: unknown;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

function setUp(call: (name: string, args: Record<string, unknown>, context: CallContext) => Promise<ToolResult> = async (name, args) => ({ structured: { tool: name, args } })) {
  const sent: Sent[] = [];
  const protocol = new McpProtocol({ send: (m) => sent.push(m as Sent), tools: TOOLS, call, serverInfo: { name: 'hybris-mcp', title: 'SAP Commerce project', version: '9.9.9' }, instructions: 'Facts.', log: () => {} });
  const send = async (message: unknown) => {
    const before = sent.length;
    await protocol.receive(typeof message === 'string' ? message : JSON.stringify(message));
    return sent.slice(before);
  };
  const request = async (method: string, params?: Record<string, unknown>, id: unknown = 1) => (await send({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })).at(-1)!;
  const initialize = (protocolVersion: string) => request('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  return { sent, protocol, send, request, initialize };
}

describe('the tool schemas', () => {
  it('use only what the argument check understands, and name every tool once', () => {
    for (const tool of TOOLS) {
      expect(unknownKeywords(tool.inputSchema), tool.name).toEqual([]);
      if (tool.outputSchema) expect(unknownKeywords(tool.outputSchema), tool.name).toEqual([]);
      expect(tool.name).toMatch(/^[a-z_]{1,64}$/);
      expect(tool.description.length).toBeGreaterThan(80);
    }
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it('tells what is wrong with a value', () => {
    const schema = TOOLS.find((t) => t.name === 'references')!.inputSchema;
    expect(validate({ kind: 'type', name: 'Product' }, schema, 'arguments')).toEqual([]);
    expect(validate({}, schema, 'arguments')).toEqual(['arguments.kind is required', 'arguments.name is required']);
    expect(validate({ kind: 'nope', name: 3, limit: 0, extra: true }, schema, 'arguments')).toEqual([
      'arguments.kind must be one of "type", "attribute", "bean", "dto", "property", not "nope"',
      'arguments.name must be a string, not integer',
      'arguments.limit must be at least 1',
      'arguments.extra is not an argument of this tool (it takes kind, name, limit, project)',
    ]);
    expect(validate({ kind: 'type', name: '', limit: 2.5 }, schema, 'arguments')).toEqual(['arguments.name must not be empty', 'arguments.limit must be an integer, not a number with a fraction']);
  });
});

describe('the legacy handshake', () => {
  it('answers initialize with the version asked for, or its latest', async () => {
    const current = setUp();
    expect((await current.initialize('2025-11-25')).result).toEqual({
      protocolVersion: '2025-11-25',
      capabilities: { tools: {} },
      serverInfo: { name: 'hybris-mcp', title: 'SAP Commerce project', version: '9.9.9' },
      instructions: 'Facts.',
    });
    expect((await setUp().initialize('2024-11-05')).result).toMatchObject({ protocolVersion: '2024-11-05', serverInfo: { name: 'hybris-mcp', version: '9.9.9' } });
    expect((await setUp().initialize('2024-11-05')).result!.serverInfo).not.toHaveProperty('title');
    expect((await setUp().initialize('2099-01-01')).result).toMatchObject({ protocolVersion: '2025-11-25' });
    // The modern revision has no handshake: initialize answers with the latest legacy one.
    expect((await setUp().initialize('2026-07-28')).result).toMatchObject({ protocolVersion: '2025-11-25' });
  });

  it('refuses a second initialize and one without a version', async () => {
    const s = setUp();
    await s.initialize('2025-06-18');
    expect((await s.initialize('2025-06-18')).error).toMatchObject({ code: -32600 });
    expect((await setUp().request('initialize', {})).error).toMatchObject({ code: -32602 });
  });

  it('serves requests after initialize, before notifications/initialized too', async () => {
    const s = setUp();
    await s.initialize('2025-11-25');
    expect((await s.request('tools/list')).result!.tools).toHaveLength(TOOLS.length);
    expect(await s.send({ jsonrpc: '2.0', method: 'notifications/initialized' })).toEqual([]);
    expect((await s.request('ping')).result).toEqual({});
  });

  it('lists the tools as each revision describes them', async () => {
    const tools = async (version: string) => {
      const s = setUp();
      await s.initialize(version);
      return (await s.request('tools/list')).result as { tools: Record<string, unknown>[]; ttlMs?: number };
    };
    const latest = await tools('2025-11-25');
    expect(latest.ttlMs).toBeUndefined();
    expect(latest.tools[0]).toMatchObject({ name: 'extensions', title: 'Loaded extensions', annotations: { readOnlyHint: true, openWorldHint: false }, outputSchema: { type: 'object' } });
    const older = await tools('2025-03-26');
    expect(older.tools[0]).toHaveProperty('annotations');
    expect(older.tools[0]).not.toHaveProperty('title');
    expect(older.tools[0]).not.toHaveProperty('outputSchema');
    const oldest = await tools('2024-11-05');
    expect(Object.keys(oldest.tools[0]!).sort()).toEqual(['description', 'inputSchema', 'name']);
    for (const tool of latest.tools) expect(tool.annotations).toMatchObject({ readOnlyHint: true });
  });

  it('gives structured content from 2025-06-18 on, the text always', async () => {
    const s = setUp();
    await s.initialize('2025-06-18');
    expect((await s.request('tools/call', { name: 'spring_contexts', arguments: {} })).result).toEqual({
      content: [{ type: 'text', text: '{"tool":"spring_contexts","args":{}}' }],
      structuredContent: { tool: 'spring_contexts', args: {} },
    });
    const old = setUp();
    await old.initialize('2025-03-26');
    expect((await old.request('tools/call', { name: 'spring_contexts' })).result).toEqual({ content: [{ type: 'text', text: '{"tool":"spring_contexts","args":{}}' }] });
  });

  it('refuses a request without a version before initialize, but answers ping', async () => {
    const s = setUp();
    const refused = await s.request('tools/list');
    expect(refused.error).toMatchObject({ code: -32602 });
    expect(refused.error!.message).toContain('initialize first');
    expect((await s.request('ping')).result).toEqual({});
    expect((await s.request('server/discover')).error).toMatchObject({ code: -32602 });
  });
});

describe('the modern revision', () => {
  it('serves each request by its _meta, without a handshake', async () => {
    const s = setUp();
    const discovered = await s.request('server/discover', { _meta: META });
    expect(discovered.result).toEqual({
      resultType: 'complete',
      supportedVersions: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'],
      capabilities: { tools: {} },
      instructions: 'Facts.',
      ttlMs: 3_600_000,
      cacheScope: 'public',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'hybris-mcp', title: 'SAP Commerce project', version: '9.9.9' } },
    });
    const listed = (await s.request('tools/list', { _meta: META })).result!;
    expect(listed).toMatchObject({ resultType: 'complete', ttlMs: 3_600_000, cacheScope: 'public' });
    expect((listed.tools as unknown[]).length).toBe(TOOLS.length);
    const called = (await s.request('tools/call', { name: 'dto', arguments: { name: 'ProductData' }, _meta: META })).result!;
    expect(called).toMatchObject({ resultType: 'complete', structuredContent: { tool: 'dto', args: { name: 'ProductData' } }, _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'hybris-mcp' } } });
  });

  it('says which versions it supports when asked for another', async () => {
    const s = setUp();
    const refused = await s.request('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } });
    expect(refused.error).toEqual({ code: -32022, message: 'Unsupported protocol version', data: { supported: ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], requested: '1900-01-01' } });
    // A legacy version per request is no modern request either.
    expect((await s.request('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '2025-11-25' } })).error).toMatchObject({ code: -32022 });
  });

  it('refuses a request without the client capabilities, and ping', async () => {
    const s = setUp();
    expect((await s.request('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })).error).toMatchObject({ code: -32602 });
    expect((await s.request('ping', { _meta: META })).error).toMatchObject({ code: -32601 });
  });

  it('serves modern requests after a legacy initialize too', async () => {
    const s = setUp();
    await s.initialize('2025-06-18');
    expect((await s.request('tools/list', { _meta: META })).result).toMatchObject({ resultType: 'complete', ttlMs: 3_600_000 });
    expect((await s.request('tools/list')).result).not.toHaveProperty('resultType');
  });
});

describe('JSON-RPC errors', () => {
  it('answers what it can’t read with the errors JSON-RPC defines', async () => {
    const s = setUp();
    expect(await s.send('{"jsonrpc":"2.0","id":1,')).toEqual([{ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the line is not valid JSON' } }]);
    expect((await s.send('[{"jsonrpc":"2.0","id":1,"method":"ping"}]'))[0]!.error).toMatchObject({ code: -32600 });
    expect((await s.send('42'))[0]).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await s.send({ jsonrpc: '1.0', id: 3, method: 'ping' }))[0]).toMatchObject({ id: 3, error: { code: -32600 } });
    expect((await s.send({ jsonrpc: '2.0', id: null, method: 'ping' }))[0]).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await s.send({ jsonrpc: '2.0', id: 4, method: 7 }))[0]).toMatchObject({ id: 4, error: { code: -32600 } });
    expect((await s.send({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: [1] }))[0]).toMatchObject({ id: 5, error: { code: -32602 } });
    expect(await s.send('')).toEqual([]);
  });

  it('answers an unknown method, never a notification, and ignores responses', async () => {
    const s = setUp();
    expect((await s.request('resources/list', { _meta: META })).error).toMatchObject({ code: -32601, message: 'Method not found: resources/list' });
    expect((await s.request('logging/setLevel', { level: 'info' })).error).toMatchObject({ code: -32601 });
    expect(await s.send({ jsonrpc: '2.0', method: 'notifications/whatever' })).toEqual([]);
    expect(await s.send({ jsonrpc: '2.0', id: 9, result: {} })).toEqual([]);
  });
});

describe('tools/call', () => {
  it('refuses an unknown tool and arguments that aren’t an object as protocol errors', async () => {
    const s = setUp();
    expect((await s.request('tools/call', { name: 'nope', _meta: META })).error).toMatchObject({ code: -32602, message: expect.stringContaining('Unknown tool: nope') });
    expect((await s.request('tools/call', { _meta: META })).error).toMatchObject({ code: -32602 });
    expect((await s.request('tools/call', { name: 'dto', arguments: [1], _meta: META })).error).toMatchObject({ code: -32602 });
  });

  it('answers arguments that don’t fit the schema with an error result that says what is wrong', async () => {
    const calls: string[] = [];
    const s = setUp(async (name) => (calls.push(name), { structured: {} }));
    const bad = async (name: string, args: Record<string, unknown>) => {
      const result = (await s.request('tools/call', { name, arguments: args, _meta: META })).result as { isError?: boolean; content: { text: string }[]; structuredContent?: unknown };
      expect(result.isError, `${name} ${JSON.stringify(args)}`).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      return result.content[0]!.text;
    };
    expect(await bad('item_type', {})).toBe('The arguments of item_type are not right:\n- arguments.code is required');
    expect(await bad('item_type', { code: 'Product', inherited: 'yes' })).toContain('arguments.inherited must be a boolean, not string');
    expect(await bad('item_type', { code: 'Product', limit: 5000 })).toContain('arguments.limit must be at most 2000');
    expect(await bad('extensions', { area: 'mine' })).toContain('arguments.area must be one of');
    expect(await bad('extensions', { nam: 'core' })).toContain('arguments.nam is not an argument of this tool');
    expect(await bad('dto', { name: 'x'.repeat(501) })).toContain('at most 500');
    expect(await bad('spring_bean', { context: 'core' })).toContain('arguments.name is required');
    expect(await bad('spring_contexts', { project: 7 })).toContain('arguments.project must be a string');
    expect(await bad('references', { kind: 'type' })).toContain('arguments.name is required');
    expect(await bad('check_impex', { text: '' })).toContain('arguments.text must not be empty');
    expect(await bad('check_impex', { text: 'x'.repeat(MAX_TEXT + 1) })).toContain(`at most ${MAX_TEXT}`);
    expect(await bad('check_query', { text: 'SELECT {pk} FROM {Product}', language: 'sql' })).toContain('arguments.language must be one of "flexibleSearch", "polyglot"');
    expect(await bad('project_problems', { minSeverity: 'fatal' })).toContain('arguments.minSeverity must be one of');
    expect(await bad('project_problems', { kind: 'java' })).toContain('arguments.kind must be one of');
    expect(await bad('property', { key: 1 })).toContain('arguments.key must be a string');
    expect(await bad('reload', { now: true })).toContain('arguments.now is not an argument of this tool (it takes none)');
    expect(calls).toEqual([]);
  });

  it('sends progress when asked for it, and no answer to a cancelled call', async () => {
    let finish!: () => void;
    const s = setUp(
      (_name, _args, context) =>
        new Promise((resolve) => {
          context.progress('Reading the project');
          finish = () => resolve({ structured: { done: true } });
        }),
    );
    const call = s.send({ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'spring_contexts', _meta: { ...META, progressToken: 'p1' } } });
    await Promise.resolve();
    expect(s.sent).toEqual([{ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: 'p1', progress: 1, message: 'Reading the project' } }]);
    expect(s.protocol.pending).toBe(1);
    await s.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'a', reason: 'test' } });
    finish();
    await call;
    expect(s.sent).toHaveLength(1);
    expect(s.protocol.pending).toBe(0);
  });

  it('answers a tool that throws with an internal error, and goes on', async () => {
    const s = setUp(async () => {
      throw new Error('boom');
    });
    expect((await s.request('tools/call', { name: 'spring_contexts', _meta: META })).error).toMatchObject({ code: -32603, message: 'Internal error: boom' });
    expect((await s.request('tools/list', { _meta: META }, 2)).result).toBeDefined();
  });
});
