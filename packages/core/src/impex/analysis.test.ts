import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { headerTypeCode, validateImpex, type ValidationContext } from './analysis';
import { parseImpex } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));
const context: ValidationContext = { types, platformInstalled: true, propertyKeys: new Set(['shop.default.language']) };

/** `severity code text-at-span` for each problem. */
function problems(text: string, ctx = context): string[] {
  const doc = parseImpex(text);
  return validateImpex(doc, ctx).map((p) => `${p.severity} ${p.code} ${doc.text.slice(p.span.start, p.span.end)}${p.unnecessary ? ' (unnecessary)' : ''}`);
}

describe('validateImpex', () => {
  it('accepts a valid block, with inherited attributes, enums and relation ends', () => {
    expect(
      problems(
        [
          '$lang=$config-shop.default.language',
          'INSERT_UPDATE Warranty;code[unique=true];name[lang=$lang];type(code);creationtime[dateformat=dd.MM.yyyy]',
          ';w1;One;STANDARD;01.01.2025',
          'INSERT_UPDATE Product2WarrantyRelation;source(code)[unique=true];target(code)[unique=true]',
          'INSERT_UPDATE ShopProduct;code[unique=true];approvalStatus(code);warranties(code);catalogVersion(catalog(id),version)',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('reports unknown types, attributes and modifiers', () => {
    expect(
      problems(
        [
          'INSERT_UPDATE Warranty;code[unique=true];colour;years[lang=en];name[uniqe=true];code[batchmode=true]',
          'INSERT_UPDATE Warrantee;code[unique=true]',
          'INSERT Warranty[unique=true];code',
        ].join('\n'),
      ),
    ).toEqual([
      'error unknown-attribute colour',
      'warning lang-not-localized lang',
      'warning unknown-modifier uniqe',
      `warning unknown-modifier batchmode`,
      'error unknown-type Warrantee',
      'warning unknown-modifier unique',
    ]);
  });

  it('accepts a header column that only a subtype has, as SAP does for the rows of that subtype', () => {
    expect(problems('INSERT_UPDATE Product;code[unique=true];refurbished\nShopProduct;p1;true')).toEqual([]);
    // In a reference, only the referenced type and its supertypes count.
    expect(problems('INSERT_UPDATE Warranty;code[unique=true];product(refurbished)')).toContainEqual(expect.stringMatching(/^error unknown-attribute (product|refurbished)$/));
  });

  it('says when the case differs from the declaration, as a hint', () => {
    expect(problems('INSERT_UPDATE warranty;CODE[unique=true]')).toEqual(['hint type-case warranty', 'hint attribute-case CODE']);
  });

  it('checks attributes of a reference against the referenced type', () => {
    expect(problems('INSERT_UPDATE Product;code[unique=true];picture(code,size);catalogVersion(catalog(name))')).toEqual([
      'error unknown-attribute size',
      'error unknown-attribute name',
    ]);
  });

  it("doesn't look inside maps and atomic values", () => {
    expect(problems('INSERT_UPDATE Warranty;code[unique=true];terms(key,value);aliases(anything);years(x)')).toEqual([]);
  });

  it("doesn't check enum values' attributes when EnumerationValue isn't indexed", () => {
    expect(problems('INSERT_UPDATE Product;code[unique=true];approvalStatus(code,whatever)')).toEqual([]);
  });

  it('accepts any modifier on @ columns and on columns with a translator', () => {
    expect(
      problems(
        [
          'INSERT_UPDATE Media;code[unique=true];@media[translator=de.hybris.platform.impex.jalo.media.MediaDataTranslator,folder=images]',
          'INSERT_UPDATE Warranty;code[unique=true];years[translator=com.example.YearsTranslator,system=SAP,query-chunk-size=100]',
        ].join('\n'),
      ),
    ).toEqual([]);
  });

  it('reads modifiers from a macro: [$u] with $u=unique=true', () => {
    expect(problems(['$u=unique=true', 'UPDATE Warranty;code[$u];years'].join('\n'))).toEqual([]);
    expect(problems('UPDATE Warranty;code[$u];years')).toEqual(['warning unknown-macro $u']);
  });

  it("doesn't report $countryProductCatalog when $country is defined above: ImpEx reads it as ch followed by ProductCatalog", () => {
    expect(problems(['$country=ch', '$productCatalogs=shop-$countryProductCatalog', 'INSERT_UPDATE Warranty;code[unique=true];name[lang=$countryLang]'].join('\n'))).toEqual([
      'hint unused-macro productCatalogs (unnecessary)',
    ]);
    expect(problems(['$productCatalogs=shop-$countryProductCatalog', '$country=ch'].join('\n'))).toEqual([
      'warning unknown-macro $countryProductCatalog',
      'hint unused-macro productCatalogs (unnecessary)',
      'hint unused-macro country (unnecessary)',
    ]);
  });

  it('resolves a header type given as a macro', () => {
    const text = ['$type=Warranty', 'INSERT_UPDATE $type;code[unique=true];colour', 'INSERT_UPDATE $other;code[unique=true]'].join('\n');
    const doc = parseImpex(text);
    expect(doc.blocks.map((b) => headerTypeCode(doc, b.header))).toEqual(['Warranty', undefined]);
    expect(problems(text)).toEqual(['error unknown-attribute colour', 'warning unknown-macro $other']);
  });

  it('reports macros: unused as a faded hint, undefined as a warning, unknown $config- keys as info', () => {
    expect(
      problems(['$unused=x', '$redefined=a', '$redefined=b', 'INSERT_UPDATE Warranty;code[unique=true];name[lang=$config-no.such.key];years[default=$missing];$redefined'].join('\n')),
    ).toEqual(['error unknown-attribute $redefined', 'info unknown-config-property $config-no.such.key', 'warning unknown-macro $missing', 'hint unused-macro unused (unnecessary)']);
  });

  it('wants a unique column for UPDATE and REMOVE (warning) and INSERT_UPDATE (info), not INSERT', () => {
    expect(problems(['UPDATE Warranty;years', 'REMOVE Warranty;code', 'INSERT_UPDATE Warranty;code', 'INSERT Warranty;code'].join('\n'))).toEqual([
      'warning missing-unique UPDATE',
      'warning missing-unique REMOVE',
      'info missing-unique INSERT_UPDATE',
    ]);
    expect(problems('UPDATE Warranty[processor=com.example.Processor];years')).toEqual([]);
  });

  it('reports values beyond the last column, ignoring trailing separators', () => {
    expect(problems(['INSERT Warranty;code;years', ';w1;2;;;', ';w2;3;extra;more;'].join('\n'))).toEqual(['warning too-many-values extra;more']);
  });

  it('checks boolean and mode values', () => {
    expect(problems('INSERT_UPDATE Warranty;code[unique=yes];aliases[mode=add]')).toEqual([
      'warning invalid-modifier-value yes',
      'warning invalid-modifier-value add',
      'info missing-unique INSERT_UPDATE',
    ]);
  });

  it('checks values of enum columns, also through a macro and in collections', () => {
    expect(
      problems(
        [
          '$status=approvalStatus(code)',
          'INSERT_UPDATE Product;code[unique=true];approvalStatus(code);$status;approvalStatus',
          ';p1;approved;APPROVED;refurbished',
          ';p2;aproved;$value;<ignore>',
          'INSERT_UPDATE Warranty;code[unique=true];type(code, itemtype(code))',
          ';w1;STANDARD:WarrantyType',
          ';w2;GOLD:WarrantyType',
        ].join('\n'),
      ),
    ).toEqual(['error unknown-enum-value aproved', 'error unknown-enum-value GOLD:WarrantyType']);
  });

  it("doesn't check enum values behind a translator", () => {
    expect(problems('INSERT_UPDATE Product;code[unique=true];approvalStatus[translator=com.example.T]\n;p1;anything')).toEqual([]);
  });

  it("reports unknown types and attributes only as info when there's no platform", () => {
    const custom = { ...context, platformInstalled: false };
    expect(problems('INSERT_UPDATE Warranty;code[unique=true];colour\nINSERT_UPDATE Nothing;code[unique=true]', custom)).toEqual(['info unknown-attribute colour']);
  });
});
