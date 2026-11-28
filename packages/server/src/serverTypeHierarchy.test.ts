// The Type Hierarchy view over the protocol: prepare from each place a type is named, then the
// supertypes and subtypes of the items it gives.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TypeHierarchyPrepareRequest,
  TypeHierarchySubtypesRequest,
  TypeHierarchySupertypesRequest,
  type TypeHierarchyItem,
} from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { ITEM_TYPE_AT_REQUEST } from './protocol';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from './serverHarness';

const shopcore = 'bin/custom/shop/shopcore';

let server: TestServer;

beforeAll(async () => {
  server = await startServer();
  await server.settled();
});

afterAll(() => server.stop());

/** An item as `name (detail) file:line`, the file relative to the fixture's hybris folder. */
const shown = (item: TypeHierarchyItem) => `${item.name} (${item.detail}) ${path.relative(HYBRIS_DIR, URI.parse(item.uri).fsPath)}:${item.selectionRange.start.line + 1}`;

async function prepare(document: TestDocument, needle: string, inside?: number): Promise<TypeHierarchyItem[] | null> {
  return server.client.sendRequest(TypeHierarchyPrepareRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
}

async function prepared(document: TestDocument, needle: string, inside?: number): Promise<TypeHierarchyItem> {
  const items = await prepare(document, needle, inside);
  expect(items).toHaveLength(1);
  return items![0]!;
}

const supertypes = (item: TypeHierarchyItem) => server.client.sendRequest(TypeHierarchySupertypesRequest.type, { item });
const subtypes = (item: TypeHierarchyItem) => server.client.sendRequest(TypeHierarchySubtypesRequest.type, { item });

describe('Type Hierarchy', () => {
  it('is registered for XML, ImpEx and query files, not for Java', () => {
    const registration = server.registrations.find((r) => r.method === TypeHierarchyPrepareRequest.method);
    const languages = (registration?.registerOptions as { documentSelector: { language: string }[] }).documentSelector.map((s) => s.language);
    expect(languages).toEqual(expect.arrayContaining(['hybris-items-xml', 'impex', 'flexiblesearch', 'polyglotquery']));
    expect(languages).not.toContain('java');
  });

  it('starts from a type in items.xml: one item for a type several files declare, with its supertypes and subtypes', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const product = await prepared(items, '"Product" autocreate', 2);
    expect(shown(product)).toBe('Product (core · extended in catalog, commerceservices, shopcore) bin/platform/ext/core/resources/core-items.xml:74');
    expect(product.selectionRange).toEqual(product.range);

    const up = await supertypes(product);
    expect(up!.map(shown)).toEqual(['GenericItem (core) bin/platform/ext/core/resources/core-items.xml:44']);
    const chain = [up![0]!];
    for (let next = await supertypes(chain.at(-1)!); next?.length; next = await supertypes(chain.at(-1)!)) chain.push(next[0]!);
    expect(chain.map((i) => i.name)).toEqual(['GenericItem', 'LocalizableItem', 'ExtensibleItem', 'Item']);

    const down = await subtypes(product);
    expect(down!.map(shown)).toEqual(['ShopProduct (shopcore) bin/custom/shop/shopcore/resources/shopcore-items.xml:73']);
    expect(await subtypes(down![0]!)).toEqual([]);
  });

  it('lists the subtypes of GenericItem by name, and goes from extends to the supertype', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const generic = await prepared(items, 'extends="GenericItem"', 'extends="'.length + 1);
    expect(generic.name).toBe('GenericItem');
    const names = (await subtypes(generic))!.map((i) => i.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toEqual(expect.arrayContaining(['Catalog', 'CatalogVersion', 'Category', 'CronJob', 'Job', 'Language', 'Media', 'Product', 'Trigger', 'User', 'Warranty']));
    // A type in an extension nothing loads isn't in the type system.
    expect(names).not.toContain('UnusedThing');
  });

  it('shows the extension that adds to a type, and a relation and an enum as items without a hierarchy in the fixture', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    const warranty = await prepared(items, 'type="Warranty"', 'type="'.length + 1);
    expect(shown(warranty)).toBe('Warranty (shopcore · extended in shopextras) bin/custom/shop/shopcore/resources/shopcore-items.xml:32');
    // The fixture has no Link and no EnumerationValue: nothing above them.
    const relation = await prepared(items, '"Product2WarrantyRelation"', 2);
    expect(relation.detail).toBe('shopcore');
    expect(await supertypes(relation)).toEqual([]);
    const enumType = await prepared(items, '"ArticleApprovalStatus" autocreate="false"', 2);
    expect(shown(enumType)).toBe('ArticleApprovalStatus (core · extended in shopcore) bin/platform/ext/core/resources/core-items.xml:20');
  });

  it('gives no hierarchy for collection, map and atomic types, or an attribute', async () => {
    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    expect(await prepare(items, '"WarrantyCodeList"', 2)).toBeNull();
    expect(await prepare(items, '"WarrantyTermsMap"', 2)).toBeNull();
    expect(await prepare(items, 'type="java.lang.Boolean"', 'type="'.length + 1)).toBeNull();
    expect(await prepare(items, 'qualifier="warrantyYears"', 'qualifier="'.length + 1)).toBeNull();
  });

  it('starts from an ImpEx header', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/sampledata-products.impex`);
    const item = await prepared(impex, 'ShopProduct;code');
    expect(shown(item)).toBe('ShopProduct (shopcore) bin/custom/shop/shopcore/resources/shopcore-items.xml:73');
    expect((await supertypes(item))!.map((i) => i.name)).toEqual(['Product']);
  });

  it('starts from a query file', async () => {
    const query = await server.open(`${shopcore}/resources/queries/warranties-by-type.fxs`);
    expect((await prepared(query, 'Product AS p')).name).toBe('Product');
    expect((await prepared(query, 'Warranty AS w')).name).toBe('Warranty');
    // An alias isn't a type.
    expect(await prepare(query, '{w:code}', 1)).toBeNull();
  });

  it('starts from Backoffice config', async () => {
    const config = await server.open(`${shopcore}/resources/shopcore-backoffice-config.xml`);
    expect((await prepared(config, 'type="Warranty" component="listview"', 'type="'.length + 1)).name).toBe('Warranty');
    expect((await prepared(config, 'parent="GenericItem"', 'parent="'.length + 1)).name).toBe('GenericItem');
  });

  it('answers Show Item Type Hierarchy in Java: a Model class, a type in a query string, the generated class itself', async () => {
    const java = await server.open(`${shopcore}/src/com/example/shop/core/warranty/HierarchyProbe.java`, {
      text: [
        'package com.example.shop.core.warranty;',
        '',
        'import de.hybris.platform.core.model.product.ProductModel;',
        '',
        'public class HierarchyProbe {',
        '  private static final String QUERY = "SELECT {pk} FROM {ShopProduct}";',
        '  private ProductModel product;',
        '  private String name;',
        '}',
        '',
      ].join('\n'),
    });
    const at = (needle: string, inside?: number) => server.client.sendRequest(ITEM_TYPE_AT_REQUEST, { textDocument: java.textDocument, position: java.at(needle, 0, inside) });
    const model = await at('ProductModel product');
    expect(model?.code).toBe('Product');
    expect(path.relative(HYBRIS_DIR, URI.parse(model!.location.uri).fsPath)).toBe('bin/platform/ext/core/resources/core-items.xml');
    expect(model!.location.range.start.line + 1).toBe(74);
    expect((await at('ShopProduct}'))?.code).toBe('ShopProduct');
    expect(await at('String name')).toBeNull();

    const generated = await server.open('bin/platform/bootstrap/gensrc/com/example/shop/core/model/WarrantyModel.java');
    const inGenerated = await server.client.sendRequest(ITEM_TYPE_AT_REQUEST, { textDocument: generated.textDocument, position: { line: 0, character: 0 } });
    expect(inGenerated?.code).toBe('Warranty');

    // The item the view starts from at that location is the same type.
    const items = await server.open(URI.parse(model!.location.uri).fsPath);
    const item = await server.client.sendRequest(TypeHierarchyPrepareRequest.type, { textDocument: items.textDocument, position: model!.location.range.start });
    expect(item?.[0]?.name).toBe('Product');
  });

  it('gives no hierarchy, and no error, for an unknown name or a type only the edited document has', async () => {
    const impex = await server.open(`${shopcore}/resources/shopcore/import/probe.impex`, { text: 'INSERT_UPDATE NoSuchType;code[unique=true]\n;x\n' });
    expect(await prepare(impex, 'NoSuchType')).toBeNull();

    const items = await server.open(`${shopcore}/resources/shopcore-items.xml`);
    // Asked before the index takes in the edit (300 ms after it).
    await items.change(items.text.replace('<itemtypes>', '<itemtypes>\n\t\t<itemtype code="Gadget" extends="GenericItem" autocreate="true" generate="true"/>'));
    expect(await prepare(items, '"Gadget"', 2)).toBeNull();
    await items.change(items.text.replace(/\n\t\t<itemtype code="Gadget"[^\n]*/, ''));
    await items.close();
  });

  it('answers an item whose type is gone, or that is no item of ours, with nothing', async () => {
    const gone: TypeHierarchyItem = { name: 'Gone', kind: 5, uri: URI.file(HYBRIS_DIR).toString(), range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, data: { hybrisDir: HYBRIS_DIR, code: 'Gone' } };
    expect(await supertypes(gone)).toEqual([]);
    expect(await subtypes(gone)).toEqual([]);
    expect(await subtypes({ ...gone, data: { hybrisDir: '/elsewhere', code: 'Product' } })).toEqual([]);
    expect(await subtypes({ ...gone, data: undefined })).toEqual([]);
  });
});
