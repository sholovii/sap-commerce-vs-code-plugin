import { describe, expect, it } from 'vitest';
import { LineIndex } from './text';

/** The line starts as LineIndex finds them in a text with \r: by looking at every character. */
function lineStartsByCharacter(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    } else if (c === 10) starts.push(i + 1);
  }
  return starts;
}

describe('LineIndex', () => {
  it('finds the same lines with \\n only as with \\r\\n, \\r and both mixed', () => {
    const texts = ['', 'a', '\n', 'a\n', '\n\n', 'ab\ncd\n\nef', 'a\r\nb', 'a\rb', '\r\n\r\n', 'a\r\n\r\nb\nc\rd', 'x\n\r\ny\r', 'ä\n😀\nz'];
    for (const text of texts) {
      const index = new LineIndex(text);
      const starts = lineStartsByCharacter(text);
      for (let offset = 0; offset <= text.length + 1; offset++) {
        const clamped = Math.min(offset, text.length);
        const line = starts.filter((s) => s <= clamped).length - 1;
        expect(index.positionAt(offset), JSON.stringify({ text, offset })).toEqual({ line, character: clamped - starts[line]! });
      }
      for (let line = 0; line < starts.length + 1; line++) {
        expect(index.offsetAt({ line, character: 1 })).toBe(line < starts.length ? Math.min(starts[line]! + 1, starts[line + 1] ?? text.length) : text.length);
      }
    }
  });
});
