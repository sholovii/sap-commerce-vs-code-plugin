// Problems of the custom extensions' items.xml and beans.xml files, for the Problems panel.
import { checkBeans, checkItems, dependencyChecker, isSapExtension, type ItemsProblemCode, type Location } from '@vscode-hybris/core';
import { DiagnosticSeverity, type Diagnostic } from 'vscode-languageserver';
import type { ProjectState } from '../workspace';
import { typeFix, type QuickFixes } from './quickFixes';

const SEVERITY = { error: DiagnosticSeverity.Error, warning: DiagnosticSeverity.Warning, info: DiagnosticSeverity.Information, hint: DiagnosticSeverity.Hint };

export function itemsDiagnosticsByFile(project: ProjectState): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const sap = new Set(project.model.extensions.filter(isSapExtension).map((e) => e.name));
  const problems = checkItems(project.types, {
    platformInstalled: Boolean(project.layout.platformDir),
    isOwn: (extension) => own.has(extension),
    requires: dependencyChecker(project.model),
    isSap: (extension) => sap.has(extension),
  });
  return byFile(problems);
}

export const itemsFixes: QuickFixes<ItemsProblemCode> = { checks: 'itemsXml', byCode: { 'unknown-type': typeFix } };

export function beansDiagnosticsByFile(project: ProjectState): Map<string, Diagnostic[]> {
  const own = new Set(project.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
  const problems = checkBeans(project.beans, {
    isOwn: (extension) => own.has(extension),
    platformInstalled: Boolean(project.layout.platformDir),
    classExists: (className) => Boolean(project.java.find(className)),
  });
  return byFile(problems);
}

function byFile(problems: { severity: keyof typeof SEVERITY; code: string; message: string; location: Location }[]): Map<string, Diagnostic[]> {
  const result = new Map<string, Diagnostic[]>();
  for (const p of problems) {
    const diagnostic: Diagnostic = { severity: SEVERITY[p.severity], range: p.location.range, message: p.message, source: 'SAP Commerce', code: p.code };
    result.set(p.location.file, [...(result.get(p.location.file) ?? []), diagnostic]);
  }
  return result;
}
