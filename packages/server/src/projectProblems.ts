// The problems published for a project as a whole: its configuration, and the items.xml,
// beans.xml, Backoffice, Spring and properties checks, and the review against the base branch, by file.
import type { Diagnostic } from 'vscode-languageserver';
import type { CheckSettings } from './checkSettings';
import { backofficeDiagnosticsByFile } from './features/backoffice';
import { diagnosticsByFile } from './features/extensionConfig';
import { beansDiagnosticsByFile, itemsDiagnosticsByFile } from './features/itemsChecks';
import { propertiesDiagnosticsByFile } from './features/properties';
import { springDiagnosticsByFile } from './features/springChecks';
import type { TypeSystemReview } from './typeSystemReview';
import type { OpenDocumentText, ProjectState } from './workspace';

export function projectProblemsByFile(project: ProjectState, checks: CheckSettings, openText: OpenDocumentText, review?: TypeSystemReview): Map<string, Diagnostic[]> {
  // Configuration problems and the items.xml checks, which can land in the same file; each kind
  // as its settings want it.
  const byFile = checks.applyByFile('configuration', diagnosticsByFile(project.model));
  const kinds = [
    checks.applyByFile('itemsXml', itemsDiagnosticsByFile(project)),
    checks.applyByFile('beansXml', beansDiagnosticsByFile(project)),
    checks.applyByFile('backoffice', backofficeDiagnosticsByFile(project, openText)),
    checks.applyByFile('springXml', springDiagnosticsByFile(project)),
    checks.applyByFile('properties', propertiesDiagnosticsByFile(project)),
    checks.applyByFile('typeSystemChanges', review?.diagnosticsByFile() ?? new Map()),
  ];
  for (const kind of kinds) {
    for (const [file, diagnostics] of kind) byFile.set(file, [...(byFile.get(file) ?? []), ...diagnostics]);
  }
  return byFile;
}
