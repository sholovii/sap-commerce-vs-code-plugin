// The problems published for a project as a whole: its configuration, and the items.xml,
// beans.xml, Backoffice (config and widgets), Spring, properties and localization checks, and the
// review against the base branch, by file.
import { checkSettingKey } from '@vscode-hybris/core';
import type { Diagnostic } from 'vscode-languageserver';
import type { CheckSettings } from './checkSettings';
import { backofficeDiagnosticsByFile } from './features/backoffice';
import { widgetDiagnosticsByFile } from './features/backofficeWidgets';
import { diagnosticsByFile } from './features/extensionConfig';
import { beansDiagnosticsByFile, itemsDiagnosticsByFile } from './features/itemsChecks';
import { localizationDiagnosticsByFile } from './features/localization';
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
    checks.applyByFile('backoffice', widgetDiagnosticsByFile(project)),
    checks.applyByFile('springXml', springDiagnosticsByFile(project)),
    checks.applyByFile('properties', propertiesDiagnosticsByFile(project)),
    checks.applyByFile('localization', localizationDiagnosticsByFile(project, isTurnedOn(checks, checkSettingKey('localization', 'missing-name')))),
    checks.applyByFile('typeSystemChanges', review?.diagnosticsByFile() ?? new Map()),
  ];
  for (const kind of kinds) {
    for (const [file, diagnostics] of kind) byFile.set(file, [...(byFile.get(file) ?? []), ...diagnostics]);
  }
  return byFile;
}

/** A check that is off by default and turned on: its setting names a severity. Its work isn't done otherwise. */
function isTurnedOn(checks: CheckSettings, key: string): boolean {
  const value = checks.value(key);
  return value !== undefined && value !== 'default' && value !== 'off';
}
