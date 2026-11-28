import { describe, expect, it } from 'vitest';
import { editImpexColumn, impexCellAt, type ImpexColumnCommand } from './columns';
import { formatImpex, INTELLIJ_IMPEX_FORMAT, type ImpexFormatOptions } from './format';
import { parseImpex } from './parser';

/** The text after `command` with the cursor in `needle` (`inside` characters in), and where the cursor lands; or the reason it's refused. */
function run(text: string, needle: string, command: ImpexColumnCommand, options: Partial<ImpexFormatOptions> = {}, inside = 1): { text: string; at: string; cursor: number } | string {
  const offset = text.indexOf(needle);
  if (offset < 0) throw new Error(`${needle} not found`);
  const result = editImpexColumn(parseImpex(text), offset + inside, command, options);
  if ('refused' in result) return result.refused;
  let out = text;
  for (const edit of [...result.edits].sort((a, b) => b.span.start - a.span.start)) out = out.slice(0, edit.span.start) + edit.newText + out.slice(edit.span.end);
  return { text: out, at: out.slice(result.cursor, result.cursor + 8).split('\n')[0]!, cursor: result.cursor };
}

function textOf(result: ReturnType<typeof run>): string {
  if (typeof result === 'string') throw new Error(`Refused: ${result}`);
  return result.text;
}

function format(text: string, options: Partial<ImpexFormatOptions> = {}): string {
  let out = text;
  for (const edit of formatImpex(parseImpex(text), undefined, options).sort((a, b) => b.span.start - a.span.start)) out = out.slice(0, edit.span.start) + edit.newText + out.slice(edit.span.end);
  return out;
}

const lines = (...l: string[]) => l.join('\n');

describe('impexCellAt', () => {
  const text = lines('INSERT_UPDATE Warranty;code[unique=true];name;years', ';basic;"Basic; plain";2', '  ;extended', '# done');

  it('finds the header cell, a row field and the column above it', () => {
    const doc = parseImpex(text);
    expect(impexCellAt(doc, text.indexOf('name'))?.column?.text).toBe('name');
    const value = impexCellAt(doc, text.indexOf('plain'));
    expect([value?.index, value?.column?.text, value?.field?.value]).toEqual([2, 'name', 'Basic; plain']);
    expect(impexCellAt(doc, text.indexOf(';2') + 1)?.column?.text).toBe('years');
    // At a ; the cell before it; in the indentation the subtype field.
    expect(impexCellAt(doc, text.indexOf(';basic'))?.index).toBe(0);
    expect(impexCellAt(doc, text.indexOf('  ;extended'))?.index).toBe(0);
    expect(impexCellAt(doc, text.indexOf('# done'))).toBeUndefined();
  });
});

describe('editImpexColumn', () => {
  const table = lines('INSERT_UPDATE Warranty;code[unique=true];name;years', ';basic;Basic;2', ';extended;Extended;5');

  it('moves a column right and left, values with their header, the cursor with the column', () => {
    const right = run(table, 'name', 'moveRight');
    expect(right).toMatchObject({ text: lines('INSERT_UPDATE Warranty;code[unique=true];years;name', ';basic;2;Basic', ';extended;5;Extended'), at: 'name' });
    expect(run(textOf(right), 'name', 'moveLeft')).toMatchObject({ text: table, at: 'name;yea' });
    expect(textOf(run(table, 'Extended', 'moveLeft'))).toBe(lines('INSERT_UPDATE Warranty;name;code[unique=true];years', ';Basic;basic;2', ';Extended;extended;5'));
  });

  it('inserts an empty column after the cursor, and removes one', () => {
    const inserted = run(table, 'code', 'insert');
    expect(inserted).toMatchObject({ text: lines('INSERT_UPDATE Warranty;code[unique=true];;name;years', ';basic;;Basic;2', ';extended;;Extended;5'), at: ';name;ye' });
    expect(textOf(run(textOf(inserted), ';;name', 'remove'))).toBe(table);
    // On the mode and type: as the first column.
    expect(textOf(run(table, 'Warranty', 'insert'))).toBe(lines('INSERT_UPDATE Warranty;;code[unique=true];name;years', ';;basic;Basic;2', ';;extended;Extended;5'));
    expect(textOf(run(table, 'Basic', 'remove'))).toBe(lines('INSERT_UPDATE Warranty;code[unique=true];years', ';basic;2', ';extended;5'));
    // After the last column: the header only, since no row has a value there.
    expect(run(table, 'years', 'insert')).toMatchObject({ text: lines('INSERT_UPDATE Warranty;code[unique=true];name;years;', ';basic;Basic;2', ';extended;Extended;5'), at: '' });
    expect(textOf(run(textOf(run(table, 'years', 'insert')), 'years;', 'remove', {}, 6))).toBe(table);
  });

  it('keeps quoted values whole: a ; inside, a value over several lines, a quote doubled', () => {
    const text = lines('INSERT Warranty;code;name;years', ';a;"one; two";1', ';b;"first line', 'second ""line""";2');
    const moved = textOf(run(text, 'name', 'moveRight'));
    expect(moved).toBe(lines('INSERT Warranty;code;years;name', ';a;1;"one; two"', ';b;2;"first line', 'second ""line"""'));
    expect(parseImpex(moved).blocks[0]!.rows[1]!.fields[3]!.value).toBe('first line\nsecond "line"');
    expect(textOf(run(moved, 'name', 'moveLeft'))).toBe(text);
  });

  it('adds empty fields to a short row where a value moves past its end, and drops them again', () => {
    const text = lines('INSERT Warranty;code;name;years;product', ';a;Alpha', ';b', ';c;Gamma;3;;;');
    const moved = textOf(run(text, 'name', 'moveRight'));
    expect(moved).toBe(lines('INSERT Warranty;code;years;name;product', ';a;;Alpha', ';b', ';c;3;Gamma;;;'));
    expect(textOf(run(moved, 'name', 'moveLeft'))).toBe(text);
    // A row too short for the column isn't changed.
    expect(textOf(run(text, 'years', 'moveRight'))).toBe(lines('INSERT Warranty;code;name;product;years', ';a;Alpha', ';b', ';c;Gamma;;3;;;'));
  });

  it('moves the values past the header along when inserting or removing, but not at them', () => {
    const text = lines('INSERT Warranty;code;name', ';a;Alpha;extra');
    expect(textOf(run(text, 'code', 'insert'))).toBe(lines('INSERT Warranty;code;;name', ';a;;Alpha;extra'));
    expect(textOf(run(text, 'code', 'remove'))).toBe(lines('INSERT Warranty;name', ';Alpha;extra'));
    expect(run(text, 'extra', 'remove')).toBe('This value has no column in the header (it has 2); nothing was changed.');
  });

  it('keeps macros, comments, script lines and the spaces around values as they are', () => {
    const text = lines('$cv=catalogVersion(catalog(id),version)', 'INSERT Product;code ;$cv; name', '# a comment', ';p1 ; $online ; One', '#% impex.info("x;y");', ';p2;$staged;Two');
    expect(textOf(run(text, ';$cv;', 'moveLeft', {}, 2))).toBe(lines('$cv=catalogVersion(catalog(id),version)', 'INSERT Product;$cv;code ; name', '# a comment', '; $online ;p1 ; One', '#% impex.info("x;y");', ';$staged;p2;Two'));
  });

  it('leaves a formatted block formatted, with the options it was formatted with', () => {
    for (const options of [{}, INTELLIJ_IMPEX_FORMAT, { alignment: 'values' as const, spaceAfterSemicolonInValues: false }]) {
      const formatted = format(lines('INSERT_UPDATE Warranty;code[unique=true];name[lang=en];years', ';basic;Basic warranty;2', ';extended;Extended;5', ''), options);
      for (const [needle, command] of [
        ['name', 'moveRight'],
        ['name', 'moveLeft'],
        ['code', 'insert'],
        ['name', 'remove'],
      ] as const) {
        const after = textOf(run(formatted, needle, command, options));
        expect(format(after, options), `${command} ${needle} ${JSON.stringify(options)}`).toBe(after);
      }
      // A column inserted at the end is as the formatter leaves it once it has a name.
      const atEnd = run(formatted, 'years', 'insert', options);
      if (typeof atEnd === 'string') throw new Error(atEnd);
      const named = atEnd.text.slice(0, atEnd.cursor) + 'product' + atEnd.text.slice(atEnd.cursor);
      expect(format(named, options), JSON.stringify(options)).toBe(named);
      // There and back gives the text back.
      expect(textOf(run(textOf(run(formatted, 'name', 'moveRight', options)), 'name', 'moveLeft', options))).toBe(formatted);
      const removed = editImpexColumn(parseImpex(atEnd.text), atEnd.cursor, 'remove', options);
      if ('refused' in removed) throw new Error(removed.refused);
      let back = atEnd.text;
      for (const edit of [...removed.edits].sort((a, b) => b.span.start - a.span.start)) back = back.slice(0, edit.span.start) + edit.newText + back.slice(edit.span.end);
      expect(back).toBe(formatted);
    }
  });

  it("doesn't format a block that wasn't formatted", () => {
    const text = lines('INSERT Warranty; code ;name', '; a ;Alpha');
    expect(textOf(run(text, 'name', 'moveLeft'))).toBe(lines('INSERT Warranty;name; code ', ';Alpha; a '));
  });

  it('keeps a row that ends in empty fields ending in them, and a \\r before each line break', () => {
    const text = 'INSERT Warranty;code;name;years\r\n;a;Alpha;1;;\r\n;b;Beta;2\r\n';
    const moved = textOf(run(text, 'name', 'moveRight'));
    expect(moved).toBe('INSERT Warranty;code;years;name\r\n;a;1;Alpha;;\r\n;b;2;Beta\r\n');
    expect(textOf(run(moved, 'name', 'moveLeft'))).toBe(text);
  });

  it('keeps the spaces of an empty value and a ; at the end of a row', () => {
    const text = lines('INSERT Product ; $cv ; code ; supercategories(code) ;', '               ;     ; P1   ;', '               ;     ; P2   ; C1 ;');
    const moved = textOf(run(text, '$cv', 'moveRight'));
    expect(moved).toBe(lines('INSERT Product ; code ; $cv ; supercategories(code) ;', '               ; P1   ;     ;', '               ; P2   ;     ; C1 ;'));
    expect(textOf(run(moved, '$cv', 'moveLeft'))).toBe(text);
  });

  it('removes a column that was the only value of a row, leaving the line empty', () => {
    expect(textOf(run(lines('INSERT Warranty;code;name', ';;Alpha', ';b;Beta'), 'name', 'remove'))).toBe(lines('INSERT Warranty;code', '', ';b'));
  });

  it("refuses what it can't do safely, and says why", () => {
    expect(run(table, 'code', 'moveLeft')).toBe('This is the first column already.');
    expect(run(table, 'years', 'moveRight')).toBe('This is the last column already.');
    const unnamed = lines('INSERT Warranty;code;;name', ';a;;Alpha');
    expect(run(unnamed, ';;name', 'moveRight', {}, 1)).toBe("A column without a name can't become the last one, where it isn't a column any more; nothing was changed.");
    expect(run(unnamed, 'name', 'moveLeft')).toBe("A column without a name can't become the last one, where it isn't a column any more; nothing was changed.");
    expect(textOf(run(unnamed, ';;name', 'moveLeft', {}, 1))).toBe(lines('INSERT Warranty;;code;name', ';;a;Alpha'));
    expect(run(table, 'Warranty', 'remove')).toBe('Put the cursor on a column of the header, not on its mode and type.');
    expect(run(table, ';basic', 'moveRight', {}, 0)).toBe("Put the cursor on a value of a column, not on the row's type.");
    expect(run(lines('INSERT Warranty;code;name', ';a;"never closed', ';b;Beta'), 'code', 'moveRight')).toBe(
      "Line 2 of this block can't be read (Quote is never closed), so nothing was changed.",
    );
    expect(run(lines('INSERT Warranty;code;\\', 'name', ';a;Alpha'), 'code', 'moveRight')).toBe(
      'The header continues on the next line (a \\ at the end of the line); put it on one line first. Nothing was changed.',
    );
    expect(run(lines('INSERT Warranty;code;name', ';a;Alpha \\', 'continued;', ';b;Beta'), 'code', 'moveRight')).toBe('Line 2 continues a value on the next line with \\; nothing was changed.');
    expect(run(lines('$two=a;b', 'INSERT Warranty;code;name', ';$two', ';b;Beta'), 'code', 'moveRight')).toBe(
      'Line 3 uses $two, whose value has a ";", so its columns can\'t be told apart here; nothing was changed.',
    );
    expect(run(lines('# nothing here', 'INSERT Warranty;code'), 'nothing', 'insert')).toBe('Put the cursor on an ImpEx header or one of its data rows.');
  });

  it('leaves the other blocks alone', () => {
    const text = lines('INSERT Warranty;code;name', ';a;Alpha', '', 'UPDATE Warranty;code;name', ';a;Beta');
    expect(textOf(run(text, 'Beta', 'moveLeft'))).toBe(lines('INSERT Warranty;code;name', ';a;Alpha', '', 'UPDATE Warranty;name;code', ';Beta;a'));
  });
});
