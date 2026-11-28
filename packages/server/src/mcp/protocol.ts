// The Model Context Protocol as far as this server needs it, written by hand (no SDK): JSON-RPC 2.0
// messages, one per line, the tools capability and nothing else. Both eras of the protocol:
//   - 2026-07-28 (modern): no handshake; every request names its version and the client's
//     capabilities in `_meta`; `server/discover`; results carry `resultType`.
//   - 2025-11-25, 2025-06-18, 2025-03-26 and 2024-11-05 (legacy): `initialize`, then
//     `notifications/initialized`; `ping`. Annotations from 2025-03-26, titles, output schemas and
//     structured content from 2025-06-18.
// A request with the modern `_meta` is served as the modern revision says, also after an
// `initialize`; a request without it is served in the version `initialize` agreed on.
import { validate, type JsonSchema } from './schema';

/** Revisions served per request, newest first. */
export const MODERN_VERSIONS: readonly string[] = ['2026-07-28'];
/** Revisions served after `initialize`, newest first. */
export const LEGACY_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SUPPORTED_VERSIONS: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
export const UNSUPPORTED_PROTOCOL_VERSION = -32022;

/** How long a client may keep the tool list and the discovery result: they never change while the process runs. */
const LIST_TTL_MS = 60 * 60 * 1000;

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema & { type: 'object' };
  outputSchema?: JsonSchema & { type: 'object' };
}

/** What a tool answers: the facts as a JSON value, and the text for the model (by default that value as JSON). */
export interface ToolResult {
  structured?: Record<string, unknown>;
  text?: string;
  isError?: boolean;
}

export interface CallContext {
  /** The revision the request is served in. */
  version: string;
  /** Sends a progress notification when the client asked for them (a `progressToken`). */
  progress(message: string): void;
  cancelled(): boolean;
}

export interface Implementation {
  name: string;
  title?: string;
  version: string;
}

export interface ProtocolOptions {
  /** Writes one message (the transport puts it on a line of its own). */
  send(message: object): void;
  tools: readonly ToolDefinition[];
  /** Runs a tool whose arguments passed its input schema. */
  call(name: string, args: Record<string, unknown>, context: CallContext): Promise<ToolResult>;
  serverInfo: Implementation;
  instructions: string;
  log(line: string): void;
}

type Id = string | number;

interface Request {
  id: Id;
  method: string;
  params: Record<string, unknown>;
}

class ProtocolError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

const KNOWN_METHODS = new Set(['initialize', 'ping', 'server/discover', 'tools/list', 'tools/call']);

export class McpProtocol {
  /** Set by `initialize`: the legacy revision agreed on. */
  private legacy: { version: string; initialized: boolean; client?: Implementation } | undefined;
  /** Requests not answered yet, with whether the client cancelled them. */
  private readonly inFlight = new Map<Id, { cancelled: boolean }>();

  constructor(private readonly options: ProtocolOptions) {}

  /** The revision agreed on by `initialize`, if one was sent. */
  get legacyVersion(): string | undefined {
    return this.legacy?.version;
  }

  /** Requests still being worked on. */
  get pending(): number {
    return this.inFlight.size;
  }

  /** Takes one line from the client. Answers come through `send`, some after this returns. */
  receive(line: string): Promise<void> {
    if (!line.trim()) return Promise.resolve();
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.error(null, PARSE_ERROR, 'Parse error: the line is not valid JSON');
      return Promise.resolve();
    }
    return this.dispatch(message);
  }

  /** A line longer than the transport takes. */
  tooLong(length: number): void {
    this.error(null, INVALID_REQUEST, `Invalid Request: a message of ${length} bytes is more than this server takes`);
  }

  private async dispatch(message: unknown): Promise<void> {
    if (Array.isArray(message)) {
      // JSON-RPC batches were in 2025-03-26 only; no revision served here has them.
      this.error(null, INVALID_REQUEST, 'Invalid Request: batches are not supported; send one message per line');
      return;
    }
    if (!message || typeof message !== 'object') {
      this.error(null, INVALID_REQUEST, 'Invalid Request: a message must be a JSON object');
      return;
    }
    const m = message as Record<string, unknown>;
    const id = typeof m.id === 'string' || (typeof m.id === 'number' && Number.isInteger(m.id)) ? (m.id as Id) : undefined;
    if (m.jsonrpc !== '2.0') {
      this.error(id ?? null, INVALID_REQUEST, 'Invalid Request: "jsonrpc" must be "2.0"');
      return;
    }
    // A response to a request of ours: we send none, so there's nothing to match it with.
    if (m.method === undefined && ('result' in m || 'error' in m)) return;
    if (typeof m.method !== 'string') {
      this.error(id ?? null, INVALID_REQUEST, 'Invalid Request: "method" must be a string');
      return;
    }
    if (m.params !== undefined && (typeof m.params !== 'object' || m.params === null || Array.isArray(m.params))) {
      if ('id' in m && id !== undefined) this.error(id, INVALID_PARAMS, 'Invalid params: "params" must be an object');
      return;
    }
    const params = (m.params ?? {}) as Record<string, unknown>;
    if (!('id' in m)) {
      this.notification(m.method, params);
      return;
    }
    if (id === undefined) {
      this.error(null, INVALID_REQUEST, 'Invalid Request: "id" must be a string or an integer');
      return;
    }
    if (this.inFlight.has(id)) {
      this.error(id, INVALID_REQUEST, `Invalid Request: request ${JSON.stringify(id)} is still being answered`);
      return;
    }
    const state = { cancelled: false };
    this.inFlight.set(id, state);
    try {
      const result = await this.request({ id, method: m.method, params }, state);
      if (!state.cancelled) this.options.send({ jsonrpc: '2.0', id, result });
    } catch (error) {
      if (state.cancelled) return;
      if (error instanceof ProtocolError) this.error(id, error.code, error.message, error.data);
      else {
        this.options.log(`${m.method} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        this.error(id, INTERNAL_ERROR, `Internal error: ${error instanceof Error ? error.message : String(error)}`);
      }
    } finally {
      this.inFlight.delete(id);
    }
  }

  private notification(method: string, params: Record<string, unknown>): void {
    if (method === 'notifications/initialized') {
      if (this.legacy) this.legacy.initialized = true;
    } else if (method === 'notifications/cancelled') {
      const requestId = params.requestId;
      const state = typeof requestId === 'string' || typeof requestId === 'number' ? this.inFlight.get(requestId) : undefined;
      // The work isn't stopped (a tool call takes a moment once the project is read); its answer isn't sent.
      if (state) state.cancelled = true;
    }
    // Others (progress, roots, unknown ones) need nothing from us; a notification is never answered.
  }

  private async request(request: Request, state: { cancelled: boolean }): Promise<Record<string, unknown>> {
    const { method, params } = request;
    if (!KNOWN_METHODS.has(method)) throw new ProtocolError(METHOD_NOT_FOUND, `Method not found: ${method}`);
    if (method === 'initialize') return this.initialize(params);

    const meta = params._meta && typeof params._meta === 'object' ? (params._meta as Record<string, unknown>) : undefined;
    const requested = meta?.[META_VERSION];
    if (requested !== undefined) {
      // Served as the modern revision says, whatever came before on this connection.
      if (typeof requested !== 'string' || !MODERN_VERSIONS.includes(requested)) {
        throw new ProtocolError(UNSUPPORTED_PROTOCOL_VERSION, 'Unsupported protocol version', { supported: [...SUPPORTED_VERSIONS], requested: typeof requested === 'string' ? requested : JSON.stringify(requested) });
      }
      const capabilities = meta?.[META_CAPABILITIES];
      if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
        throw new ProtocolError(INVALID_PARAMS, `Invalid params: _meta["${META_CAPABILITIES}"] is required and must be an object`);
      }
      if (method === 'ping') throw new ProtocolError(METHOD_NOT_FOUND, `Method not found: ping (not in protocol version ${requested})`);
      return this.modern(await this.serve(request, requested, state));
    }
    if (method === 'ping') return {};
    if (!this.legacy) {
      throw new ProtocolError(
        INVALID_PARAMS,
        `Invalid params: no protocol version. Send _meta["${META_VERSION}"] (${MODERN_VERSIONS.join(', ')}) with each request, or initialize first (${LEGACY_VERSIONS.join(', ')})`,
      );
    }
    if (method === 'server/discover') throw new ProtocolError(METHOD_NOT_FOUND, `Method not found: server/discover (not in protocol version ${this.legacy.version})`);
    // A request between the answer to initialize and notifications/initialized is served too.
    return this.serve(request, this.legacy.version, state);
  }

  private initialize(params: Record<string, unknown>): Record<string, unknown> {
    if (this.legacy) throw new ProtocolError(INVALID_REQUEST, 'Invalid Request: initialize was sent already on this connection');
    const requested = params.protocolVersion;
    if (typeof requested !== 'string') throw new ProtocolError(INVALID_PARAMS, 'Invalid params: "protocolVersion" must be a string');
    // The client's version if it's one of ours, else our latest; the client decides whether it can go on.
    const version = LEGACY_VERSIONS.includes(requested) ? requested : LEGACY_VERSIONS[0]!;
    const client = params.clientInfo && typeof params.clientInfo === 'object' ? (params.clientInfo as Implementation) : undefined;
    this.legacy = { version, initialized: false, ...(client ? { client } : {}) };
    this.options.log(`initialize: ${client?.name ?? 'a client'} ${client?.version ?? ''} asked for ${requested}, serving ${version}`);
    return {
      protocolVersion: version,
      capabilities: { tools: {} },
      serverInfo: this.serverInfo(version),
      instructions: this.options.instructions,
    };
  }

  private serverInfo(version: string): Implementation {
    const { name, title, version: own } = this.options.serverInfo;
    return { name, ...(title && version >= '2025-06-18' ? { title } : {}), version: own };
  }

  /** A result as the modern revision has it: its type and who answered. */
  private modern(result: Record<string, unknown>): Record<string, unknown> {
    return { resultType: 'complete', ...result, _meta: { [META_SERVER_INFO]: this.serverInfo(MODERN_VERSIONS[0]!) } };
  }

  private async serve(request: Request, version: string, state: { cancelled: boolean }): Promise<Record<string, unknown>> {
    const modern = MODERN_VERSIONS.includes(version);
    switch (request.method) {
      case 'server/discover':
        return { supportedVersions: [...SUPPORTED_VERSIONS], capabilities: { tools: {} }, instructions: this.options.instructions, ttlMs: LIST_TTL_MS, cacheScope: 'public' };
      case 'tools/list': {
        if (request.params.cursor !== undefined) throw new ProtocolError(INVALID_PARAMS, 'Invalid params: unknown cursor (the list comes in one page)');
        const tools = this.options.tools.map((t) => toolFor(t, version));
        return modern ? { tools, ttlMs: LIST_TTL_MS, cacheScope: 'public' } : { tools };
      }
      case 'tools/call':
        return this.callTool(request, version, state);
      default:
        throw new ProtocolError(METHOD_NOT_FOUND, `Method not found: ${request.method}`);
    }
  }

  private async callTool(request: Request, version: string, state: { cancelled: boolean }): Promise<Record<string, unknown>> {
    const { name, arguments: args } = request.params;
    if (typeof name !== 'string') throw new ProtocolError(INVALID_PARAMS, 'Invalid params: "name" must be a string');
    const tool = this.options.tools.find((t) => t.name === name);
    if (!tool) throw new ProtocolError(INVALID_PARAMS, `Unknown tool: ${name}. The tools are ${this.options.tools.map((t) => t.name).join(', ')}`);
    if (args !== undefined && (typeof args !== 'object' || args === null || Array.isArray(args))) throw new ProtocolError(INVALID_PARAMS, 'Invalid params: "arguments" must be an object');
    const given = (args ?? {}) as Record<string, unknown>;
    // Arguments that don't fit the schema: an error the model can read and correct.
    const errors = validate(given, tool.inputSchema, 'arguments');
    if (errors.length) return toCallResult({ isError: true, text: `The arguments of ${name} are not right:\n${errors.map((e) => `- ${e}`).join('\n')}` }, version);

    const meta = request.params._meta && typeof request.params._meta === 'object' ? (request.params._meta as Record<string, unknown>) : undefined;
    const token = meta?.progressToken;
    let progress = 0;
    const context: CallContext = {
      version,
      cancelled: () => state.cancelled,
      progress: (message) => {
        if ((typeof token !== 'string' && typeof token !== 'number') || state.cancelled) return;
        this.options.send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++progress, ...(version >= '2025-03-26' ? { message } : {}) } });
      },
    };
    return toCallResult(await this.options.call(name, given, context), version);
  }

  private error(id: Id | null, code: number, message: string, data?: unknown): void {
    this.options.send({ jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
  }
}

/** A tool as the revision describes it. */
function toolFor(tool: ToolDefinition, version: string): Record<string, unknown> {
  const withTitles = version >= '2025-06-18';
  return {
    name: tool.name,
    ...(withTitles ? { title: tool.title } : {}),
    description: tool.description,
    inputSchema: tool.inputSchema,
    ...(withTitles && tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
    // Every tool reads only, and only the project on this machine.
    ...(version >= '2025-03-26' ? { annotations: { title: tool.title, readOnlyHint: true, openWorldHint: false } } : {}),
  };
}

/** A tool's answer as the revision has it: the text always; the structured value from 2025-06-18, not for errors. */
export function toCallResult(result: ToolResult, version: string): Record<string, unknown> {
  const text = result.text ?? JSON.stringify(result.structured ?? {});
  const structured = !result.isError && result.structured && version >= '2025-06-18' ? { structuredContent: result.structured } : {};
  return { content: [{ type: 'text', text }], ...structured, ...(result.isError ? { isError: true } : {}) };
}
