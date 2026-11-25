import { discoverProject, type ProjectModel } from '@vscode-hybris/core';
import { createConnection, ProposedFeatures, type InitializeResult } from 'vscode-languageserver/node';
import { SERVER_INFO_METHOD, SERVER_NAME, type InitializationOptions, type ServerInfo } from './protocol';
import { createServerInfo, readInitializationOptions, summarizeProject } from './serverInfo';

declare const __EXTENSION_VERSION__: string;

const connection = createConnection(ProposedFeatures.all);
let options: InitializationOptions = { layouts: [] };
let resolveProjects: (projects: ProjectModel[]) => void = () => {};
const projects = new Promise<ProjectModel[]>((resolve) => (resolveProjects = resolve));

connection.onInitialize((params): InitializeResult => {
  options = readInitializationOptions(params.initializationOptions);
  connection.console.info(`${SERVER_NAME} ${__EXTENSION_VERSION__}: ${options.layouts.length} installation(s)`);
  return {
    capabilities: {},
    serverInfo: { name: SERVER_NAME, version: __EXTENSION_VERSION__ },
  };
});

connection.onInitialized(() => {
  const models = options.layouts.map((layout) => {
    const model = discoverProject(layout);
    logProject(model);
    return model;
  });
  resolveProjects(models);
});

connection.onRequest(SERVER_INFO_METHOD, async (): Promise<ServerInfo> =>
  createServerInfo(options, __EXTENSION_VERSION__, await projects),
);

connection.listen();

function logProject(model: ProjectModel): void {
  const s = summarizeProject(model);
  connection.console.info(
    `${s.hybrisDir}: ${s.extensionCount} extensions loaded (platform ${s.byArea.platform}, modules ${s.byArea.modules}, ` +
      `custom ${s.byArea.custom}, other ${s.byArea.other}) of ${s.availableCount} on disk, in ${s.durationMs} ms`,
  );
  for (const problem of model.problems) {
    const where = problem.file ? ` (${problem.file})` : '';
    connection.console.log(`  ${problem.severity}: ${problem.message}${where}`);
  }
}
