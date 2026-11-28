// The MCP server's arguments, read by hand as the command line's are.

export interface McpOptions {
  /** The project folder, as given (resolved by the caller). */
  folder: string;
  cacheDir?: string;
  workspace?: string;
  watch: boolean;
}

export type ParsedMcpArguments = { kind: 'run'; options: McpOptions } | { kind: 'help' } | { kind: 'version' } | { kind: 'error'; message: string };

export const MCP_USAGE = `Usage: hybris-mcp [folder] [options]

A Model Context Protocol server over stdio for the SAP Commerce project in folder
(default: the current folder): read-only tools that answer from the project's
files (extensions, types, DTOs, Spring beans, references, properties, problems)
and check ImpEx and FlexibleSearch text. An MCP client starts it; it reads JSON-RPC
messages on stdin and writes them on stdout, its log on stderr. It writes nothing
into the project, runs no other program and opens no network connection.

Options:
  --workspace <file>     Also read the settings block of a .code-workspace file
                         (folder/.vscode/settings.json wins over it)
  --cache-dir <folder>   Keep the parsed files there between runs (default: none;
                         not inside an installation)
  --no-watch             Don't watch the files; changes are read by the reload tool
  --help                 Show this text
  --version              Show the version
`;

export function parseMcpArguments(args: readonly string[]): ParsedMcpArguments {
  const options: McpOptions = { folder: '.', watch: true };
  let folder: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const [name, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = (): string | undefined => {
      if (inline !== undefined) return inline;
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) return undefined;
      i++;
      return next;
    };
    switch (name) {
      case '--help':
      case '-h':
        return { kind: 'help' };
      case '--version':
        return { kind: 'version' };
      case '--no-watch':
        options.watch = false;
        break;
      case '--cache-dir':
      case '--workspace': {
        const given = value();
        if (!given) return { kind: 'error', message: `${name} needs a value` };
        if (name === '--cache-dir') options.cacheDir = given;
        else options.workspace = given;
        break;
      }
      default:
        if (arg.startsWith('-')) return { kind: 'error', message: `Unknown option ${arg}` };
        if (folder !== undefined) return { kind: 'error', message: `One folder only; got ${folder} and ${arg}` };
        folder = arg;
    }
  }
  if (folder !== undefined) options.folder = folder;
  return { kind: 'run', options };
}
