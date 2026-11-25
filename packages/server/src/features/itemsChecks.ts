// Problems of the custom extensions' items.xml files, for the Problems panel.
import { checkItems, dependencyChecker } from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import type { ProjectState } from '../workspace';

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };

export function itemsDiagnosticsByFile(project: ProjectState): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const problems = checkItems(project.types, {
    platformInstalled: Boolean(project.layout.platformDir),
    isOwn: (extension) => own.has(extension),
    requires: dependencyChecker(project.model),
  });
  const byFile = new Map<string, Diagnostic[]>();
  for (const p of problems) {
    const diagnostic: Diagnostic = { severity: SEVERITY[p.severity], range: p.location.range, message: p.message, source: 'SAP Commerce', code: p.code };
    byFile.set(p.location.file, [...(byFile.get(p.location.file) ?? []), diagnostic]);
  }
  return byFile;
}
