// Quick fixes for the common problems: an unknown type, attribute, enum value, macro, process
// node or bean gets the closest known names; an unknown class in Spring XML the classes of the
// same simple name; a `$START_USERRIGHTS` without its end gets one.
// Candidates come from the project and the document; the problem's own message names the type
// it looked in (these are this extension's messages, kept in step by the tests).
import { LineIndex, parseImpex, parseProcessXml } from '@vscode-hybris/core';
import { CodeActionKind, type CodeAction, type Diagnostic } from 'vscode-languageserver';
import type { ProjectState } from '../workspace';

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
    if (name === word) continue;
    const score = distance(word, name);
    if (score <= limit) scored.push({ name, score });
  }
  return scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, count).map((s) => s.name);
}

/** The known names a problem's word could have meant. */
function candidatesFor(project: ProjectState | undefined, text: string, diagnostic: Diagnostic): string[] {
  const message = typeof diagnostic.message === 'string' ? diagnostic.message : diagnostic.message.value;
  if (/^Unknown type "/.test(message)) return project ? project.types.all().map((t) => t.code) : [];
  const owner = /isn't an attribute of (\w+) or its supertypes/.exec(message)?.[1];
  if (owner) return project ? project.types.attributesOf(owner).map((a) => a.attribute.qualifier) : [];
  const enumCode = /isn't a value of (\w+)$/.exec(message)?.[1];
  if (enumCode) return project?.types.get(enumCode)?.enumValues.map((v) => v.code) ?? [];
  if (/^Macro \$\S+ isn't defined/.test(message)) return parseImpex(text).macros.map((m) => `$${m.name}`);
  if (/^No node "/.test(message)) return parseProcessXml(text)?.nodes.map((n) => n.id.value) ?? [];
  if (/^No Spring bean or alias "/.test(message) || /^"[^"]+" is in the .*, but not in the /.test(message)) {
    // A Spring file's problem names the context; a business process's is the core context.
    const context = (diagnostic.data as { context?: unknown } | undefined)?.context;
    return project ? project.spring.namesIn(typeof context === 'string' ? context : 'core') : [];
  }
  return [];
}

export function quickFixes(project: ProjectState | undefined, uri: string, text: string, diagnostic: Diagnostic): CodeAction[] {
  const lines = new LineIndex(text);
  const message = typeof diagnostic.message === 'string' ? diagnostic.message : diagnostic.message.value;
  if (message.startsWith('$START_USERRIGHTS has no $END_USERRIGHTS')) {
    // Where the rights end: the first blank line after them, else the end of the file.
    const after = lines.offsetAt(diagnostic.range.end);
    const blank = /\r?\n[ \t]*\r?\n/.exec(text.slice(after));
    const at = blank ? after + blank.index + blank[0].indexOf('\n') + 1 : text.length;
    const newText = blank ? '$END_USERRIGHTS\n' : `${text.endsWith('\n') ? '' : '\n'}$END_USERRIGHTS\n`;
    const position = lines.positionAt(at);
    return [{ title: 'Add $END_USERRIGHTS', kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], isPreferred: true, edit: { changes: { [uri]: [{ range: { start: position, end: position }, newText }] } } }];
  }
  // Replacements the check found itself (a class that moved package).
  const replacements = (diagnostic.data as { replacements?: unknown } | undefined)?.replacements;
  if (Array.isArray(replacements)) {
    return replacements
      .filter((r): r is string => typeof r === 'string')
      .map((name, i) => ({ title: `Change to "${name}"`, kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], isPreferred: i === 0 && replacements.length === 1, edit: { changes: { [uri]: [{ range: diagnostic.range, newText: name }] } } }));
  }
  const word = text.slice(lines.offsetAt(diagnostic.range.start), lines.offsetAt(diagnostic.range.end));
  if (!word) return [];
  return closest(word, candidatesFor(project, text, diagnostic)).map((name, i) => ({
    title: `Change to "${name}"`,
    kind: CodeActionKind.QuickFix,
    diagnostics: [diagnostic],
    isPreferred: i === 0,
    edit: { changes: { [uri]: [{ range: diagnostic.range, newText: name }] } },
  }));
}
