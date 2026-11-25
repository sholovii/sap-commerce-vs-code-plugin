// Messages shared by the extension and the language server. Types only, plus method names.
import type { HybrisLayout } from '@vscode-hybris/core';

export const SERVER_NAME = 'SAP Commerce Language Server';

/** Sent by the client in the `initialize` request. */
export interface InitializationOptions {
  layouts: HybrisLayout[];
}

/** Custom request: returns what the server knows about itself and the workspace. */
export const SERVER_INFO_METHOD = 'hybris/serverInfo';

export interface ServerInfo {
  name: string;
  version: string;
  layouts: HybrisLayout[];
}
