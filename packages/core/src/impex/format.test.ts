import { describe, expect, it } from 'vitest';
import { formatImpex } from './format';
import { parseImpex } from './parser';

function format(text: string, range?: { start: number; end: number }): string {
  const doc = parseImpex(text);
  let result = text;
  for (const edit of formatImpex(doc, range).sort((a, b) => b.span.start - a.span.start)) {
    result = result.slice(0, edit.span.start) + edit.newText + result.slice(edit.span.end);
  }
  return result;
}

describe('formatImpex', () => {
  it('aligns the separators of a header and its rows', () => {
    const text = [
      '$lang=en',
      'INSERT_UPDATE Warranty;code[unique=true];name[lang=$lang];years',
      ';basic;Basic warranty;2',
      '  ;extended;"Extended; covers accidents";5;;;',
      '# a comment stays',
      ';x;;1',
    ].join('\n');
    expect(format(text)).toBe(
      [
        '$lang=en',
        'INSERT_UPDATE Warranty; code[unique=true]; name[lang=$lang]            ; years',
        '                      ; basic            ; Basic warranty              ; 2',
        '                      ; extended         ; "Extended; covers accidents"; 5',
        '# a comment stays',
        '                      ; x                ;                             ; 1',
      ].join('\n'),
    );
  });

  it('keeps empty columns', () => {
    expect(format('INSERT_UPDATE Attribute;;code[unique=true]\n;1;a\n')).toBe('INSERT_UPDATE Attribute;  ; code[unique=true]\n                       ; 1; a\n');
  });

  it('is stable', () => {
    const once = format('INSERT Warranty;code;years\n;a;1\n;bb;22\n');
    expect(format(once)).toBe(once);
    expect(formatImpex(parseImpex(once))).toEqual([]);
  });

  it('leaves blocks with multi-line values or headers alone', () => {
    const multiLine = 'INSERT Warranty;code;name\n;a;"one\ntwo"\n';
    expect(format(multiLine)).toBe(multiLine);
    const continued = 'INSERT Warranty;code;\\\nname\n;a;b\n';
    expect(format(continued)).toBe(continued);
  });

  it('formats only the blocks in the range', () => {
    const text = 'INSERT Warranty;code;years\n;a;1\n\nINSERT Product;code;name\n;p;n\n';
    expect(format(text, { start: text.indexOf('INSERT Product'), end: text.length })).toBe(
      'INSERT Warranty;code;years\n;a;1\n\nINSERT Product; code; name\n              ; p   ; n\n',
    );
  });
});
