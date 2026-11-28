// Type localization files over the protocol: Go to Definition from a key to items.xml, the hover of
// a key, completion in a key, Find References and the names in items.xml, the checks, and that
// the configuration properties' features leave these files alone.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompletionRequest, DefinitionRequest, DidChangeConfigurationNotification, HoverRequest, ReferencesRequest, type CompletionItem, type Diagnostic, type Location, type MarkupContent } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from '../serverHarness';

const shopcore = 'bin/custom/shop/shopcore';
const en = `${shopcore}/resources/localization/shopcore-locales_en.properties`;
const de = `${shopcore}/resources/localization/shopcore-locales_de.properties`;
const items = `${shopcore}/resources/shopcore-items.xml`;

let server: TestServer;

const where = (l: Location) => `${path.relative(HYBRIS_DIR, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;

async function definition(document: TestDocument, needle: string, inside = 1): Promise<string[]> {
  const result = (await server.client.sendRequest(DefinitionRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) })) as Location[] | null;
  return (result ?? []).map(where);
}

async function hover(document: TestDocument, needle: string, inside = 1): Promise<string | undefined> {
  const result = await server.client.sendRequest(HoverRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside) });
  return (result?.contents as MarkupContent | undefined)?.value;
}

async function references(document: TestDocument, needle: string, inside = 1, includeDeclaration = false): Promise<string[]> {
  const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at(needle, 0, inside), context: { includeDeclaration } })) as Location[] | null;
  return (result ?? []).map(where);
}

async function completion(document: TestDocument, typed: string): Promise<string[] | null> {
  await document.change(`${document.text}${typed}`);
  const lines = `${document.text}${typed}`.split('\n');
  const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: document.textDocument, position: { line: lines.length - 1, character: lines.at(-1)!.length } });
  if (!result) return null;
  return ((Array.isArray(result) ? result : result.items) as CompletionItem[]).map((i) => i.label);
}

/** The keys among references: those in localization files. */
const keys = (found: string[]) => found.filter((f) => f.includes('/localization/'));

describe('type localization files', () => {
  beforeAll(async () => {
    server = await startServer();
    await server.log('type localization files');
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('go from a key to the type, attribute or enum value in items.xml, from each part of it', async () => {
    const file = await server.open(en);
    expect(await definition(file, 'type.Warranty.name', 6)).toEqual([`${items}:32`]);
    expect(await definition(file, 'type.Warranty.name', 15)).toEqual([`${items}:32`]);
    expect(await definition(file, 'type.warranty.code.name', 15)).toEqual([`${items}:35`]);
    expect(await definition(file, 'type.WarrantyType.STANDARD.name', 20)).toEqual([`${items}:10`]);
    expect(await definition(file, 'type.Product.warrantyYears.name', 6)).toEqual(['bin/platform/ext/core/resources/core-items.xml:74']);
    expect(await definition(file, 'type.Product.warrantyYears.name', 15)).toEqual([`${items}:68`]);
    // Not a type's key.
    expect(await definition(file, 'warranty.reminder.subject')).toEqual([]);
    await file.close();
  });

  it('show what a key names and its value in every language found', async () => {
    const file = await server.open(en);
    const type = await hover(file, 'type.Warranty.name', 6);
    expect(type).toMatch(/^\*\*Warranty\*\*: item type, created in \[shopcore\]\(.*shopcore-items\.xml#L32\)\n\nNames: \[de\]\(.*shopcore-locales_de\.properties#L1\) Garantie · \[en\]\(.*shopcore-locales_en\.properties#L2\) Warranty$/);
    expect(await hover(file, 'type.warranty.code.name', 15)).toMatch(/^\*\*Warranty\.code\*\*: attribute, in \[shopcore\]\(.*#L35\)\n\nNames: \[en\]\(.*#L4\) Code$/);
    expect(await hover(file, 'type.ShopProduct.refurbished.description', 20)).toMatch(/Descriptions: \[en\]\(.*#L12\) Sold again after a repair$/);
    // The configuration properties' hover doesn't answer here.
    expect(await hover(file, 'warranty.reminder.subject')).toBeUndefined();
    await file.close();
    // A key on a supertype names the attribute of a subtype too.
    const core = await server.open('bin/platform/ext/core/resources/localization/core-locales_en.properties');
    expect(await hover(core, 'type.Product.code.name', 15)).toMatch(/^\*\*Product\.code\*\*: attribute, in \[core\]\(.*core-items\.xml#L\d+\)\n\nNames: \[de\]\(.*core-locales_de\.properties#L2\) Artikelnummer · \[en\]\(.*core-locales_en\.properties#L2\) Article number$/);
    await core.close();
  });

  it('complete types, then attributes, enum values and the field', async () => {
    const types = await server.open(en);
    expect(await completion(types, 'type.Warr')).toEqual(expect.arrayContaining(['Warranty', 'WarrantyType', 'WarrantyCodeList']));
    await types.close();
    const members = await server.open(en);
    const labels = await completion(members, 'type.WarrantyType.');
    expect(labels).toEqual(expect.arrayContaining(['name', 'description', 'STANDARD', 'EXTENDED']));
    await members.close();
    const attributes = await server.open(en);
    expect(await completion(attributes, 'type.Warranty.')).toEqual(expect.arrayContaining(['name', 'description', 'code', 'years', 'aliases']));
    await attributes.close();
    const fields = await server.open(en);
    expect(await completion(fields, 'type.Warranty.code.')).toEqual(['name', 'description']);
    await fields.close();
    // Not on a line that isn't a type's key.
    const other = await server.open(de);
    expect(await completion(other, 'warranty.')).toBeNull();
    await other.close();
  });

  it('list the keys of a type, an attribute and an enum value with their references in items.xml', async () => {
    const file = await server.open(items);
    expect(keys(await references(file, 'code="Warranty"', 7))).toEqual([`${de}:1`, `${en}:2`, `${en}:3`]);
    expect(keys(await references(file, 'qualifier="years"', 12))).toEqual([`${de}:2`, `${en}:5`]);
    expect(keys(await references(file, 'value code="STANDARD"', 13))).toEqual([`${en}:7`]);
    expect(keys(await references(file, 'qualifier="refurbished"', 12))).toEqual([`${en}:11`, `${en}:12`]);
    // From a key, the same keys in the other files, and with the declaration, the attribute.
    const key = await server.open(de);
    expect(await references(key, 'type.Warranty.years.name', 15, true)).toEqual([`${items}:46`, `${de}:2`, `${en}:5`]);
    await Promise.all([file.close(), key.close()]);
  });

  it('show the names in the hover of items.xml', async () => {
    const file = await server.open(items);
    expect(await hover(file, 'code="Warranty"', 7)).toMatch(/\n\nNames: \[de\]\(.*\) Garantie · \[en\]\(.*\) Warranty\n\nDescriptions: \[en\]\(.*\) A product's warranty$/);
    expect(await hover(file, 'qualifier="warrantyYears"', 12)).toMatch(/\n\nNames: \[en\]\(.*#L9\) Warranty years$/);
    expect(await hover(file, 'value code="EXTENDED"', 13)).toMatch(/\n\nNames: \[en\]\(.*#L8\) Extended$/);
    expect(await hover(file, 'qualifier="terms"', 12)).toMatch(/\n\nNo name in any localization file\.$/);
    await file.close();
  });

  it('report keys that name nothing and keys twice, as localization problems', async () => {
    const file = await server.open(en);
    const uri = file.uri;
    await file.change(`${file.text}type.Warrantee.name=X\ntype.Warranty.colour.name=Y\ntype.WARRANTY.name=Again\nwarranty.reminder.subject=Again\n`);
    const found = await server.diagnostics(uri, (d) => d.length >= 4);
    expect(found.map((d) => `${d.code} ${d.severity} ${d.range.start.line + 1}:${d.range.start.character}-${d.range.end.character}`)).toEqual([
      'duplicate-key 2 2:0-18',
      'duplicate-key 2 16:0-25',
      'unknown-type 2 17:5-14',
      'unknown-attribute 2 18:14-20',
    ]);
    expect(found[0]!.message).toBe('type.Warranty.name is defined again on line 19 of this file (as type.WARRANTY.name: the platform reads keys in lower case), which wins.');
    // The localization kind's settings, not the configuration properties'.
    expect(found[1]!.data).toMatchObject({ check: 'hybris.checks.localization.duplicateKey' });
    expect(found[3]!.data).toMatchObject({ owner: 'Warranty', check: 'hybris.checks.localization.unknownAttribute' });
    await file.close();
    expect(await server.diagnostics(uri, (d) => d.length === 0)).toEqual([]);
  });

  it('report own types and attributes without a name only once the check is turned on', async () => {
    const itemsUri = URI.file(path.join(HYBRIS_DIR, items)).toString();
    await server.settled();
    const missing = (d: Diagnostic[]) => d.filter((x) => x.code === 'missing-name');
    expect(missing(await server.diagnostics(itemsUri))).toEqual([]);
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { localization: { missingName: 'information' } } } } });
    const found = missing(await server.diagnostics(itemsUri, (d) => missing(d).length > 0));
    expect(found.map((d) => `${d.severity} ${d.range.start.line + 1}`)).toEqual(['3 25', '3 26', '3 39', '3 42', '3 49', '3 52']);
    expect(found[2]!.message).toBe('Warranty.name has no name in any language: no localization file sets type.Warranty.name.name (or a supertype\'s).');
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: {} } } });
    expect(missing(await server.diagnostics(itemsUri, (d) => missing(d).length === 0))).toEqual([]);
  });
});
