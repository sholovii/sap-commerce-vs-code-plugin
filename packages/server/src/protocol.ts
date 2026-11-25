// Messages shared by the extension and the language server. Types only, plus method names.
import type { ExtensionArea, HybrisLayout } from '@vscode-hybris/core';

export const SERVER_NAME = 'SAP Commerce Language Server';

/** Sent by the client in the `initialize` request. */
export interface InitializationOptions {
  layouts: HybrisLayout[];
}

/** What the server found for one installation. */
export interface ProjectSummary {
  hybrisDir: string;
  platformInstalled: boolean;
  /** Loaded extensions. */
  extensionCount: number;
  byArea: Record<ExtensionArea, number>;
  /** Extensions found on disk, loaded or not. */
  availableCount: number;
  problemCount: number;
  durationMs: number;
}

/** Custom request: returns what the server knows about itself and the workspace. */
export const SERVER_INFO_METHOD = 'hybris/serverInfo';

export interface ServerInfo {
  name: string;
  version: string;
  layouts: HybrisLayout[];
  projects: ProjectSummary[];
}
