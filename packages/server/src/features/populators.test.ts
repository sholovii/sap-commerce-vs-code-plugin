// Converters and populators over the protocol: a converter's hover lists its populators in the
// order they run, with what other extensions add and take out; a configurable populator's, by
// option; a populator's, the converters it's in. In the context of the file the hover is in.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HoverRequest, type MarkupContent } from 'vscode-languageserver';
import { startServer, type TestDocument, type TestServer } from '../serverHarness';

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
