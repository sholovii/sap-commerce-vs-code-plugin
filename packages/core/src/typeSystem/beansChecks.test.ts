import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBeans } from './beansChecks';
import { BeanIndex, beansFilesOf, parseBeansXml } from './beansXml';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { readFileSync } from 'node:fs';
import { LineIndex } from '../text';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const fixtureFiles = beansFilesOf(discoverProject(findLayoutsInFolder(shop)[0]!)).map((f) => parseBeansXml(readFileSync(f.file, 'utf8'), f.file, f.extension));

/** Problems of `xml`, a beans.xml of the extension "gadgets" loaded after the fixture's, as `code text-at-location`. */
function problems(xml: string, classExists = (c: string) => c === 'com.example.gadgets.data.Helper'): string[] {
  const text = `<beans>\n${xml}\n</beans>`;
  const file = parseBeansXml(text, '/gadgets-beans.xml', 'gadgets');
  const lines = new LineIndex(text);
  return checkBeans(new BeanIndex([...fixtureFiles, file]), { isOwn: (e) => e === 'gadgets', classExists }).map(
    (p) => `${p.severity} ${p.code} ${text.slice(lines.offsetAt(p.location.range.start), lines.offsetAt(p.location.range.end))}`,
  );
}

describe('checkBeans', () => {
  it('accepts a clean bean and enum', () => {
    expect(
      problems(`<bean class="com.example.gadgets.data.GadgetData"><property name="code" type="String"/><property name="parts" type="java.util.List&lt;com.example.gadgets.data.PartData&gt;"/></bean>
        <bean class="com.example.gadgets.data.PartData"/>
        <enum class="com.example.gadgets.data.GadgetKind"><value>BIG</value><value>SMALL</value></enum>`),
    ).toEqual([]);
  });

  it('reports beans, enums, properties and values declared twice', () => {
    expect(
      problems(`<bean class="com.example.gadgets.data.GadgetData"><property name="code" type="String"/><property name="code" type="String"/></bean>
        <bean class="com.example.gadgets.data.GadgetData"/>
        <enum class="com.example.gadgets.data.GadgetKind"><value>BIG</value><value>BIG</value></enum>
        <enum class="com.example.gadgets.data.GadgetKind"/>`),
    ).toEqual([
      'error duplicate-property code',
      'hint duplicate-bean com.example.gadgets.data.GadgetData',
      'error duplicate-enum-value <value>BIG</value>',
      'hint duplicate-enum com.example.gadgets.data.GadgetKind',
    ]);
  });

  it('warns when another extension declared a property with another type', () => {
    expect(problems('<bean class="com.example.shop.facades.data.WarrantyData"><property name="years" type="String"/><property name="code" type="String"/></bean>')).toEqual([
      'warning duplicate-property years',
    ]);
  });

  it('reports Java keywords, unescaped < and >, and java.lang.', () => {
    expect(
      problems(`<bean class="com.example.gadgets.data.Box&lt;T>"><property name="default" type="java.util.List<String>"/><property name="label" type="java.lang.String"/></bean>`),
    ).toEqual([
      'warning unescaped-class com.example.gadgets.data.Box&lt;T>',
      'error keyword-property default',
      'error unescaped-less-than java.util.List<String>',
      'hint unescaped-greater-than java.util.List<String>',
      'hint java-lang-prefix java.lang.String',
    ]);
  });

  it('reports classes that are nowhere in a package of our own beans only', () => {
    expect(
      problems(`<bean class="com.example.gadgets.data.GadgetData" extends="com.example.gadgets.data.BaseData">
        <property name="helper" type="com.example.gadgets.data.Helper"/><property name="event" type="de.hybris.platform.servicelayer.event.events.AbstractEvent"/></bean>`),
    ).toEqual(['warning unknown-class com.example.gadgets.data.BaseData']);
  });

  it('checks no classes without the platform, whose beans are unknown then', () => {
    const file = parseBeansXml('<beans><bean class="com.example.gadgets.data.GadgetData" extends="com.example.gadgets.data.BaseData"/></beans>', '/gadgets-beans.xml', 'gadgets');
    const codes = checkBeans(new BeanIndex([file]), { isOwn: () => true, platformInstalled: false, classExists: () => false }).map((p) => p.code);
    expect(codes).not.toContain('unknown-class');
  });
});
