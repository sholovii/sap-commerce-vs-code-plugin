import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { documentIdRepeats, validateImpex, type ValidationContext } from './analysis';
import { documentIdAt, documentIds } from './documentIds';
import { parseImpex } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const context: ValidationContext = { types, platformInstalled: true };

/** Each definition and use as `role &qualifier value "text at its span"`. */
function ids(text: string, withTypes = true): string[] {
  const doc = parseImpex(text);
  const found = documentIds(doc, withTypes ? types : undefined);
  return [...found.definitions, ...found.uses].map((v) => `${v.role} &${v.qualifier} ${v.value} "${text.slice(v.span.start, v.span.end)}"${v.exact ? '' : ' (not exact)'}`);
}

function idProblems(text: string): string[] {
  const doc = parseImpex(text);
  return validateImpex(doc, context)
    .filter((p) => p.code.includes('document-id'))
    .map((p) => `${p.code} ${doc.text.slice(p.span.start, p.span.end)}: ${p.message}`);
}

const PRODUCTS = 'INSERT_UPDATE Product;&productRef;code[unique=true]\n;kettle;P-1\n;toaster;P-2\n';

describe('documentIds', () => {
  it('reads the ids a column defines and the values of references that use them', () => {
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettle\n; w2 ;  toaster  \n`)).toEqual([
      'definition &productRef kettle "kettle"',
      'definition &productRef toaster "toaster"',
      'use &productRef kettle "kettle"',
      'use &productRef toaster "toaster"',
    ]);
  });

  it('splits a collection at its delimiter, and leaves a single item whole', () => {
    const header = 'INSERT_UPDATE Warranty;&warrantyRef;code[unique=true]\n;a;W-1\n;b;W-2\n';
    expect(ids(`${header}INSERT_UPDATE Product;code[unique=true];warranties(&warrantyRef)\n;P-1;a,b\n`).filter((i) => i.startsWith('use'))).toEqual(['use &warrantyRef a "a"', 'use &warrantyRef b "b"']);
    expect(ids(`${header}INSERT_UPDATE Product;code[unique=true];warranties(&warrantyRef)[collection-delimiter=|]\n;P-1;a|b\n`).filter((i) => i.startsWith('use'))).toEqual(['use &warrantyRef a "a"', 'use &warrantyRef b "b"']);
    // Warranty.product is one item: a comma is part of the id.
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;a,b\n`).filter((i) => i.startsWith('use'))).toEqual(['use &productRef a,b "a,b"']);
    // Without the type system, split.
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;a,b\n`, false).filter((i) => i.startsWith('use'))).toEqual(['use &productRef a "a"', 'use &productRef b "b"']);
  });

  it('takes the part of a reference with several attributes that the id stands at', () => {
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef,code)\n;w1;kettle:P-1\n`).filter((i) => i.startsWith('use'))).toEqual(['use &productRef kettle "kettle"']);
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(code,&productRef)[path-delimiter=/]\n;w1;P-1/kettle\n`).filter((i) => i.startsWith('use'))).toEqual(['use &productRef kettle "kettle"']);
    // Fewer parts than attributes: not read.
    expect(ids(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(code,&productRef)\n;w1;kettle\n`).filter((i) => i.startsWith('use'))).toEqual([]);
  });

  it('reads ids nested in references and given by a macro', () => {
    const text = `$product=product(&productRef)\n${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];$product\n;w1;kettle\nUPDATE Address;owner(owner(&productRef))[unique=true]\n;toaster\n`;
    expect(ids(text).filter((i) => i.startsWith('use'))).toEqual(['use &productRef kettle "kettle"', 'use &productRef toaster "toaster"']);
  });

  it('skips <ignore>, macros and empty values, and keeps the span of a quoted or continued value', () => {
    expect(ids('INSERT_UPDATE Product;&productRef;code[unique=true]\n;<ignore>;P-1\n;$id;P-2\n;;P-3\n;"quoted";P-4\n;"a ""b""";P-5\n')).toEqual([
      'definition &productRef quoted "quoted"',
      'definition &productRef a "b" ""a ""b"""" (not exact)',
    ]);
  });

  it('finds the id or the column at an offset', () => {
    const text = `${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettle\n`;
    const doc = parseImpex(text);
    expect(documentIdAt(doc, text.indexOf('&productRef') + 3, types)).toMatchObject({ kind: 'documentIdColumn', qualifier: 'productRef' });
    expect(documentIdAt(doc, text.lastIndexOf('kettle') + 2, types)).toMatchObject({ kind: 'documentId', qualifier: 'productRef', value: 'kettle', role: 'use' });
    expect(documentIdAt(doc, text.indexOf('kettle') + 2, types)).toMatchObject({ kind: 'documentId', role: 'definition' });
    expect(documentIdAt(doc, text.indexOf('P-1') + 1, types)).toBeUndefined();
  });
});

describe('the document id checks', () => {
  it('report an id no row defines, and a column no header has', () => {
    expect(idProblems(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettel\n`)).toEqual([
      'unknown-document-id kettel: No row of this file gives &productRef the id "kettel": this row can\'t be imported',
    ]);
    expect(idProblems('INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettle\n')).toEqual([
      "unknown-document-id kettle: No column of this file defines &productRef ids: this row can't be imported",
    ]);
  });

  it("don't report an id defined further down (ImpEx imports the row in a later pass), nor one with included data", () => {
    expect(idProblems(`INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettle\n${PRODUCTS}`)).toEqual([]);
    expect(idProblems('INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;kettle\n#% impex.includeExternalData(SessionContext.class.getResourceAsStream("/products.csv"), "UTF-8", 0);\n')).toEqual([]);
    // Ids are case-sensitive.
    expect(idProblems(`${PRODUCTS}INSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w1;Kettle\n`)).toHaveLength(1);
  });

  it('report an id given to two items: other values in the unique columns, or unrelated types', () => {
    expect(idProblems('INSERT_UPDATE Product;&ref;code[unique=true]\n;a;P-1\n;a;P-2\n')).toEqual([
      'duplicate-document-id a: &ref "a" is already the id of another item, on line 2: ImpEx fails this row',
    ]);
    expect(idProblems('INSERT_UPDATE Product;&ref;code[unique=true]\n;a;P-1\nINSERT_UPDATE Warranty;&ref;code[unique=true]\n;a;W-1\n')).toHaveLength(1);
    // Macros in the unique values are replaced first.
    expect(idProblems('$v=Staged\nINSERT_UPDATE Product;&ref;code[unique=true];version[unique=true]\n;a;P-1;$v\n$v=Online\nINSERT_UPDATE Product;&ref;code[unique=true];version[unique=true]\n;a;P-1;$v\n')).toHaveLength(1);
  });

  it("don't report the same item written again, rows under different #% if: lines, or what can't be told", () => {
    const text = [
      'INSERT_UPDATE Product;&ref;code[unique=true]',
      ';a;P-1',
      'UPDATE Product;&ref;code[unique = true]',
      ';a;P-1',
      '#% if: "dev".equals(Config.getParameter("env"))',
      'INSERT_UPDATE Product;&ref;code[unique=true]',
      ';a;P-9',
      // A subtype may be the same item; other unique columns can't be compared.
      'INSERT_UPDATE ShopProduct;&ref;code[unique=true]',
      ';a;P-9',
      'INSERT_UPDATE Product;&ref;name[unique=true]',
      ';a;Kettle',
      '',
    ].join('\n');
    expect(idProblems(text)).toEqual([]);
    expect(documentIdRepeats(parseImpex(text), types).map((r) => r.second.verdict)).toEqual(['same', 'alternative', 'alternative', 'alternative']);
    const noIf = text.replace(/#% if:.*\n/, '');
    expect(documentIdRepeats(parseImpex(noIf), types).map((r) => r.second.verdict)).toEqual(['same', 'different', 'unknown', 'unknown']);
  });
});
