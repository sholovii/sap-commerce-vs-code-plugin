import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex } from '../text';
import { parseItemsXml, type ItemsFile } from './itemsXml';
import { buildTypeIndex } from './typeIndex';
import { compareTypeSystems, typeSystemProblems, type TypeSystemDifference } from './typeSystemChanges';

const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures');
const head = buildTypeIndex(discoverProject(findLayoutsInFolder(path.join(fixtures, 'shop'))[0]!)).files;
const shopcore = head.find((f) => f.extension === 'shopcore')!;
const shopcoreBase = parseItemsXml(readFileSync(path.join(fixtures, 'review/shopcore-items.base.xml'), 'utf8'), shopcore.file, 'shopcore');
const headText = readFileSync(shopcore.file, 'utf8');

/** The fixture's head against `base`, which replaces shopcore's items.xml. */
function differences(base: ItemsFile = shopcoreBase, now: readonly ItemsFile[] = head): TypeSystemDifference[] {
  return compareTypeSystems(
    head.map((f) => (f === shopcore ? base : f)),
    now,
  );
}

/** `code severity text-at-location` for shopcore's head text. */
function problems(found: TypeSystemDifference[], text = headText): string[] {
  const lines = new LineIndex(text);
  return typeSystemProblems(found).map((p) => `${p.code} ${p.severity} ${text.slice(lines.offsetAt(p.location.range.start), lines.offsetAt(p.location.range.end))}`);
}

/** A small items.xml of one extension, "gadgets", loaded after the fixture's. */
function gadgets(xml: string): ItemsFile {
  return parseItemsXml(`<items>\n${xml}\n</items>`, '/gadgets-items.xml', 'gadgets');
}

describe('compareTypeSystems: the fixture branch', () => {
  it('finds every rule once, where the change is', () => {
    expect(problems(differences()).sort()).toEqual(
      [
        'attribute-removed info Warranty',
        'attribute-type-changed warning years',
        'cardinality-changed warning Product2WarrantyRelation',
        'column-type-changed warning aliases',
        'deployment-changed warning 25001',
        'deployment-changed warning ShopProduct',
        'enum-value-removed info WarrantyType',
        'localized-changed warning name',
        'made-mandatory info refurbished',
        'made-unique warning code',
        'persistence-changed warning terms',
        'probable-rename warning warrantyYears',
        'qualifier-renamed warning product',
        'qualifier-renamed warning warranties',
        'type-removed info ',
        'unique-index-added warning warrantyCodeIdx',
      ].sort(),
    );
  });

  it('lists what was added, changed and removed, with what changed', () => {
    const found = differences();
    const line = (d: TypeSystemDifference) => `${d.change} ${d.element} ${d.name}${d.details.length ? `: ${d.details.join('; ')}` : ''}`;
    expect(found.map(line)).toEqual(
      expect.arrayContaining([
        'removed type WarrantyClaim',
        'changed relation Product2WarrantyRelation: many-to-many → one-to-many; source qualifier products → product; target qualifier warrantyList → warranties',
        'changed type Warranty: stored in warranty (typecode 25001) → warranties (typecode 25001)',
        'added index Warranty warrantyCodeIdx',
        'changed type ShopProduct: extends GenericItem → Product; stored in genericitems → products (typecode 1)',
        'removed enum-value WarrantyType.LIFETIME',
        'changed attribute Warranty.years: type java.lang.String → java.lang.Integer',
        'changed attribute Warranty.name: now localized',
        'changed attribute Warranty.terms: persistence dynamic → property; attribute handler warrantyTermsHandler → –',
        'removed attribute Warranty.registeredOn: type java.util.Date',
        'removed attribute Product.guaranteeYears: type java.lang.Integer',
        'added attribute Product.warrantyYears: type java.lang.Integer',
        'changed attribute ShopProduct.refurbished: now mandatory',
      ]),
    );
    // The rename's removed side carries no problem of its own.
    expect(found.find((d) => d.name === 'Product.guaranteeYears')?.problems).toEqual([]);
  });

  it('finds nothing when the files are the same objects', () => {
    expect(compareTypeSystems(head, head)).toEqual([]);
    expect(differences(parseItemsXml(headText, shopcore.file, 'shopcore'))).toEqual([]);
  });

  it('reports a type removed with its file gone nowhere, but lists it', () => {
    const base = gadgets(`<itemtypes><itemtype code="Gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/></itemtype></itemtypes>`);
    const found = compareTypeSystems([...head, base], head);
    expect(found.map((d) => `${d.change} ${d.name} ${d.location ? 'here' : 'gone'}`)).toEqual(['removed Gadget gone']);
    expect(typeSystemProblems(found)).toEqual([]);
  });
});

describe('compareTypeSystems: the edges of the rules', () => {
  const type = (attributes: string, extra = '') =>
    gadgets(`<itemtypes><itemtype code="Gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/><attributes>${attributes}</attributes>${extra}</itemtype></itemtypes>`);
  const compare = (before: ItemsFile, after: ItemsFile) => compareTypeSystems([...head, before], [...head, after]);
  const codes = (found: TypeSystemDifference[]) => typeSystemProblems(found).map((p) => p.code);

  it('takes a change to dynamic persistence, which the platform applies', () => {
    const before = type(`<attribute qualifier="size" type="java.lang.Integer"><persistence type="property"/></attribute>`);
    const after = type(`<attribute qualifier="size" type="java.lang.Integer"><persistence type="dynamic" attributeHandler="sizeHandler"/></attribute>`);
    expect(codes(compare(before, after))).toEqual([]);
    expect(codes(compare(after, before))).toEqual(['persistence-changed']);
  });

  it('calls it a rename only for one removed and one added attribute of a type', () => {
    const before = type(`<attribute qualifier="a" type="java.lang.String"/><attribute qualifier="b" type="java.lang.String"/>`);
    const after = type(`<attribute qualifier="c" type="java.lang.String"/>`);
    expect(codes(compare(before, after))).toEqual(['attribute-removed', 'attribute-removed']);
    expect(codes(compare(type(`<attribute qualifier="a" type="java.lang.String"/>`), type(`<attribute qualifier="c" type="java.lang.Integer"/>`)))).toEqual(['attribute-removed']);
  });

  it('reports a unique index only when it is new or newly unique', () => {
    const index = (unique: boolean, key = 'size') => `<indexes><index name="sizeIdx" unique="${unique}"><key attribute="${key}"/></index></indexes>`;
    const attribute = `<attribute qualifier="size" type="java.lang.Integer"/><attribute qualifier="weight" type="java.lang.Integer"/>`;
    expect(codes(compare(type(attribute), type(attribute, index(false))))).toEqual([]);
    expect(codes(compare(type(attribute, index(false)), type(attribute, index(true))))).toEqual(['unique-index-added']);
    expect(codes(compare(type(attribute, index(true)), type(attribute, index(true, 'weight'))))).toEqual(['unique-index-added']);
    expect(codes(compare(type(attribute, index(true)), type(attribute)))).toEqual([]);
    // More keys: what was unique stays unique.
    const twoKeys = `<indexes><index name="sizeIdx" unique="true"><key attribute="size"/><key attribute="weight"/></index></indexes>`;
    expect(codes(compare(type(attribute, index(true)), type(attribute, twoKeys)))).toEqual([]);
    expect(codes(compare(type(attribute, twoKeys), type(attribute, index(true))))).toEqual(['unique-index-added']);
  });

  it('treats a relation end without a cardinality as many, as items.xsd does', () => {
    const relation = (cardinality: string) =>
      gadgets(`<relations><relation code="Gadget2Product"><deployment table="G2P" typecode="25101"/><sourceElement type="Product" qualifier="products" ${cardinality}/><targetElement type="Product" qualifier="gadgets" cardinality="many"/></relation></relations>`);
    expect(codes(compare(relation(''), relation('cardinality="many"')))).toEqual([]);
    expect(codes(compare(relation(''), relation('cardinality="one"')))).toEqual(['cardinality-changed']);
  });

  it('leaves a type that is new on the branch to the other checks', () => {
    const found = compareTypeSystems(head, [...head, type(`<attribute qualifier="size" type="java.lang.Integer"><modifiers optional="false" unique="true"/></attribute>`)]);
    expect(found.map((d) => `${d.change} ${d.name}`)).toEqual(['added Gadget']);
  });

  it('lists an attribute moved up to a supertype without a problem: the type keeps it by the same qualifier', () => {
    const items = (onGadget: string, onSuper: string) =>
      gadgets(`<itemtypes><itemtype code="Device" extends="GenericItem"><deployment table="Devices" typecode="25102"/><attributes>${onSuper}</attributes></itemtype>
        <itemtype code="Gadget" extends="Device"><attributes>${onGadget}</attributes></itemtype></itemtypes>`);
    const attribute = `<attribute qualifier="size" type="java.lang.Integer"/>`;
    const found = compare(items(attribute, ''), items('', attribute));
    expect(found.map((d) => `${d.change} ${d.name}: ${d.details.join('; ')}`)).toEqual(['added Device.size: type java.lang.Integer', 'removed Gadget.size: type java.lang.Integer; now inherited from Device']);
    expect(codes(found)).toEqual([]);
  });

  it('compares column types by database', () => {
    const column = (types: string) => type(`<attribute qualifier="note" type="java.lang.String"><persistence type="property">${types}</persistence></attribute>`);
    const oracle = '<columntype database="oracle"><value>CLOB</value></columntype>';
    const plain = '<columntype><value>HYBRIS.LONG_STRING</value></columntype>';
    expect(compare(column(oracle + plain), column(plain + oracle))).toEqual([]);
    const found = compare(column(plain), column(plain + oracle));
    expect(found.map((d) => d.details)).toEqual([['column type oracle: default → CLOB']]);
    expect(codes(found)).toEqual(['column-type-changed']);
  });

  it('lists the changes of every extension, with problems for the own ones only', () => {
    const before = type(`<attribute qualifier="size" type="java.lang.String"/>`);
    const after = type(`<attribute qualifier="size" type="java.lang.Integer"/>`);
    const found = compareTypeSystems([...head, before], [...head, after], { isOwn: (e) => e !== 'gadgets' });
    expect(found.map((d) => `${d.change} ${d.name} ${d.problems.length}`)).toEqual(['changed Gadget.size 0']);
  });

  it('matches type codes and qualifiers whatever their case, as the platform does', () => {
    const before = type(`<attribute qualifier="Size" type="java.lang.integer"/>`);
    const after = type(`<attribute qualifier="size" type="java.lang.Integer"/>`);
    expect(compare(before, after)).toEqual([]);
  });
});
