import { createConnection, ProposedFeatures, type InitializeResult } from 'vscode-languageserver/node';
import { SERVER_INFO_METHOD, SERVER_NAME, type InitializationOptions, type ServerInfo } from './protocol';
import { createServerInfo, readInitializationOptions } from './serverInfo';

declare const __EXTENSION_VERSION__: string;

const connection = createConnection(ProposedFeatures.all);
let options: InitializationOptions = { layouts: [] };

connection.onInitialize((params): InitializeResult => {
  options = readInitializationOptions(params.initializationOptions);
  connection.console.info(`${SERVER_NAME} ${__EXTENSION_VERSION__}: ${options.layouts.length} installation(s)`);
  return {
    capabilities: {},
    serverInfo: { name: SERVER_NAME, version: __EXTENSION_VERSION__ },
  };
});

connection.onRequest(SERVER_INFO_METHOD, (): ServerInfo => createServerInfo(options, __EXTENSION_VERSION__));

connection.listen();
