import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { checkItems } from './itemsChecks';
import { parseItemsXml } from './itemsXml';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex } from '../text';
import { buildTypeIndex, TypeIndex } from './typeIndex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const fixtureFiles = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!)).files;

/** Problems of `xml`, an items.xml of the extension "gadgets" loaded after the fixture's, as `code text-at-location`. */
function problems(xml: string, options: { platformInstalled?: boolean; requires?: (extension: string, dependency: string) => boolean } = {}): string[] {
  const text = `<items>\n${xml}\n</items>`;
  const file = parseItemsXml(text, '/gadgets-items.xml', 'gadgets');
  const types = new TypeIndex([...fixtureFiles, file]);
  const lines = new LineIndex(text);
  return checkItems(types, {
    platformInstalled: options.platformInstalled ?? true,
    isOwn: (e) => e === 'gadgets',
    ...(options.requires ? { requires: options.requires } : {}),
  }).map((p) => `${p.severity} ${p.code} ${text.slice(lines.offsetAt(p.location.range.start), lines.offsetAt(p.location.range.end))}`);
}

describe('checkItems: structure', () => {
  it('accepts a clean type', () => {
    expect(
      problems(`<itemtypes><itemtype code="Gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/>
        <attributes><attribute qualifier="size" type="java.lang.Integer"><persistence type="property"/></attribute></attributes></itemtype></itemtypes>`),
    ).toEqual([]);
  });

  it('reports unknown types, and types of extensions that are not required', () => {
    const xml = `<itemtypes><itemtype code="Gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/>
      <attributes><attribute qualifier="maker" type="Maker"/><attribute qualifier="warranty" type="Warranty"/></attributes></itemtype></itemtypes>`;
    expect(problems(xml, { requires: (_, dependency) => dependency !== 'shopcore' })).toEqual(['error unknown-type Maker', 'warning missing-dependency Warranty']);
    expect(problems(xml, { platformInstalled: false })).toEqual([]);
  });

  it('reports types added to but never created, and types created twice', () => {
    expect(problems('<itemtypes><itemtype code="Ghost" autocreate="false"/><itemtype code="Media" extends="GenericItem"/></itemtypes>')).toEqual([
      'error not-created Ghost',
      'error created-twice Media',
    ]);
  });

  it('reports deployments: missing, reserved, invalid and shared typecodes and tables', () => {
    expect(
      problems(`<itemtypes>
        <itemtype code="Loose" extends="GenericItem"/>
        <itemtype code="Abstract" extends="GenericItem" abstract="true"/>
        <itemtype code="Low" extends="GenericItem"><deployment table="Lows" typecode="900"/></itemtype>
        <itemtype code="Odd" extends="GenericItem"><deployment table="Odds" typecode="x1"/></itemtype>
        <itemtype code="Copy" extends="GenericItem"><deployment table="Warranties" typecode="25001"/></itemtype>
      </itemtypes>`),
    ).toEqual([
      'warning reserved-typecode 900',
      'error invalid-typecode x1',
      'error duplicate-typecode 25001',
      'error duplicate-table Warranties',
      'warning missing-deployment Loose',
    ]);
  });

  it('wants a deployment for many-to-many relations', () => {
    expect(
      problems(`<relations><relation code="Product2Media" localized="false">
        <sourceElement type="Product" qualifier="products" cardinality="many"/><targetElement type="Media" qualifier="medias" cardinality="many"/></relation></relations>`),
    ).toEqual(['warning missing-relation-deployment Product2Media']);
  });

  it('reports attributes declared twice, redeclared without redeclare, and needless redeclares', () => {
    expect(
      problems(`<itemtypes>
        <itemtype code="Product" autocreate="false"><attributes>
          <attribute qualifier="warrantyYears" type="java.lang.Integer"/>
          <attribute qualifier="creationtime" type="java.util.Date"/>
          <attribute qualifier="gadgetName" type="java.lang.String" redeclare="true"/>
        </attributes></itemtype>
      </itemtypes>`),
    ).toEqual(['error duplicate-attribute warrantyYears', 'error missing-redeclare creationtime', 'warning needless-redeclare gadgetName']);
  });

  it('reports enum values declared twice', () => {
    expect(problems('<enumtypes><enumtype code="WarrantyType" autocreate="false"><value code="STANDARD"/><value code="PREMIUM"/></enumtype></enumtypes>')).toEqual([
      'warning duplicate-enum-value STANDARD',
    ]);
  });
});

describe('checkItems: SAP code in bin/custom', () => {
  it('lets SAP\'s own extensions use reserved typecodes', () => {
    const xml = '<itemtypes><itemtype code="Lock" extends="GenericItem"><deployment table="locks" typecode="6755"/></itemtype></itemtypes>';
    const types = new TypeIndex([parseItemsXml(`<items>${xml}</items>`, '/x/cloudcommons-items.xml', 'cloudcommons')]);
    const codes = (isSap: boolean) => checkItems(types, { platformInstalled: true, isOwn: () => true, isSap: () => isSap }).map((p) => p.code);
    expect(codes(false)).toContain('reserved-typecode');
    expect(codes(true)).not.toContain('reserved-typecode');
  });
});

describe('checkItems: best practices', () => {
  it('reports naming, persistence and dynamic attributes without a handler', () => {
    expect(
      problems(`<itemtypes><itemtype code="gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/><attributes>
        <attribute qualifier="Size" type="java.lang.Integer"><persistence type="jalo"/></attribute>
        <attribute qualifier="computed" type="java.lang.String"><persistence type="dynamic"/></attribute>
        <attribute qualifier="URL" type="java.lang.String"><persistence type="dynamic" attributeHandler="urlHandler"/></attribute>
        <attribute qualifier="viewed" type="java.lang.String" metatype="ViewAttributeDescriptor"><persistence type="dynamic"/></attribute>
      </attributes></itemtype></itemtypes>`),
    ).toEqual(['warning type-name-case gadget', 'warning attribute-name-case Size', 'warning deprecated-persistence Size', 'warning dynamic-without-handler computed']);
  });

  it('reports mandatory attributes added to an existing type without a default', () => {
    expect(
      problems(`<itemtypes><itemtype code="Product" autocreate="false"><attributes>
        <attribute qualifier="rating" type="java.lang.Integer"><modifiers optional="false"/></attribute>
        <attribute qualifier="grade" type="java.lang.Integer"><modifiers optional="false"/><defaultvalue>Integer.valueOf(0)</defaultvalue></attribute>
      </attributes></itemtype>
      <itemtype code="Gadget" extends="GenericItem"><deployment table="Gadgets" typecode="25100"/><attributes>
        <attribute qualifier="code" type="java.lang.String"><modifiers optional="false" unique="true"/></attribute>
      </attributes></itemtype></itemtypes>`),
    ).toEqual(['warning mandatory-without-default rating']);
  });

  it('notes ordered and list ends of relations', () => {
    expect(
      problems(`<relations><relation code="Gadget2Media" localized="false"><deployment table="GadgetMedias" typecode="25101"/>
        <sourceElement type="Product" qualifier="products" cardinality="many" ordered="true"/>
        <targetElement type="Media" qualifier="medias" cardinality="many" collectiontype="list"/></relation></relations>`),
    ).toEqual(['info ordered-relation Product', 'info list-relation Media']);
  });
});
