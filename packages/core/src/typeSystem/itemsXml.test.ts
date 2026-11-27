import { describe, expect, it } from 'vitest';
import { parseItemsXml } from './itemsXml';
import { LineIndex, type Location } from '../text';

const text = `<items>
	<atomictypes>
		<atomictype class="java.lang.String" extends="java.lang.Object"/>
	</atomictypes>
	<collectiontypes>
		<collectiontype code="StringList" elementtype="java.lang.String" type="list"/>
	</collectiontypes>
	<enumtypes>
		<enumtype code="Color" dynamic="true"><value code="RED"/><value code="BLUE"/></enumtype>
	</enumtypes>
	<maptypes>
		<maptype code="localized:java.lang.String" argumenttype="Language" returntype="java.lang.String"/>
	</maptypes>
	<relations>
		<relation code="Product2Warranty" localized="false">
			<sourceElement type="Product" qualifier="product" cardinality="one"/>
			<targetElement type="Warranty" qualifier="warranties" cardinality="many" collectiontype="set"/>
		</relation>
		<relation code="Hidden" localized="false">
			<sourceElement type="A" qualifier="a" cardinality="one" navigable="false"/>
			<targetElement type="B" qualifier="bs" cardinality="many"/>
		</relation>
	</relations>
	<itemtypes>
		<typegroup name="Warranty">
			<itemtype code="Warranty" extends="GenericItem" jaloclass="x.Warranty" abstract="true">
				<description>A warranty.</description>
				<deployment table="Warranties" typecode="25001"/>
				<attributes>
					<attribute qualifier="years" type="java.lang.Integer">
						<persistence type="property"/>
						<modifiers optional="false" unique="true"/>
						<defaultvalue>Integer.valueOf(2)</defaultvalue>
					</attribute>
				</attributes>
			</itemtype>
		</typegroup>
		<itemtype code="Product" autocreate="false" generate="false">
			<attributes>
				<attribute qualifier="extra" type="localized:java.lang.String" redeclare="true"/>
			</attributes>
		</itemtype>
	</itemtypes>
</items>`;
const parsed = parseItemsXml(text, '/x/items.xml', 'shopcore');
const lines = new LineIndex(text);
const textAt = (location: Location | undefined) =>
  location ? text.slice(lines.offsetAt(location.range.start), lines.offsetAt(location.range.end)) : undefined;

describe('parseItemsXml', () => {
  it('reads every kind of type declaration', () => {
    expect(parsed.types.map((t) => `${t.kind}:${t.code}:${t.creates}`)).toEqual([
      'atomic:java.lang.String:true',
      'collection:StringList:true',
      'enum:Color:true',
      'map:localized:java.lang.String:true',
      'relation:Product2Warranty:true',
      'relation:Hidden:true',
      'item:Warranty:true',
      'item:Product:false',
    ]);
  });

  it('keeps details of each kind', () => {
    const byCode = new Map(parsed.types.map((t) => [t.code, t]));
    expect(byCode.get('StringList')).toMatchObject({ elementType: 'java.lang.String', collectionType: 'list' });
    expect(byCode.get('Color')?.enumValues?.map((v) => v.code)).toEqual(['RED', 'BLUE']);
    expect(byCode.get('Color')?.dynamic).toBe(true);
    expect(byCode.get('localized:java.lang.String')).toMatchObject({ argumentType: 'Language', returnType: 'java.lang.String' });
    expect(byCode.get('Warranty')).toMatchObject({
      extends: 'GenericItem',
      abstract: true,
      jaloClass: 'x.Warranty',
      description: 'A warranty.',
      deployment: { table: 'Warranties', typecode: '25001' },
    });
  });

  it('reads attributes with persistence, modifiers and default value', () => {
    const years = parsed.attributes.find((a) => a.qualifier === 'years');
    expect(years).toMatchObject({
      owner: 'Warranty',
      type: 'java.lang.Integer',
      extension: 'shopcore',
      persistence: 'property',
      modifiers: { optional: 'false', unique: 'true' },
      defaultValue: 'Integer.valueOf(2)',
      redeclare: false,
    });
    expect(parsed.attributes.find((a) => a.qualifier === 'extra')).toMatchObject({ owner: 'Product', redeclare: true });
  });

  it('turns relation ends into attributes on the other type', () => {
    const fromRelation = parsed.attributes.filter((a) => a.relation === 'Product2Warranty');
    expect(fromRelation.map((a) => ({ owner: a.owner, qualifier: a.qualifier, type: a.type, many: a.many ?? false }))).toEqual([
      { owner: 'Warranty', qualifier: 'product', type: 'Product', many: false },
      { owner: 'Product', qualifier: 'warranties', type: 'Warranty', many: true },
    ]);
  });

  it('skips relation ends that are not navigable', () => {
    expect(parsed.attributes.filter((a) => a.relation === 'Hidden').map((a) => `${a.owner}.${a.qualifier}`)).toEqual(['A.bs']);
  });

  it('records where declarations and references are', () => {
    expect(textAt(parsed.types.find((t) => t.code === 'Warranty')?.location)).toBe('Warranty');
    expect(textAt(parsed.attributes.find((a) => a.qualifier === 'years')?.location)).toBe('years');
    const roles = parsed.references.map((r) => `${r.role}:${r.code}`);
    expect(roles).toEqual(
      expect.arrayContaining([
        'extends:java.lang.Object',
        'element-type:java.lang.String',
        'argument-type:Language',
        'return-type:java.lang.String',
        'relation-end:Product',
        'relation-end:Warranty',
        'extends:GenericItem',
        'attribute-type:java.lang.Integer',
        'attribute-type:localized:java.lang.String',
      ]),
    );
    const extendsGeneric = parsed.references.find((r) => r.role === 'extends' && r.code === 'GenericItem');
    expect(textAt(extendsGeneric?.location)).toBe('GenericItem');
  });

  it('returns nothing for an empty or broken file', () => {
    expect(parseItemsXml('', '/x', 'e').types).toEqual([]);
    expect(parseItemsXml('<items><itemtypes><itemtype extends="X"/>', '/x', 'e').types).toEqual([]);
  });
});
