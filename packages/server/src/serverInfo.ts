import type { HybrisLayout } from '@vscode-hybris/core';
import { SERVER_NAME, type InitializationOptions, type ServerInfo } from './protocol';

/** Validates the client's initialization options. Anything malformed is dropped. */
export function readInitializationOptions(raw: unknown): InitializationOptions {
  const layouts = isRecord(raw) && Array.isArray(raw.layouts) ? raw.layouts.filter(isLayout) : [];
  return { layouts };
}

export function createServerInfo(options: InitializationOptions, version: string): ServerInfo {
  return { name: SERVER_NAME, version, layouts: options.layouts };
}

function isLayout(value: unknown): value is HybrisLayout {
  return (
    isRecord(value) &&
    typeof value.hybrisDir === 'string' &&
    typeof value.binDir === 'string' &&
    typeof value.customDir === 'string' &&
    typeof value.configDir === 'string'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
