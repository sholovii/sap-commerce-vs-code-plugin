import { describe, expect, it } from 'vitest';
import type { Diagnostic } from 'vscode-languageserver';
import { ProblemHub } from './problemHub';

const problem = (message: string): Diagnostic => ({ message, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } });
const messages = (diagnostics: Diagnostic[]) => diagnostics.map((d) => d.message as string);

function hub() {
  const sent: [string, string[]][] = [];
  const problems = new ProblemHub({
    sources: ['project', 'open', 'saved'] as const,
    hides: { open: ['saved'] },
    send: (uri, diagnostics) => sent.push([uri, messages(diagnostics)]),
  });
  return { problems, sent };
}

describe('ProblemHub', () => {
  it('keeps the problems of two sources on one file, in the order of the sources', () => {
    const { problems, sent } = hub();
    problems.set('saved', 'a', [problem('saved')]);
    problems.set('project', 'a', [problem('project')]);
    expect(sent).toEqual([
      ['a', ['saved']],
      ['a', ['project', 'saved']],
    ]);
  });

  it('clearing one source leaves the other', () => {
    const { problems, sent } = hub();
    problems.set('project', 'a', [problem('project')]);
    problems.set('saved', 'a', [problem('saved')]);
    problems.clear('project', 'a');
    expect(sent.at(-1)).toEqual(['a', ['saved']]);
    // Clearing what a source never set sends nothing.
    sent.length = 0;
    problems.clear('open', 'a');
    problems.clear('project', 'b');
    expect(sent).toEqual([]);
  });

  it('sends nothing when the content is the same', () => {
    const { problems, sent } = hub();
    problems.set('project', 'a', [problem('one')]);
    problems.set('project', 'a', [problem('one')]);
    problems.replaceAll('project', new Map([['a', [problem('one')]]]));
    expect(sent).toEqual([['a', ['one']]]);
  });

  it('sends a file that loses all its problems once, empty', () => {
    const { problems, sent } = hub();
    problems.set('open', 'a', [problem('one')]);
    problems.set('open', 'a', []);
    problems.clear('open', 'a');
    problems.replaceAll('project', new Map([['a', []]]));
    expect(sent).toEqual([
      ['a', ['one']],
      ['a', []],
    ]);
  });

  it('replacing all of a source clears the files it no longer names, and only its own problems there', () => {
    const { problems, sent } = hub();
    problems.replaceAll('project', new Map([['a', [problem('a')]], ['b', [problem('b')]]]));
    problems.set('saved', 'b', [problem('saved b')]);
    sent.length = 0;
    problems.replaceAll('project', new Map([['a', [problem('a')]]]));
    expect(sent).toEqual([['b', ['saved b']]]);
    problems.replaceAll('project', new Map());
    expect(sent.at(-1)).toEqual(['a', []]);
  });

  it('sends nothing for a file it never sent problems for', () => {
    const { problems, sent } = hub();
    problems.set('open', 'a', []);
    problems.replaceAll('project', new Map([['b', []]]));
    problems.clear('open', 'a');
    expect(sent).toEqual([]);
  });

  it("hides a source while the one that hides it has an entry, even an empty one, and brings it back once that's cleared", () => {
    const { problems, sent } = hub();
    problems.set('saved', 'a', [problem('on disk')]);
    problems.set('open', 'a', []);
    expect(sent.at(-1)).toEqual(['a', []]);
    problems.set('open', 'a', [problem('in the editor')]);
    expect(sent.at(-1)).toEqual(['a', ['in the editor']]);
    // Saved problems change while the file is open: nothing to send.
    sent.length = 0;
    problems.set('saved', 'a', [problem('saved again')]);
    expect(sent).toEqual([]);
    problems.clear('open', 'a');
    expect(sent).toEqual([['a', ['saved again']]]);
  });

  it('tells whether a source has an entry for a file, and which files it has', () => {
    const { problems } = hub();
    problems.set('saved', 'a', []);
    expect(problems.has('saved', 'a')).toBe(true);
    expect(problems.has('open', 'a')).toBe(false);
    expect(problems.files('saved')).toEqual(['a']);
  });
});
