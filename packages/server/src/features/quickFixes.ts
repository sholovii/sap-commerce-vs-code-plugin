// Quick fixes for the common problems: an unknown type, attribute, enum value, macro, process
// node or bean gets the closest known names; an unknown class in Spring XML or ImpEx the classes
// of the same simple name; a `$START_USERRIGHTS` without its end gets one.
// A fix is found by the kind of check (the entry of the file's kind, which lists its fixes beside
// its checks) and the problem's code; what it needs that the document doesn't tell (the type
// whose attributes, the enum, the Spring context) is in the problem's data, set by the check.
import { LineIndex, problemData, type CheckKind, type ProblemData } from '@vscode-hybris/core';
import { CodeActionKind, type CodeAction, type Diagnostic } from 'vscode-languageserver';
import type { ProjectState } from '../workspace';

/** The document a fix is for, in its project. */
export interface FixHere {
  project: ProjectState;
  uri: string;
  text: string;
}

/** The fixes for one problem, with what the check put in its data. */
export type Fix = (here: FixHere, diagnostic: Diagnostic, data: ProblemData) => CodeAction[];

/** A kind of file's quick fixes: for the problems of its kind of check, by their code. */
export interface QuickFixes<Code extends string = string> {
  checks: CheckKind;
  byCode: Partial<Record<Code, Fix>>;
}

/** The fixes for a problem of a document whose kind has `fixes`. */
export function quickFixes(fixes: QuickFixes | undefined, here: FixHere, diagnostic: Diagnostic): CodeAction[] {
  const code = typeof diagnostic.code === 'string' ? diagnostic.code : undefined;
  const fix = code === undefined ? undefined : fixes?.byCode[code];
  return fix ? fix(here, diagnostic, problemData(diagnostic.data)) : [];
}

/** Edit distance ignoring case, where two swapped neighbours count as one edit (optimal string alignment). */
export function distance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const d: number[][] = Array.from({ length: x.length + 1 }, (_v, i) => [i, ...Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0]![j] = j;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[x.length]![y.length]!;
}

/** Up to `count` names close to `word`: a few edits away for its length, closest first. */
export function closest(word: string, candidates: Iterable<string>, count = 3): string[] {
  const limit = Math.max(1, Math.floor(word.length / 3));
  const scored: { name: string; score: number }[] = [];
  for (const name of new Set(candidates)) {
    // The distance is at least the difference in length: most names are skipped without it.
    if (name === word || Math.abs(name.length - word.length) > limit) continue;
    const score = distance(word, name);
    if (score <= limit) scored.push({ name, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, count).map((s) => s.name);
}

/** "Change to" each name, replacing the problem's range. */
export function changeTo(here: FixHere, diagnostic: Diagnostic, names: string[], preferred: (i: number) => boolean): CodeAction[] {
  return names.map((name, i) => ({
    title: `Change to "${name}"`,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diagnostic],
    isPreferred: preferred(i),
    edit: { changes: { [here.uri]: [{ range: diagnostic.range, newText: name }] } },
  }));
}

/** The names closest to the problem's word (the text of its range), the closest preferred. */
export function closestNames(here: FixHere, diagnostic: Diagnostic, candidates: () => Iterable<string>): CodeAction[] {
  const lines = new LineIndex(here.text);
  const word = here.text.slice(lines.offsetAt(diagnostic.range.start), lines.offsetAt(diagnostic.range.end));
  if (!word) return [];
  return changeTo(here, diagnostic, closest(word, candidates()), (i) => i === 0);
}

/** An unknown type: the types of the project. */
export const typeFix: Fix = (here, diagnostic) => closestNames(here, diagnostic, () => here.project.types.all().map((t) => t.code));

/** An unknown attribute: those of the type it was looked up in and its supertypes. */
export const attributeFix: Fix = (here, diagnostic, { owner }) =>
  owner ? closestNames(here, diagnostic, () => here.project.types.attributesOf(owner).map((a) => a.attribute.qualifier)) : [];

/** An unknown class: the classes of the same simple name the check found (a class that moved package); one alone is the fix. */
export const classFix: Fix = (here, diagnostic, { replacements }) => (replacements ? changeTo(here, diagnostic, replacements, (i) => i === 0 && replacements.length === 1) : []);

/** An unknown Spring bean: the names of the context it was looked up in. */
export const beanFix: Fix = (here, diagnostic, { context }) => (context ? closestNames(here, diagnostic, () => here.project.spring.namesIn(context)) : []);
