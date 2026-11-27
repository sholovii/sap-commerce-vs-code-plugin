import type { ExtensionArea, HybrisLayout, ProjectModel } from '@vscode-hybris/core';
import { SERVER_NAME, type InitializationOptions, type ProjectSummary, type ServerInfo } from './protocol';

/** Validates the client's initialization options. Anything malformed is dropped. */
export function readInitializationOptions(raw: unknown): InitializationOptions {
  const layouts = isRecord(raw) && Array.isArray(raw.layouts) ? raw.layouts.filter(isLayout) : [];
  const options: InitializationOptions = { layouts };
  if (isRecord(raw) && typeof raw.storageDir === 'string') options.storageDir = raw.storageDir;
  if (isRecord(raw) && Array.isArray(raw.workspaceFolders)) {
    options.workspaceFolders = raw.workspaceFolders.filter((f): f is string => typeof f === 'string');
  }
  if (isRecord(raw) && isRecord(raw.checks)) options.checks = raw.checks;
  if (isRecord(raw) && isRecord(raw.impexFormat)) options.impexFormat = raw.impexFormat;
  if (isRecord(raw) && isRecord(raw.testEnvironment)) options.testEnvironment = raw.testEnvironment;
  return options;
}

export function summarizeProject(model: ProjectModel): ProjectSummary {
  const byArea: Record<ExtensionArea, number> = { platform: 0, modules: 0, custom: 0, other: 0 };
  for (const extension of model.extensions) byArea[extension.area]++;
  return {
    hybrisDir: model.layout.hybrisDir,
    platformInstalled: Boolean(model.layout.platformDir),
    extensionCount: model.extensions.length,
    byArea,
    availableCount: model.availableCount,
    problemCount: model.problems.length,
    durationMs: model.durationMs,
  };
}

export function createServerInfo(
  options: InitializationOptions,
  version: string,
  projects: readonly ProjectModel[],
): ServerInfo {
  return { name: SERVER_NAME, version, layouts: options.layouts, projects: projects.map(summarizeProject) };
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
