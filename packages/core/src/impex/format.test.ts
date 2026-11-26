import { describe, expect, it } from 'vitest';
import { DEFAULT_IMPEX_FORMAT, formatImpex, INTELLIJ_IMPEX_FORMAT, type ImpexFormatOptions } from './format';
import { parseImpex } from './parser';

function format(text: string, range?: { start: number; end: number }, options: Partial<ImpexFormatOptions> = {}): string {
  const doc = parseImpex(text);
  let result = text;
  for (const edit of formatImpex(doc, range, options).sort((a, b) => b.span.start - a.span.start)) {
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

  const block = 'INSERT_UPDATE   Product[batchmode=true];code[unique=true,lang=en];catalogVersion(catalog(id),version)[ unique = true ];owner(Principal.uid|AbstractOrder.code)\n;p1;Staged;x\n;product2;Online;y\n';

  it('aligns the rows only, or nothing', () => {
    expect(format('INSERT Warranty;code;years\n;a;1\n;bb;22\n', undefined, { alignment: 'values' })).toBe('INSERT Warranty; code; years\n; a ; 1\n; bb; 22\n');
    expect(format('INSERT Warranty;code;years\n;a;1\n;bb;22\n', undefined, { alignment: 'none' })).toBe('INSERT Warranty; code; years\n; a; 1\n; bb; 22\n');
  });

  it('puts spaces around the separators as asked, apart for header and values', () => {
    const options = { alignment: 'none' as const, spaceBeforeSemicolonInValues: true, spaceAfterSemicolonInHeader: false };
    expect(format('INSERT Warranty;code;years\n;a;1\n', undefined, options)).toBe('INSERT Warranty;code;years\n ; a ; 1\n');
  });

  it('spaces header cells as asked, leaving quoted text alone', () => {
    const header = (o: Partial<ImpexFormatOptions>) => format(block, undefined, { alignment: 'none', ...o }).split('\n')[0];
    expect(header({})).toBe('INSERT_UPDATE Product[batchmode=true]; code[unique=true,lang=en]; catalogVersion(catalog(id),version)[ unique = true ]; owner(Principal.uid|AbstractOrder.code)');
    expect(header({ afterCommaInParameters: 'space', afterCommaInModifiers: 'space', aroundEquals: 'none', aroundPipe: 'space', insideSquareBrackets: 'none' })).toBe(
      'INSERT_UPDATE Product[batchmode=true]; code[unique=true, lang=en]; catalogVersion(catalog(id), version)[unique=true]; owner(Principal.uid | AbstractOrder.code)',
    );
    expect(header({ insideParentheses: 'space', aroundEquals: 'space' })).toBe(
      'INSERT_UPDATE Product[batchmode = true]; code[unique = true,lang = en]; catalogVersion( catalog( id ),version )[ unique = true ]; owner( Principal.uid|AbstractOrder.code )',
    );
    expect(format("INSERT A;d[dateformat='dd.MM.yyyy, HH:mm']\n;x\n", undefined, { alignment: 'none', afterCommaInModifiers: 'space', aroundEquals: 'space' })).toBe(
      "INSERT A; d[dateformat = 'dd.MM.yyyy, HH:mm']\n; x\n",
    );
  });

  it('keeps as many blank lines in a row as asked, but not inside a value', () => {
    const text = 'INSERT A;c\n;x\n\n\n\n# next\nINSERT B;c\n;"one\n\n\n\ntwo"\n';
    expect(format(text, undefined, { maxBlankLines: 1, alignment: 'none' })).toBe('INSERT A; c\n; x\n\n# next\nINSERT B;c\n;"one\n\n\n\ntwo"\n');
    expect(format(text, undefined, { maxBlankLines: -1, alignment: 'none' })).toBe(text.replace('INSERT A;c\n;x', 'INSERT A; c\n; x'));
  });

  it('leaves the lines between formatter markers alone', () => {
    const text = '# @formatter:off\nINSERT A;c\n;x\n# @formatter:on\nINSERT B;c\n;y\n';
    expect(format(text)).toBe('# @formatter:off\nINSERT A;c\n;x\n# @formatter:on\nINSERT B; c\n        ; y\n');
    expect(format(text, undefined, { formatterMarkers: false })).toContain('INSERT A; c');
  });

  it('is stable with any combination of options', () => {
    const text = `${block}\n\n\n\n$lang=en\nUPDATE Warranty;code[unique=true];name[lang=$lang]\n;a;"x; y"\n`;
    const choices = ['keep', 'space', 'none'] as const;
    const combos: Partial<ImpexFormatOptions>[] = [DEFAULT_IMPEX_FORMAT, INTELLIJ_IMPEX_FORMAT];
    for (const alignment of ['headerAndValues', 'values', 'none'] as const) {
      for (const spacing of choices) {
        for (const flag of [true, false]) {
          combos.push({
            alignment,
            spaceBeforeSemicolonInHeader: flag,
            spaceAfterSemicolonInHeader: !flag,
            spaceBeforeSemicolonInValues: !flag,
            spaceAfterSemicolonInValues: flag,
            afterCommaInParameters: spacing,
            afterCommaInModifiers: spacing,
            aroundEquals: spacing,
            aroundPipe: spacing,
            insideParentheses: spacing,
            insideSquareBrackets: spacing,
            maxBlankLines: flag ? 1 : -1,
          });
        }
      }
    }
    for (const options of combos) {
      const once = format(text, undefined, options);
      expect(format(once, undefined, options), JSON.stringify(options)).toBe(once);
      // Values stay as they were.
      const values = (s: string) => parseImpex(s).blocks.flatMap((b) => b.rows.map((r) => r.fields.map((f) => f.value).join('|').replace(/\|+$/, '')));
      expect(values(once)).toEqual(values(text));
    }
  });
});
