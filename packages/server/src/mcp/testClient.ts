// A small MCP client for the tests (not shipped): starts a server bundle as a process and speaks
// the protocol over its stdio, one JSON message per line. Keeps every line the server wrote to
// stdout, to check that nothing else gets there.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface Message {
  jsonrpc: '2.0';
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export const MODERN_META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '1' } };

export class TestClient {
  readonly process: ChildProcessWithoutNullStreams;
  /** Every line of stdout, as written. */
  readonly lines: string[] = [];
  /** Notifications the server sent. */
  readonly notifications: Message[] = [];
  stderr = '';
  private nextId = 0;
  private buffered = '';
  private readonly waiting = new Map<string | number, (message: Message) => void>();
  /** Answers with an id nobody waits for (null ids of parse errors among them). */
  readonly unmatched: Message[] = [];
  readonly exited: Promise<number | null>;

  constructor(bundle: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) {
    this.process = spawn(process.execPath, [bundle, ...args], { cwd: options.cwd, env: options.env ?? { PATH: process.env.PATH ?? '' }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stderr.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    this.process.stdout.on('data', (chunk: Buffer) => {
      this.buffered += chunk.toString();
      for (let newline = this.buffered.indexOf('\n'); newline >= 0; newline = this.buffered.indexOf('\n')) {
        const line = this.buffered.slice(0, newline);
        this.buffered = this.buffered.slice(newline + 1);
        this.lines.push(line);
        let message: Message;
        try {
          message = JSON.parse(line) as Message;
        } catch {
          continue;
        }
        if (message.method !== undefined && message.id === undefined) this.notifications.push(message);
        else if (message.id !== undefined && message.id !== null && this.waiting.has(message.id)) {
          this.waiting.get(message.id)!(message);
          this.waiting.delete(message.id);
        } else this.unmatched.push(message);
      }
    });
    this.exited = new Promise((resolve) => this.process.on('exit', (code) => resolve(code)));
  }

  /** Writes a raw line. */
  writeLine(line: string): void {
    this.process.stdin.write(`${line}\n`);
  }

  notify(method: string, params?: Record<string, unknown>): void {
    this.writeLine(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }));
  }

  /** Sends a request and resolves to the response. */
  request(method: string, params?: Record<string, unknown>, id: string | number = ++this.nextId): Promise<Message> {
    const answered = new Promise<Message>((resolve) => this.waiting.set(id, resolve));
    this.writeLine(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }));
    return answered;
  }

  /** Waits for a message that matches, among those not waited for. */
  async next(match: (message: Message) => boolean, timeoutMs = 5000): Promise<Message> {
    const started = Date.now();
    for (;;) {
      const found = [...this.unmatched, ...this.notifications].find(match);
      if (found) return found;
      if (Date.now() - started > timeoutMs) throw new Error(`No such message in ${timeoutMs} ms; stderr:\n${this.stderr}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  async initialize(protocolVersion = '2025-11-25'): Promise<Message> {
    const response = await this.request('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'test-client', version: '1' } });
    this.notify('notifications/initialized');
    return response;
  }

  /** tools/call in the legacy session; resolves to the result. */
  async call(name: string, args: Record<string, unknown> = {}, meta?: Record<string, unknown>): Promise<ToolCallResult> {
    const response = await this.request('tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) });
    if (response.error) throw new Error(`${name}: ${response.error.message}`);
    return response.result as unknown as ToolCallResult;
  }

  /** Closes stdin, as a client ends the server; resolves to the exit code. */
  close(): Promise<number | null> {
    this.process.stdin.end();
    return this.exited;
  }

  kill(): void {
    this.process.kill();
  }
}

export interface ToolCallResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  resultType?: string;
}

/** The structured answer of a call, failing with its text when it's an error. */
export function facts(result: ToolCallResult): Record<string, unknown> {
  if (result.isError) throw new Error(`Tool error: ${result.content[0]?.text}`);
  return result.structuredContent ?? (JSON.parse(result.content[0]!.text) as Record<string, unknown>);
}
