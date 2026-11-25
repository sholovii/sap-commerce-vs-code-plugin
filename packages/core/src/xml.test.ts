import { describe, expect, it } from 'vitest';
import { attribute, childElement, childElements, findAttribute, parseXml, type XmlRange } from './xml';

const slice = (text: string, range: XmlRange | undefined) => (range ? text.slice(range.start, range.end) : undefined);

describe('parseXml', () => {
  const text = [
    '<?xml version="1.0"?>',
    '<!-- ünïcødé 😀 before the root -->',
    '<items>',
    `  <itemtype code="Prödüct" extends='GenericItem' autocreate="true">`,
    '    <attribute qualifier="a&amp;b" type="java.lang.String"/>',
    '    <description>Some &lt;text&gt;</description>',
    '  </itemtype>',
    '</items>',
  ].join('\n');
  const { root } = parseXml(text);

  it('builds the element tree', () => {
    expect(root?.name).toBe('items');
    const itemtype = childElement(root!, 'itemtype')!;
    expect(itemtype.parent).toBe(root);
    expect(itemtype.children.map((c) => c.name)).toEqual(['attribute', 'description']);
  });

  it('reports element ranges as source offsets', () => {
    const itemtype = childElement(root!, 'itemtype')!;
    expect(slice(text, itemtype.startTagRange)).toBe(`<itemtype code="Prödüct" extends='GenericItem' autocreate="true">`);
    expect(slice(text, itemtype.range)).toMatch(/^<itemtype .*<\/itemtype>$/s);
    const self = childElement(itemtype, 'attribute')!;
    expect(slice(text, self.range)).toBe('<attribute qualifier="a&amp;b" type="java.lang.String"/>');
  });

  it('reports attribute and value ranges, with decoded values', () => {
    const itemtype = childElement(root!, 'itemtype')!;
    const code = findAttribute(itemtype, 'code')!;
    expect(code.value).toBe('Prödüct');
    expect(slice(text, code.range)).toBe('code="Prödüct"');
    expect(slice(text, code.valueRange)).toBe('Prödüct');
    expect(slice(text, findAttribute(itemtype, 'extends')?.valueRange)).toBe('GenericItem');

    const qualifier = findAttribute(childElement(itemtype, 'attribute')!, 'qualifier')!;
    expect(qualifier.value).toBe('a&b');
    expect(slice(text, qualifier.valueRange)).toBe('a&amp;b');
  });

  it('collects decoded text', () => {
    expect(childElement(childElement(root!, 'itemtype')!, 'description')?.text).toBe('Some <text>');
  });

  it('keeps going after errors in a half-edited file', () => {
    const broken = '<items>\n  <itemtype code="A" extends=>\n  <itemtype code="B"/>\n</items>';
    const doc = parseXml(broken);
    const codes: string[] = [];
    const visit = (e: NonNullable<typeof doc.root>) => {
      if (e.name === 'itemtype') codes.push(attribute(e, 'code') ?? '');
      e.children.forEach(visit);
    };
    visit(doc.root!);
    expect(codes).toEqual(['A', 'B']);
  });

  it('handles empty and non-XML input', () => {
    expect(parseXml('').root).toBeUndefined();
    expect(parseXml('just text').root).toBeUndefined();
  });

  it('finds children by name', () => {
    const { root: r } = parseXml('<a><b n="1"/><c/><b n="2"/></a>');
    expect(childElements(r!, 'b').map((b) => attribute(b, 'n'))).toEqual(['1', '2']);
  });
});
