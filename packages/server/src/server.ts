// The entry of dist/server.js: the connection to VS Code (over IPC, from the client's arguments)
// and the server on it. Everything else is in createServer.ts, which tests drive in-process.
import { createConnection, ProposedFeatures } from 'vscode-languageserver/node';
import { createServer } from './createServer';

declare const __EXTENSION_VERSION__: string;

createServer(createConnection(ProposedFeatures.all), { version: __EXTENSION_VERSION__ });
