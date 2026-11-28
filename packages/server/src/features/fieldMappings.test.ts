// OCC field-level mappings over the protocol: a field goes to its property in beans.xml, has a
// hover and Find References; a level goes to the mappings that define it; a value completes with
// the fields and levels of the DTO at the cursor's depth; Find References on a property of
// beans.xml lists the mappings that name it; a field the DTO lacks is reported while editing.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompletionRequest, DefinitionRequest, HoverRequest, ReferencesRequest, type CompletionItem, type Location, type MarkupContent } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from '../serverHarness';

const mappings = 'bin/custom/shop/shopocc/web/webroot/WEB-INF/config/v2/dto-level-mappings-v2-spring.xml';
const facadesSpring = 'bin/modules/commerce-services/commercefacades/resources/commercefacades-spring.xml';
const facadesBeans = 'bin/modules/commerce-services/commercefacades/resources/commercefacades-beans.xml';
const occBeans = 'bin/custom/shop/shopocc/resources/shopocc-beans.xml';

let server: TestServer;

const where = (l: Location) => `${path.relative(HYBRIS_DIR, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;
const withoutLinks = (markdown: string) => markdown.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');

async function hover(document: TestDocument, needle: string, inside = 1): Promise<string> {
  const result = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return withoutLinks((result?.contents as MarkupContent | undefined)?.value ?? '');
}

async function definition(document: TestDocument, needle: string, inside = 1): Promise<string[]> {
  const result = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) })) as Location[] | null;
  return (result ?? []).map(where);
}

async function references(document: TestDocument, needle: string, inside = 1, includeDeclaration = false): Promise<string[]> {
  const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), context: { includeDeclaration } })) as Location[] | null;
  return (result ?? []).map(where);
}

async function completion(document: TestDocument, needle: string, inside: number): Promise<string[]> {
  const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return ((result ?? []) as CompletionItem[]).map((i) => i.label);
}

/** The line of the first occurrence of `needle` in a fixture file (1-based). */
const lineOf = (document: TestDocument, needle: string) => document.text.slice(0, document.text.indexOf(needle)).split('\n').length;

describe('OCC field-level mappings', () => {
  beforeAll(async () => {
    server = await startServer();
    // The price DTO is only in a jar: its fields come once the jars are read.
    await server.settled();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('a field goes to its property in beans.xml, also one a superclass declares or another extension adds', async () => {
    const document = await server.open(mappings);
    const beans = await server.open(occBeans);
    expect(await definition(document, 'BASIC,years,type', 7)).toEqual([`${occBeans}:${lineOf(beans, 'name="years"')}`]);
    // ShopProductWsDTO extends ProductWsDTO; warrantyYears is added to it by shopocc, code declared by commercefacades.
    expect(await definition(document, 'code, name, warrantyYears', 13)).toEqual([`${occBeans}:${lineOf(beans, 'name="warrantyYears"')}`]);
    const facades = await server.open(facadesBeans);
    const productCode = facades.text.indexOf('name="code"', facades.text.indexOf('ProductWsDTO'));
    expect(await definition(document, 'code, name, warrantyYears', 1)).toEqual([`${facadesBeans}:${facades.text.slice(0, productCode).split('\n').length}`]);
    await Promise.all([document.close(), beans.close(), facades.close()]);
  });

  it('the hover of a field says its type, where it\'s declared and how often mappings name it; of a class file\'s field, that class', async () => {
    const document = await server.open(mappings);
    const years = await hover(document, 'BASIC,years,type', 7);
    expect(years).toMatch(/^\*\*WarrantyWsDTO\.years\*\*: `int`\n\nDeclared in shopocc\./);
    expect(years).toContain('Named 2 times in field-level mappings.');
    const inherited = await hover(document, 'code, name, warrantyYears', 1);
    expect(inherited).toContain('A field of `ShopProductWsDTO`, inherited from `ProductWsDTO`.');
    // The price is a class only commercefacades' jar has; priceType is its superclass's.
    const priceType = await hover(document, 'priceType', 2);
    expect(priceType).toMatch(/^\*\*AbstractPriceWsDTO\.priceType\*\*: `java.lang.String`\n\nA field of the class file of `de.hybris.platform.commercewebservicescommons.dto.product.AbstractPriceWsDTO`\./);
    await document.close();
  });

  it('a level\'s hover lists the mappings that define it for its class, joined, or says how OCC makes one no mapping defines', async () => {
    const document = await server.open(mappings);
    // ProductWsDTO's DEFAULT: the core context's mapping and shopocc's, joined.
    const joined = await hover(document, 'key="DEFAULT" value="warrantyYears"', 6);
    expect(joined).toContain('**Level DEFAULT** of `ProductWsDTO`');
    expect(joined).toContain('Defined by these mappings, joined into one list:');
    expect(joined).toContain('- productWsDTOFieldSetLevelMapping (commercefacades): `BASIC,price(currencyIso,value)`');
    expect(joined).toContain('- shopoccProductWsDTOFieldSetLevelMapping (shopocc): `warrantyYears`');
    // A level of its own, used from another DTO's mapping.
    expect(await hover(document, 'product(EXTENDED)', 9)).toContain('- shopoccProductWsDTOFieldSetLevelMapping (shopocc): `DEFAULT,summary`');
    // The price has no mapping.
    expect(await hover(document, 'price(BASIC', 7)).toContain("No mapping defines it: OCC takes the fields `PriceWsDTO` declares itself (not its superclasses', nor static or final ones).");
    await document.close();
  });

  it('a level goes to the mappings that define it; Find References on a field lists the mappings that name it', async () => {
    const document = await server.open(mappings);
    const facades = await server.open(facadesSpring);
    const facadesDefault = `${facadesSpring}:${lineOf(facades, 'key="DEFAULT"')}`;
    expect(await definition(document, 'product(EXTENDED)', 9)).toEqual([`${mappings}:${lineOf(document, 'key="EXTENDED"')}`]);
    // On a key: the other mappings of the class that define it.
    expect(await definition(document, 'key="DEFAULT" value="warrantyYears"', 6)).toEqual([facadesDefault]);
    expect(await references(document, 'BASIC,years,type', 7)).toEqual([`${mappings}:${lineOf(document, 'BASIC,years,type')}`, `${mappings}:${lineOf(document, 'warranties(BASIC,years)')}`]);
    await Promise.all([document.close(), facades.close()]);
  });

  it('Find References on a property of beans.xml lists the mappings that name it, by the class that declares it', async () => {
    const facades = await server.open(facadesBeans);
    const productCode = facades.text.indexOf('name="code"', facades.text.indexOf('ProductWsDTO'));
    const at = facades.text.slice(0, productCode).split('\n').length;
    const document = await server.open(mappings);
    const facadesSpringDoc = await server.open(facadesSpring);
    const result = await server.client.sendRequest(ReferencesRequest.type, {
      textDocument: facades.textDocument,
      position: { line: at - 1, character: facades.text.split('\n')[at - 1]!.indexOf('code') + 1 },
      context: { includeDeclaration: false },
    });
    // commercefacades' BASIC, and ShopProductWsDTO's BASIC and SUMMARY (code is ProductWsDTO's).
    expect((result ?? []).map(where).sort()).toEqual(
      [`${facadesSpring}:${lineOf(facadesSpringDoc, 'key="BASIC" value="code,name"')}`, `${mappings}:${lineOf(document, 'code, name, warrantyYears')}`, `${mappings}:${lineOf(document, 'code,warrantyYears')}`].sort(),
    );
    await Promise.all([facades.close(), document.close(), facadesSpringDoc.close()]);
  });

  it('a value completes with the fields and levels of the DTO at the cursor\'s depth', async () => {
    const document = await server.open(mappings);
    // In warranties(…): WarrantyWsDTO's fields and levels.
    expect(await completion(document, 'warranties(BASIC,years)', 17)).toEqual(['code', 'name', 'years', 'type', 'BASIC', 'DEFAULT', 'FULL']);
    // In product(…): ProductWsDTO, with its own level EXTENDED.
    expect(await completion(document, 'product(EXTENDED)', 8)).toEqual(['code', 'name', 'summary', 'price', 'warrantyYears', 'BASIC', 'DEFAULT', 'FULL', 'EXTENDED']);
    // At the top of OrderEntryWsDTO's value.
    expect(await completion(document, 'value="entryNumber', 7)).toEqual(['entryNumber', 'quantity', 'product', 'BASIC', 'DEFAULT', 'FULL']);
    // In a map's parentheses: nothing is known.
    expect(await completion(document, 'byCode(()(FULL))', 10)).toEqual([]);
    await document.close();
  });

  it('report a field the DTO lacks while editing, also one in parentheses, and nothing once it\'s right', async () => {
    const document = await server.open(mappings);
    await document.change(document.text.replace('warranties(BASIC,years)', 'warranties(BASIC,yaers)'));
    const problems = await server.diagnostics(document.uri, (d) => d.some((p) => p.code === 'unknown-field'));
    const problem = problems.find((p) => p.code === 'unknown-field')!;
    expect(problem.message).toBe('No field "yaers" in WarrantyWsDTO or its superclasses: a request whose fields reach this level fails with "Incorrect field:\'yaers\'" (400 Bad Request with OCC\'s default error settings)');
    expect(problem.range.start.line + 1).toBe(lineOf(document, 'warranties(BASIC,yaers)'));
    expect(await hover(document, 'yaers', 2)).toContain('**yaers**: no field of `WarrantyWsDTO` or its superclasses.');
    await document.change(document.text.replace('warranties(BASIC,yaers)', 'warranties(BASIC,years)'));
    expect(await server.diagnostics(document.uri, (d) => !d.some((p) => p.code === 'unknown-field'))).toEqual([]);
    await document.close();
  });
});
