import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildBeanIndex, parseBeansXml } from './beansXml';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex, type Location } from '../text';

describe('parseBeansXml', () => {
  const text = `<beans>
	<bean class="a.WarrantyData" extends="a.BaseData" abstract="true" deprecated="since 2211">
		<description>Shown in the storefront.</description>
		<property name="code" type="String"/>
		<property name="items" type="java.util.List&lt;a.ItemData>"/>
		<property name="map" type="java.util.Map<String, java.util.List<a.ItemData>>"/>
	</bean>
	<enum class="a.Badge"><value>NONE</value><value> GOLD </value></enum>
	<event class="a.OrderPlacedEvent" extends="de.hybris.platform.servicelayer.event.events.AbstractEvent"/>
</beans>`;
  const parsed = parseBeansXml(text, '/x/beans.xml', 'shopfacades');
  const lines = new LineIndex(text);
  const at = (l: Location) => text.slice(lines.offsetAt(l.range.start), lines.offsetAt(l.range.end));

  it('reads beans, enums and events', () => {
    expect(parsed.beans.map((b) => `${b.kind}:${b.className}`)).toEqual(['bean:a.WarrantyData', 'enum:a.Badge', 'event:a.OrderPlacedEvent']);
    expect(parsed.beans[0]).toMatchObject({
      extends: 'a.BaseData',
      abstract: true,
      deprecated: 'since 2211',
      description: 'Shown in the storefront.',
    });
    expect(parsed.beans[0]!.properties.map((p) => `${p.name}:${p.type}`)).toEqual([
      'code:String',
      'items:java.util.List<a.ItemData>',
      'map:java.util.Map<String, java.util.List<a.ItemData>>',
    ]);
    expect(parsed.beans[1]!.values.map((v) => v.name)).toEqual(['NONE', 'GOLD']);
  });

  it('records class names used in extends and property types, with positions', () => {
    expect(parsed.references.map((r) => r.className)).toEqual([
      'java.util.List',
      'a.ItemData',
      'java.util.Map',
      'java.util.List',
      'a.ItemData',
      'a.BaseData',
      'de.hybris.platform.servicelayer.event.events.AbstractEvent',
    ]);
    expect(at(parsed.references[1]!.location)).toBe('a.ItemData');
    expect(at(parsed.beans[0]!.location)).toBe('a.WarrantyData');
  });
});

describe('BeanIndex on fixtures/shop', () => {
  const index = buildBeanIndex(discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!));

  it('merges a bean extended by another extension', () => {
    const product = index.get('de.hybris.platform.commercefacades.product.data.ProductData')!;
    expect(product.declarations.map((d) => d.extension)).toEqual(['commercefacades', 'shopfacades']);
    expect(product.properties.map((p) => `${p.name}@${p.extension}`)).toEqual([
      'code@commercefacades',
      'name@commercefacades',
      'summary@commercefacades',
      'warranties@shopfacades',
    ]);
    expect(product.simpleName).toBe('ProductData');
  });

  it('finds where a bean is used as a property type', () => {
    expect(index.referencesTo('com.example.shop.facades.data.WarrantyData').map((r) => path.basename(r.location.file))).toEqual([
      'shopfacades-beans.xml',
    ]);
  });
});
