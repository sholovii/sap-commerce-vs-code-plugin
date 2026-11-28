// The problems published for a project as a whole: its configuration, and the items.xml,
// beans.xml, Backoffice (config and widgets), Spring, properties and localization checks, and the
// review against the base branch, by file.
import { checkSettingKey, type CheckKind } from '@vscode-hybris/core';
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
  const byFile = new Map<string, Diagnostic[]>();
  for (const [, kind] of projectProblemsByKind(project, checks, openText, review)) {
    for (const [file, diagnostics] of kind) byFile.set(file, [...(byFile.get(file) ?? []), ...diagnostics]);
  }
  return byFile;
}

/**
 * The same, by the kind of check that found them (in the order they're listed within a file):
 * for the command line, which names each problem's kind. Each kind as its settings want it.
 */
export function projectProblemsByKind(project: ProjectState, checks: CheckSettings, openText: OpenDocumentText, review?: TypeSystemReview): [CheckKind, Map<string, Diagnostic[]>][] {
  // Configuration problems and the items.xml checks can land in the same file.
  const kinds: [CheckKind, Map<string, Diagnostic[]>][] = [
    ['configuration', diagnosticsByFile(project.model)],
    ['itemsXml', itemsDiagnosticsByFile(project)],
    ['beansXml', beansDiagnosticsByFile(project)],
    ['backoffice', backofficeDiagnosticsByFile(project, openText)],
    ['backoffice', widgetDiagnosticsByFile(project)],
    ['springXml', springDiagnosticsByFile(project)],
    ['properties', propertiesDiagnosticsByFile(project)],
    ['localization', localizationDiagnosticsByFile(project, checksMissingNames(checks))],
    ['typeSystemChanges', review?.diagnosticsByFile() ?? new Map()],
  ];
  return kinds.map(([kind, byFile]) => [kind, checks.applyByFile(kind, byFile)]);
}

/** Whether the localization check of names that no file gives runs: only it needs every localization file read (LocalizationFiles.warmed). */
export function checksMissingNames(checks: CheckSettings): boolean {
  return isTurnedOn(checks, checkSettingKey('localization', 'missing-name'));
}

/** A check that is off by default and turned on: its setting names a severity. Its work isn't done otherwise. */
function isTurnedOn(checks: CheckSettings, key: string): boolean {
  const value = checks.value(key);
  return value !== undefined && value !== 'default' && value !== 'off';
}
