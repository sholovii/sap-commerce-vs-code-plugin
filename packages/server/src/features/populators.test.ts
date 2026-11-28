// Converters and populators over the protocol: a converter's hover lists its populators in the
// order they run, with what other extensions add and take out; a configurable populator's, by
// option; a populator's, the converters it's in. In the context of the file the hover is in.
import { parseSpringXml, PopulatorIndex, SpringIndex, type SpringContext, type SpringFile } from '@vscode-hybris/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HoverRequest, type MarkupContent } from 'vscode-languageserver';
import { startServer, type TestDocument, type TestServer } from '../serverHarness';
import { populatorsMarkdown } from './populators';

const shopfacades = 'bin/custom/shop/shopfacades/resources/shopfacades-spring.xml';
const commercefacades = 'bin/modules/commerce-services/commercefacades/resources/commercefacades-spring.xml';
const webConfig = 'bin/custom/shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml';

let server: TestServer;

async function hover(document: TestDocument, needle: string, nth = 0, inside = 1): Promise<string> {
  const result = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, nth, inside) });
  return (result?.contents as MarkupContent | undefined)?.value ?? '';
}

/** The lines of a hover from a heading on, without the links, up to the next blank line after the list. */
const section = (markdown: string, heading: string) => {
  const start = markdown.indexOf(heading);
  if (start < 0) return [];
  return markdown
    .slice(start)
    .split('\n')
    .slice(2)
    .filter((l, i, all) => all.slice(0, i + 1).every((x) => x !== ''))
    .map((l) => l.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
};

describe('populators', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('a converter\'s hover lists its populators in order, with what other extensions add and take out', async () => {
    const document = await server.open(shopfacades);
    // On the ref of a modification: the converter it changes.
    const text = await hover(document, 'ref="productSearchConverter"', 0, 6);
    expect(section(text, '**Populators**')).toEqual([
      '1. `productBasicPopulator` (commercefacades)',
      '2. `extrasWarrantyPopulator` (added by shopextras)',
      '3. `productStockPopulator` (added by shopfacades)',
      '- Taken out: `productPricePopulator` (commercefacades), by shopfacades',
      '- Declared twice: `productBasicPopulator`; the converter keeps the first',
      '- **Order not certain:** shopextras (add `extrasWarrantyPopulator`) comes before shopfacades (add `productStockPopulator`, remove `productPricePopulator`) only because of the order the platform happens to load `shopextras` and `shopfacades` in: neither requires the other',
    ]);
    expect(text).toContain('in the order they run (core context)');
    // The child gets the parent's list (merge="true") and the parent's changes.
    expect(section(await hover(document, 'id="shopProductSearchConverter"', 0, 5), '**Populators**').slice(0, 5)).toEqual([
      '1. `productBasicPopulator` (commercefacades, from `defaultProductSearchConverter`)',
      '2. `shopWarrantyPopulator` (shopfacades)',
      '3. inner bean `WarrantyBadgePopulator` (shopfacades)',
      '4. `extrasWarrantyPopulator` (added by shopextras)',
      '5. `productStockPopulator` (added by shopfacades)',
    ]);
    await document.close();
  });

  it('a configurable populator\'s hover lists its options; a populator\'s, the converters it\'s in', async () => {
    const document = await server.open(shopfacades);
    expect(section(await hover(document, 'ref="productConfiguredPopulator"', 0, 6), '**Populators by option**')).toEqual([
      '- `BASIC`: `productBasicPopulatorList` (commercefacades)',
      '- `PRICE`: `shopPricePopulator` (added by shopfacades, in place of `productPricePopulator`)',
      '- `WARRANTY`: `shopWarrantyPopulator` (added by shopfacades)',
    ]);
    // shopWarrantyPopulator: in two converters, a populator list (which is in the configurable populator) and the configurable populator, in the context's order.
    expect(section(await hover(document, 'id="shopWarrantyPopulator"', 0, 5), '**Runs in**')).toEqual([
      '- `defaultProductConverter` (2 of 2)',
      '- `defaultProductBasicPopulatorList` (2 of 2); that is in `defaultProductConfiguredPopulator` (option `BASIC`)',
      '- `defaultProductConfiguredPopulator` (option `WARRANTY`)',
      '- `shopProductSearchConverter` (2 of 5)',
    ]);
    await document.close();
  });

  it('in a web context: its own converter, and the changes the web context doesn\'t apply', async () => {
    const document = await server.open(webConfig);
    const text = await hover(document, 'ref="productSearchConverter"', 0, 6);
    expect(text).toContain('in the order they run (shopocc web context)');
    expect(section(text, '**Populators**')).toEqual([
      '1. `productBasicPopulator` (commercefacades, from `defaultProductSearchConverter`)',
      '2. `productPricePopulator` (commercefacades, from `defaultProductSearchConverter`)',
      '- Declared twice: `productBasicPopulator`; the converter keeps the first',
      '- Not applied: shopocc (add `shopWarrantyPopulator`): the shopocc web context has no ModifyPopulatorListBeanPostProcessor',
      "- The core context's `productSearchConverter` is another bean, which 2 modifications change; they don't reach this one",
    ]);
    await document.close();
  });

  it('a bean that is neither gets no such lines', async () => {
    const document = await server.open(commercefacades);
    const text = await hover(document, 'alias="productSearchConverter"', 0, 7);
    expect(text).toContain('**Populators**');
    expect(await hover(document, 'ref="productBasicPopulatorList"', 0, 6)).toContain('**Runs in**');
    await document.close();
    const own = await server.open(shopfacades);
    const facade = await hover(own, 'ref="warrantyService"', 0, 6);
    expect(facade).not.toContain('**Populators**');
    expect(facade).not.toContain('**Runs in**');
    await own.close();
  });
});

/** A core context with a converter, and a web context with these beans: the hover's lines on a name there, without the links. */
function webHover(webBeans: string, name: string): string[] {
  const beans = 'xmlns="http://www.springframework.org/schema/beans"';
  const platform = parseSpringXml(
    `<beans ${beans}>
	<bean class="de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor"/>
	<bean id="abstractPopulatingConverter" class="de.hybris.platform.converters.impl.AbstractPopulatingConverter" abstract="true"/>
	<bean id="modifyPopulatorList" class="de.hybris.platform.converters.impl.ModifyPopulatorList" abstract="true"/>
	<bean id="a" class="x.A"/><bean id="b" class="x.B"/>
	<bean id="currencyConverter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
</beans>`,
    '/p/platform-spring.xml',
    'platformservices',
  );
  const web = parseSpringXml(`<beans ${beans}>${webBeans}</beans>`, '/w/web/webroot/WEB-INF/web-spring.xml', 'shopstorefront');
  const files = new Map<string, SpringFile>([
    [platform.file, platform],
    [web.file, web],
  ]);
  const contexts: SpringContext[] = [
    { id: 'core', kind: 'core', label: 'core context', files: [platform.file] },
    { id: 'web:shopstorefront', kind: 'web', label: 'shopstorefront web context', extension: 'shopstorefront', parent: 'core', files: [web.file] },
  ];
  const index = new PopulatorIndex(new SpringIndex(contexts, files, () => true), () => undefined);
  return populatorsMarkdown(index, 'web:shopstorefront', name).map((l) => l.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));
}

describe('populators: a web context\'s modifications', () => {
  const processor = '<bean class="de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor"/>';
  const ofCore = '<bean parent="modifyPopulatorList"><property name="list" ref="currencyConverter"/><property name="add" ref="b"/></bean>';
  const parented = `<bean id="parentedConverter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="parentedConverter"/><property name="add" ref="b"/></bean>`;

  it('says a web context can\'t change a converter of the core context, also with a post processor of its own', () => {
    for (const beans of [ofCore, processor + ofCore]) {
      expect(webHover(beans, 'currencyConverter')).toEqual([
        '**Populators**, in the order they run (core context):',
        '',
        '1. `a` (platformservices)',
        "- Not applied: shopstorefront (add `b`): its list is a bean of the core context, which a web context can't change, even with a ModifyPopulatorListBeanPostProcessor of its own",
      ]);
    }
  });

  it('says the web application doesn\'t start when its post processor meets a parent of the core context', () => {
    expect(webHover(processor + parented, 'parentedConverter')).toContain(
      "- Not applied: shopstorefront (add `b`): the web application doesn't start: its ModifyPopulatorListBeanPostProcessor looks up the parent of every converter and populator list in the shopstorefront web context only, and `parentedConverter`'s parent `abstractPopulatingConverter` is a bean of the core context (NoSuchBeanDefinitionException)",
    );
    expect(webHover(parented, 'parentedConverter')).toContain('- Not applied: shopstorefront (add `b`): the shopstorefront web context has no ModifyPopulatorListBeanPostProcessor');
  });
});
