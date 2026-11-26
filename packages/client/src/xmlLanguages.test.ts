import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { associationMatches, closingForEndTag, closingForStartTag } = await import('./xmlLanguages');

describe('our XML languages', () => {
  it('close the start tag just typed, but not a self-closing or already closed one', () => {
    const text = '<items>\n  <itemtype code="A" autocreate="true">';
    expect(closingForStartTag(text, text.length)).toBe('</itemtype>');
    expect(closingForStartTag('<a x="1>2"/>', 12)).toBeUndefined();
    expect(closingForStartTag('<a></a>', 3)).toBeUndefined();
    expect(closingForStartTag('<!-- x -->', 10)).toBeUndefined();
  });

  it('finish `</` with the innermost element left open, skipping comments and closed ones', () => {
    const text = '<items>\n  <itemtypes>\n    <itemtype code="A"><attribute qualifier="x"/></itemtype>\n    <!-- <deployment> -->\n  </';
    expect(closingForEndTag(text, text.length)).toBe('itemtypes>');
    expect(closingForEndTag('<a>x', 4)).toBeUndefined();
  });

  it('read files.associations globs as VS Code does', () => {
    expect(associationMatches('*-process.xml', '/p/order-process.xml')).toBe(true);
    expect(associationMatches('**/processes/*.xml', '/p/core/resources/processes/a.xml')).toBe(true);
    expect(associationMatches('processes/*.xml', '/p/core/resources/processes/a.xml')).toBe(true);
    expect(associationMatches('*.impex', '/p/order-process.xml')).toBe(false);
  });
});
