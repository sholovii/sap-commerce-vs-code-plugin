import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from './typeIndex';

const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures');
const indexOf = (folder: string) => buildTypeIndex(discoverProject(findLayoutsInFolder(path.join(fixtures, folder))[0]!));

describe('TypeIndex on fixtures/shop', () => {
  const index = indexOf('shop');
  const attributeNames = (code: string) => index.attributesOf(code).map((a) => `${a.attribute.qualifier}@${a.attribute.extension}`);

  it('merges attributes added to Product by four extensions, plus relation ends', () => {
    expect(index.get('Product')?.attributes.map((a) => `${a.qualifier}@${a.extension}`)).toEqual([
      'code@core',
      'name@core',
      'description@core',
      'approvalStatus@core',
      'picture@core',
      'supercategories@catalog',
      'catalogVersion@catalog',
      'summary@commerceservices',
      'warranties@shopcore',
      'warrantyYears@shopcore',
    ]);
  });

  it('knows which extension creates a type and which add to it', () => {
    const product = index.get('Product')!;
    expect(product.creator?.extension).toBe('core');
    expect(product.declarations.map((d) => `${d.extension}:${d.creates}`)).toEqual([
      'core:true',
      'catalog:false',
      'commerceservices:false',
      'shopcore:false',
    ]);
  });

  it('follows the supertype chain', () => {
    expect(index.superTypes('ShopProduct').map((t) => t.code)).toEqual([
      'Product',
      'GenericItem',
      'LocalizableItem',
      'ExtensibleItem',
      'Item',
    ]);
    expect(index.get('Warranty')?.extends).toBe('GenericItem');
    expect(index.get('Item')?.extends).toBeUndefined();
    expect(index.subTypes('Product').map((t) => t.code)).toEqual(['ShopProduct']);
  });

  it('includes inherited attributes, nearest type first', () => {
    const names = attributeNames('ShopProduct');
    expect(names[0]).toBe('refurbished@shopcore');
    expect(names).toContain('warrantyYears@shopcore');
    expect(names.slice(-3)).toEqual(['creationtime@core', 'modifiedtime@core', 'pk@core']);
    expect(index.findAttribute('ShopProduct', 'CatalogVersion')?.declaredOn).toBe('Product');
  });

  it('finds each attribute as a search of attributesOf does, whatever the case, asked once or again', () => {
    let asked = 0;
    for (const type of index.all()) {
      for (const code of [type.code, type.code.toUpperCase(), type.code.toLowerCase()]) {
        for (const { attribute } of index.attributesOf(type.code)) {
          for (const qualifier of [attribute.qualifier, attribute.qualifier.toUpperCase()]) {
            const searched = index.attributesOf(code).find((a) => a.attribute.qualifier.toLowerCase() === qualifier.toLowerCase());
            expect(index.findAttribute(code, qualifier)).toEqual(searched);
            asked++;
          }
        }
      }
      expect(index.findAttribute(type.code, 'noSuchAttribute')).toBeUndefined();
    }
    expect(asked).toBeGreaterThan(500);
    expect(index.findAttribute('NoSuchType', 'code')).toBeUndefined();
  });

  it('merges extensions of custom types', () => {
    expect(attributeNames('Warranty')).toEqual(
      expect.arrayContaining(['product@shopcore', 'extendedCoverage@shopextras', 'years@shopcore']),
    );
  });

  it('merges enum values across extensions', () => {
    expect(index.get('ArticleApprovalStatus')?.enumValues.map((v) => `${v.code}@${v.extension}`)).toEqual([
      'check@core',
      'approved@core',
      'unapproved@core',
      'refurbished@shopcore',
    ]);
  });

  it('knows the types the platform provides without a declaration', () => {
    expect(index.get('boolean')).toMatchObject({ kind: 'atomic', builtIn: true });
    expect(index.get('Product2WarrantyRelationwarrantiesColl')).toMatchObject({ kind: 'collection' });
    expect(index.get('Product2WarrantyRelationwarrantiesColl')?.creator?.generatedBy).toBe('Product2WarrantyRelation');
  });

  it('looks up types case-insensitively', () => {
    expect(index.get('warranty')?.code).toBe('Warranty');
    expect(index.get('JAVA.LANG.STRING')?.kind).toBe('atomic');
  });

  it('finds every reference to a type', () => {
    const roles = index.referencesTo('Warranty').map((r) => r.role);
    expect(roles).toEqual(['relation-end']);
    expect(index.referencesTo('GenericItem').length).toBeGreaterThan(5);
  });

  it('ignores items.xml of extensions that are not loaded', () => {
    expect(index.get('UnusedThing')).toBeUndefined();
  });
});

describe('TypeIndex on fixtures/custom-only', () => {
  const index = indexOf('custom-only');

  it('keeps attributes added to types that are not on disk', () => {
    const product = index.get('Product');
    expect(product?.creator).toBeUndefined();
    expect(product?.attributes.map((a) => a.qualifier)).toEqual(['warrantyYears']);
    expect(index.superTypes('Warranty')).toEqual([]);
  });
});
