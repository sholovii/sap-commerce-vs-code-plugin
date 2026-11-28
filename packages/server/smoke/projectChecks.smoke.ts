// The project-wide checks (hybris.checks.scope: customExtensions) on HYBRIS_SMOKE_PROJECT (or
// the shop fixture): how many files, problems by kind, and how long checking them all takes, in
// RUNS runs (3 by default): the first run lists the Groovy files (later ones reuse the list), and
// each run says what the Groovy files took.
import path from 'node:path';
import { findLayoutsInFolder, isProcessDefinition, parseFlexibleSearch, parseImpex, parseProcessXml, readText } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import type { Diagnostic } from 'vscode-languageserver';
import { fxsDiagnostics } from '../src/features/flexibleSearch';
import { groovyQueriesIn, javaQueryDiagnostics } from '../src/features/javaQueries';
import { impexDiagnostics } from '../src/features/impex';
import { processDiagnostics } from '../src/features/processXml';
import { projectCheckFiles } from '../src/projectChecks';
import { toUri } from '../src/lsp';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

describe(`Project-wide checks on ${project}`, () => {
  it('checks every own ImpEx, query, process and Groovy file', () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      for (let run = 1; run <= Number(process.env.RUNS ?? 3); run++) {
        const started = performance.now();
        const files = projectCheckFiles(p);
        const listMs = Math.round(performance.now() - started);
        const byKind = new Map<string, { files: number; problems: number; ms: number }>();
        for (const file of files) {
          const fileStarted = performance.now();
          const text = readText(file);
          const lower = file.toLowerCase();
          let kind = 'process';
          let diagnostics: Diagnostic[] = [];
          if (lower.endsWith('.impex')) [kind, diagnostics] = ['impex', impexDiagnostics(p, parseImpex(text))];
          else if (/\.(fxs|flexsearch|pgq)$/.test(lower)) [kind, diagnostics] = ['query', fxsDiagnostics(p, parseFlexibleSearch(text), lower.endsWith('.pgq') ? 'polyglot' : 'flexibleSearch')];
          else if (lower.endsWith('.groovy')) [kind, diagnostics] = ['groovy', javaQueryDiagnostics(p, groovyQueriesIn(text).of(p.types), text, 'groovy')];
          else if (isProcessDefinition(text)) diagnostics = processDiagnostics({ project: p, uri: toUri(file), file, text, definition: parseProcessXml(text)! });
          const entry = byKind.get(kind) ?? { files: 0, problems: 0, ms: 0 };
          entry.files++;
          entry.problems += diagnostics.length;
          entry.ms += performance.now() - fileStarted;
          byKind.set(kind, entry);
        }
        console.log(
          `\nProject-wide checks on ${p.layout.hybrisDir}, run ${run}: ${files.length} files listed in ${listMs} ms, checked in ${Math.round(performance.now() - started)} ms; ` +
            [...byKind].map(([k, v]) => `${k} ${v.files} files, ${v.problems} problems, ${Math.round(v.ms)} ms`).join('; ') + '\n',
        );
      }
    }
  });
});
