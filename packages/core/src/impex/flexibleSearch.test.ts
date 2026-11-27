import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { rowToFlexibleSearch } from './flexibleSearch';
import { parseImpex } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const importDir = path.join(shop, 'hybris/bin/custom/shop/shopcore/resources/shopcore/import');

function query(text: string, rowNeedle: string, properties?: Map<string, string>) {
  const doc = parseImpex(text);
  return rowToFlexibleSearch(doc, types, text.indexOf(rowNeedle) + 1, properties)?.query;
}

describe('rowToFlexibleSearch', () => {
  it('uses the unique columns, with references as subqueries and defaults for empty parts', () => {
    const text = readFileSync(path.join(importDir, 'sampledata-products.impex'), 'utf8');
    expect(query(text, ';P-1001')).toBe(
      [
        'SELECT {pk} FROM {ShopProduct}',
        "WHERE {code} = 'P-1001'",
        "  AND {catalogVersion} IN ({{ SELECT {pk} FROM {CatalogVersion} WHERE {catalog} IN ({{ SELECT {pk} FROM {Catalog} WHERE {id} = 'shopProductCatalog' }}) AND {version} = 'Staged' }})",
      ].join('\n'),
    );
  });

  it('uses every column when none is unique, typed literals, lang and $config- values', () => {
    const text = ['$lang=$config-shop.lang', "INSERT Warranty;name[lang=$lang];years;type(code);aliases", ";It's basic;2;STANDARD;"].join('\n');
    expect(query(text, ";It's", new Map([['shop.lang', 'de']]))).toBe(
      [
        'SELECT {pk} FROM {Warranty}',
        "WHERE {name[de]} = 'It''s basic'",
        '  AND {years} = 2',
        "  AND {type} IN ({{ SELECT {pk} FROM {WarrantyType} WHERE {code} = 'STANDARD' }})",
      ].join('\n'),
    );
  });

  it('searches the subtype named in the first field, and nothing outside rows', () => {
    const text = 'UPDATE Product;code[unique=true];refurbished\nShopProduct;P-1;true';
    expect(query(text, 'ShopProduct;')).toBe("SELECT {pk} FROM {ShopProduct}\nWHERE {code} = 'P-1'");
    expect(query(text, 'UPDATE')).toBeUndefined();
  });
});
