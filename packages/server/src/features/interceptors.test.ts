// Interceptors over the protocol: a type's hover in items.xml and on its Model class lists them by
// kind, in the order they run; an interceptor mapping's typeCode goes to the type, completes and
// is checked; Find References on a type lists its mappings.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompletionRequest, DefinitionRequest, HoverRequest, ReferencesRequest, type CompletionItem, type Location, type MarkupContent } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from '../serverHarness';

const shopcore = 'bin/custom/shop/shopcore';
const items = `${shopcore}/resources/shopcore-items.xml`;
const spring = `${shopcore}/resources/shopcore-spring.xml`;

let server: TestServer;

const where = (l: Location) => `${path.relative(HYBRIS_DIR, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;

async function hover(document: TestDocument, needle: string, inside = 1): Promise<string> {
  const result = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return (result?.contents as MarkupContent | undefined)?.value ?? '';
}

/** The interceptor lines of a hover, without the links. */
const interceptorLines = (markdown: string) =>
  markdown
    .slice(markdown.indexOf('**Interceptors**'))
    .split('\n')
    .filter((l) => l.startsWith('- '))
    .map((l) => l.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'));

describe('interceptors', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('a type\'s hover in items.xml lists them by kind, in the order they run, with what is replaced', async () => {
    const document = await server.open(items);
    expect(interceptorLines(await hover(document, 'code="ShopProduct"', 7))).toEqual([
      '- Init defaults: `shopProductDefaultsInterceptor` (on `Product`, shopcore)',
      '- Prepare: `shopProductPrepareInterceptor` (order -2147483648, shopcore); `productCodePrepareInterceptor` (on `Product`, order 1, shopcore)',
      '- Validate: `shopProductValidator` (shopcore)',
      '- Remove: inner bean `ProductRemoveInterceptor` (on `Product`, shopcore)',
      '- Not run: `mandatoryAttributesValidator` (validate), replaced by `shopProductValidator` (shopcore)',
    ]);
    expect(interceptorLines(await hover(document, 'code="Warranty"', 7))).toEqual([
      '- Prepare: `warrantyInterceptor` (order 10, shopcore)',
      '- Validate: `warrantyInterceptor` (order 10, shopcore); `mandatoryAttributesValidator` (on `Item`, core)',
    ]);
    await document.close();
  });

  it('the hover of a Model class lists them too', async () => {
    const java = await server.open(`${shopcore}/src/com/example/shop/core/interceptors/ProductRemoveInterceptor.java`);
    const text = await hover(java, 'ProductModel product', 2);
    expect(text).toMatch(/^\*\*Product\*\*: item type/);
    expect(interceptorLines(text)).toEqual([
      '- Init defaults: `shopProductDefaultsInterceptor` (shopcore)',
      '- Prepare: `productCodePrepareInterceptor` (order 1, shopcore)',
      '- Validate: `mandatoryAttributesValidator` (on `Item`, core)',
      '- Remove: inner bean `ProductRemoveInterceptor` (shopcore)',
    ]);
    await java.close();
  });

  it('a typeCode goes to the type, completes type codes and shows the type', async () => {
    const document = await server.open(spring);
    const definition = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at('value="Warranty"', 0, 8) })) as Location[];
    expect(definition.map(where)).toEqual([`${shopcore}/resources/shopcore-items.xml:32`]);
    // p:typeCode too.
    const p = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at('p:typeCode="ShopProduct"', 0, 13) })) as Location[];
    expect(p.map(where)).toEqual([`${shopcore}/resources/shopcore-items.xml:73`]);
    const completion = (await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: document.at('value="Warranty"', 0, 8) })) as CompletionItem[];
    expect(completion.map((c) => c.label)).toEqual(expect.arrayContaining(['Warranty', 'ShopProduct', 'Item']));
    expect(completion.map((c) => c.label)).not.toContain('java.lang.String');
    expect(interceptorLines(await hover(document, 'value="Warranty"', 8))).toHaveLength(2);
    // Find References from a typeCode: the type's mappings.
    const references = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at('value="Warranty"', 0, 8), context: { includeDeclaration: false } })) as Location[];
    expect(references.map(where)).toEqual([`${spring}:33`]);
    await document.close();
  });

  it('Find References on a type lists its mappings, the one by a Model constant too', async () => {
    const document = await server.open('bin/platform/ext/core/resources/core-items.xml');
    const references = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at('code="Product"', 0, 7), context: { includeDeclaration: false } })) as Location[];
    // In the registry's order. The core's productDefaultsMapping isn't a mapping: shopcore's bean of
    // that name replaces it, and takes its place (first, as the core context is read first).
    const mappings = references.map(where).filter((w) => w.includes('-spring.xml'));
    expect(mappings).toEqual([`${spring}:76`, `${spring}:41`, `${spring}:66`]);
    await document.close();
  });

  it('report a typeCode no extension declares, while editing', async () => {
    const document = await server.open(spring);
    await document.change(document.text.replace('value="Warranty"', 'value="Warrenty"'));
    const problems = await server.diagnostics(document.uri, (d) => d.some((p) => p.code === 'unknown-type'));
    const problem = problems.find((p) => p.code === 'unknown-type')!;
    expect(problem.message).toBe('No type "Warrenty" in the items.xml of the loaded extensions: this interceptor never runs');
    expect(problem.range.start.line).toBe(32);
    await document.change(document.text.replace('value="Warrenty"', 'value="Warranty"'));
    expect(await server.diagnostics(document.uri, (d) => !d.some((p) => p.code === 'unknown-type'))).toEqual([]);
    await document.close();
  });
});
