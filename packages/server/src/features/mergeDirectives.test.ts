// List and map merge directives over the protocol: the hover of a bean they change lists its list
// or map with what each added, in order; a directive's hover (on its id, or on a name in its
// depends-on) says what it adds where; a converter's populators include what a directive adds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HoverRequest, type MarkupContent } from 'vscode-languageserver';
import { startServer, type TestDocument, type TestServer } from '../serverHarness';

const shopcore = 'bin/custom/shop/shopcore/resources/shopcore-spring.xml';
const shopfacades = 'bin/custom/shop/shopfacades/resources/shopfacades-spring.xml';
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

describe('merge directives', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('the hover of a list lists what it holds and what each directive added, in order, in the core context and in a web context that changes it', async () => {
    const document = await server.open(shopcore);
    const text = await hover(document, 'id="defaultWarrantyChecks"', 0, 5);
    expect(section(text, '**Merged by list merge directives** (core context)')).toEqual([
      '1. `warrantyInterceptor` (shopcore)',
      '2. `shopProductPrepareInterceptor` (added by shopcore, moved in front of `productCodePrepareInterceptor`)',
      '3. `productCodePrepareInterceptor` (shopcore)',
      '4. `extrasWarrantyPopulator` (added by shopextras)',
      '5. `shopWarrantyPopulator` (added by shopfacades)',
      '- **Order not certain:** shopextras comes before shopfacades only because of the order the platform happens to load `shopextras` and `shopfacades` in: neither requires the other',
    ]);
    expect(section(text, '**List merge directives of the shopocc web context**').at(-1)).toBe('6. `warrantyController` (added by shopocc)');
    await document.close();
  });

  it('the hover of a map lists its entries, what a directive put in place of what, and a directive that changes nothing', async () => {
    const document = await server.open(shopcore);
    const text = await hover(document, 'id="warrantyChannels"', 0, 5);
    expect(section(text, '**Merged by map merge directives** (core context)')).toEqual([
      '- `EMAIL`: `warrantyReminderSettings` (added by shopcore, in place of `warrantyNotifier` (shopcore))',
      '- `LETTER`: a list of 2: `warrantyInterceptor` (shopcore), `shopProductValidator` (added by shopcore)',
    ]);
    expect(text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')).toContain('- Not applied: the map merge directive of shopocc: the shopocc web context has no MapMergeDirectiveBeanPostProcessor');
    await document.close();
  });

  it('a directive\'s hover, on its id or on its depends-on, says what it adds where', async () => {
    const document = await server.open(shopcore);
    const byId = section(await hover(document, 'id="shopWarrantyChecksDirective"', 0, 5), '**List merge directive** (core context)');
    expect(byId).toEqual(['- `defaultWarrantyChecks`: at 2 of 5, moved in front of `productCodePrepareInterceptor`']);
    // A directive without a name: on the name in its depends-on, before the bean that name stands for.
    const text = await hover(document, 'depends-on="warrantyNotifier"', 0, 13);
    expect(text).toMatch(/^\*\*List merge directive\*\* \(core context\): adds "sms" to the property `channels` of:/);
    expect(text).toContain('**warrantyNotifier**');
    expect(section(text, '**Merged by list merge directives** into `channels`')).toEqual(['1. "email" (shopcore)', '2. "sms" (added by shopcore)']);
    await document.close();
  });

  it('a directive by an alias is applied when it is made; one without depends-on and one of a web context say so', async () => {
    const facades = await server.open(shopfacades);
    expect(await hover(facades, 'id="facadesWarrantyChecksDirective"', 0, 5)).toContain("`warrantyChecks` isn't a bean name of the core context (an alias, or a bean of the parent context), so it's applied when this directive is made");
    expect(await hover(facades, 'id="unusedDirective"', 0, 5)).toContain('- nothing: it has no `depends-on`');
    await facades.close();
    const web = await server.open(webConfig);
    expect(await hover(web, 'id="occWarrantyChannelsDirective"', 0, 5)).toContain('changes nothing, as the shopocc web context has no MapMergeDirectiveBeanPostProcessor');
    await web.close();
  });

  it('a converter\'s populators include what a directive adds, before what modifyPopulatorList beans add', async () => {
    const document = await server.open(shopfacades);
    const text = await hover(document, 'ref="productConverter"', 0, 6);
    expect(section(text, '**Populators**')).toEqual([
      '1. `productStockPopulator` (added by shopfacades, a list merge directive)',
      '2. `shopWarrantyPopulator` (added by shopfacades)',
    ]);
    expect(section(text, '**Merged by list merge directives** into `populators`')).toEqual(['- shopfacades adds `productStockPopulator` (see the populators above)']);
    await document.close();
  });
});
