// One tool call against the projects: the changed files taken in first, then the wait for what
// the tool needs read, then the answer. Errors of the tool are results the model reads, never
// exceptions that end the server.
import { answer, stageOf, toResult, type Args } from './answers';
import type { ToolResult } from './protocol';
import { ProjectGone, type ProjectHost } from './projectHost';

/** How often changes that come in while waiting are taken in before answering anyway. */
const ROUNDS = 5;

/** `receivedAt`: when the call came in (Date.now()), for how long it waited; the worker may have been busy reading when it came. */
export async function runTool(host: ProjectHost, name: string, args: Args, progress: (message: string) => void, receivedAt = Date.now()): Promise<ToolResult> {
  if (name === 'reload') return reload(host, progress);
  const stage = stageOf(name, args);
  for (let round = 0; ; round++) {
    const takenMs = performance.now();
    const taken = host.takeChanges();
    if (taken) host.log(`${name}: ${taken} changed files taken in, in ${Math.round(performance.now() - takenMs)} ms`);
    // Looked up each round: a reload makes new projects.
    const found = host.projectFor(typeof args.project === 'string' ? args.project : undefined);
    if ('problem' in found) return { isError: true, text: found.problem };
    const { project } = found;
    if (!host.isReady(project, stage)) progress("Reading the project; the answer follows when what it needs is read.");
    try {
      await host.ready(project, stage);
    } catch (error) {
      if (error instanceof ProjectGone) continue;
      return { isError: true, text: `The project couldn't be loaded: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (host.hasChanges && round < ROUNDS) continue;
    const notes = host.notes(project);
    const waited = Date.now() - receivedAt;
    if (waited > 1000) notes.push(`This answer waited ${(waited / 1000).toFixed(1)} s for the project to be read.`);
    return toResult({ host, project }, answer(name, { host, project }, args), notes);
  }
}

async function reload(host: ProjectHost, progress: (message: string) => void): Promise<ToolResult> {
  const started = performance.now();
  host.reloadAll();
  progress('Reading the project again.');
  const projects = host.workspace?.projects ?? [];
  const failed: string[] = [];
  for (const project of projects) {
    try {
      await host.ready(project, 'loaded');
    } catch (error) {
      if (!(error instanceof ProjectGone)) failed.push(`${host.relative(project.layout.hybrisDir)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (!projects.length) return { isError: true, text: 'No SAP Commerce installation in the project folder.' };
  const notes = [...(host.settingsProblem ? [host.settingsProblem] : []), ...(host.watchProblem ? [host.watchProblem] : []), 'The jars and the rest are read in the background; each tool waits for what it needs.'];
  if (failed.length) return { isError: true, text: `Reading the project again failed: ${failed.join('; ')}` };
  return { structured: { projects: projects.map((p) => host.relative(p.layout.hybrisDir)), notes, ms: Math.round(performance.now() - started) } };
}
