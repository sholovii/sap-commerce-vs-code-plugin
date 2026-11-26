import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { matchingPosition } = await import('./workingCopy');

describe('the place in the working copy', () => {
  const view = 'package a;\n\nimport x.Controller;\n\n@Controller\npublic class A {\n    @Autowired\n    private B b;\n}\n';

  it('is the same where the line is unchanged', () => {
    expect(matchingPosition(view, view, 4, 3)).toEqual({ line: 4, character: 3 });
  });

  it('is the nearest identical line where lines were added or removed, with its indentation', () => {
    const working = 'package a;\n\nimport x.Controller;\nimport y.Service;\n\n// New.\n@Controller\npublic class A {\n\t@Autowired\n\tprivate B b;\n}\n';
    expect(matchingPosition(view, working, 4, 3)).toEqual({ line: 6, character: 3 });
    // Four spaces in the view, a tab in the working copy.
    expect(matchingPosition(view, working, 6, 6)).toEqual({ line: 8, character: 3 });
  });

  it('is nowhere when the line changed, or for a blank line', () => {
    expect(matchingPosition(view, view.replace('@Controller', '@Service'), 4, 3)).toBeUndefined();
    expect(matchingPosition(view, view, 1, 0)).toBeUndefined();
    expect(matchingPosition(view, view, 99, 0)).toBeUndefined();
  });
});
