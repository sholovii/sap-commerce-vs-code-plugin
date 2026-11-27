import { describe, expect, it } from 'vitest';
import { DocumentCache } from './documentCache';

describe('DocumentCache', () => {
  const words = (text: string) => text.split(' ');
  const withFile = (text: string, file: string) => `${file}: ${text}`;

  it('parses a text once per parse, and again once the text changes or the document is forgotten', () => {
    const cache = new DocumentCache();
    const first = cache.get('file:///a', 'one two', '/a', words);
    expect(first).toEqual(['one', 'two']);
    expect(cache.get('file:///a', 'one two', '/a', words)).toBe(first);
    expect(cache.get('file:///a', 'one two', '/a', withFile)).toBe('/a: one two');
    expect(cache.get('file:///b', 'one two', '/b', words)).not.toBe(first);

    const changed = cache.get('file:///a', 'one two three', '/a', words);
    expect(changed).toEqual(['one', 'two', 'three']);
    expect(cache.get('file:///a', 'one two three', '/a', words)).toBe(changed);

    cache.forget('file:///a');
    expect(cache.get('file:///a', 'one two three', '/a', words)).not.toBe(changed);
  });
});
