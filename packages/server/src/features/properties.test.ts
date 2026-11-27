// Configuration properties over the protocol: from the three kinds of use to the definition that
// wins, the hover's chain of files, Find References and completion in the properties files, the
// optional config folder from the hybris.tests.environment setting, and the checks.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompletionRequest, DefinitionRequest, DidChangeConfigurationNotification, HoverRequest, ReferencesRequest, type CompletionItem, type Location, type MarkupContent } from 'vscode-languageserver';
import { URI } from 'vscode-uri';
import { HYBRIS_DIR, startServer, type TestDocument, type TestServer } from '../serverHarness';

const shopcore = 'bin/custom/shop/shopcore';
const settingsJava = `${shopcore}/src/com/example/shop/core/warranty/impl/WarrantyReminderSettings.java`;
const optional = path.join(HYBRIS_DIR, 'config', 'optional');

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

async function references(document: TestDocument, needle: string, includeDeclaration = false): Promise<string[]> {
  const result = (await server.client.sendRequest(ReferencesRequest.type, { textDocument: document.textDocument, position: document.at(needle), context: { includeDeclaration } })) as Location[] | null;
  return (result ?? []).map(where);
}

describe('configuration properties', () => {
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(async () => {
    await server?.stop();
  });

  it('go from Java, Spring XML and ImpEx to the definition that wins', async () => {
    const java = await server.open(settingsJava);
    expect(await definition(java, '"shop.warranty.default.years"', 3)).toEqual(['config/local.properties:1']);
    // Through a constant of the class, and from the constant's declaration.
    expect(await definition(java, 'SERVICE_URL_KEY)', 3)).toEqual([`${shopcore}/project.properties:4`]);
    expect(await definition(java, '"shop.warranty.service.url"', 3)).toEqual([`${shopcore}/project.properties:4`]);
    expect(await definition(java, '${shop.default.language}', 4)).toEqual([`${shopcore}/project.properties:2`]);
    // A key no file defines: nowhere to go.
    expect(await definition(java, '"shop.warranty.reminders.max"', 3)).toEqual([]);
    const spring = await server.open(`${shopcore}/resources/shopcore-spring.xml`);
    expect(await definition(spring, '${shop.warranty.reminder.days}', 4)).toEqual([`${shopcore}/project.properties:5`]);
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await definition(impex, '$config-shop.warranty.default.years', 10)).toEqual(['config/local.properties:1']);
    await Promise.all([java.close(), spring.close(), impex.close()]);
  });

  it('show the winning value and the files that define the key, in order', async () => {
    const java = await server.open(settingsJava);
    const value = await hover(java, '"shop.warranty.default.years"', 3);
    expect(value).toMatch(/^\*\*shop\.warranty\.default\.years\*\* = `3`\n\nDefined 2 times, the last one wins:\n\n1\. \[shopcore, project\.properties\]\(.*#L3\) `2`\n2\. \[local\.properties\]\(.*#L1\) `3` \(wins\)$/);
    expect(await hover(java, '"shop.warranty.reminders.max"', 3)).toMatch(/^\*\*shop\.warranty\.reminders\.max\*\* isn't defined in any properties file/);
    await java.close();
    // The same on a key in a properties file.
    const advanced = await server.open('bin/platform/resources/advanced.properties');
    expect(await hover(advanced, 'shop.warranty.reminder.days')).toMatch(/1\. \[platform, advanced\.properties\]\(.*\) `14`\n2\. \[shopcore, project\.properties\]\(.*\) `30` \(wins\)$/);
    // Go to Definition on a key: its other definitions.
    expect(await definition(advanced, 'shop.warranty.reminder.days')).toEqual([`${shopcore}/project.properties:5`]);
    await advanced.close();
  });

  it('find where a key is read, from a properties file and from a use', async () => {
    const properties = await server.open(`${shopcore}/project.properties`);
    expect(await references(properties, 'shop.warranty.default.years')).toEqual([
      `${settingsJava}:22`,
      `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:5`,
    ]);
    expect(await references(properties, 'shop.warranty.reminder.days', true)).toEqual([
      'bin/platform/resources/advanced.properties:3',
      `${shopcore}/project.properties:5`,
      `${shopcore}/resources/shopcore-spring.xml:26`,
    ]);
    await properties.close();
    const impex = await server.open(`${shopcore}/resources/shopcore/import/essentialdata-warranties.impex`);
    expect(await references(impex, '$config-shop.default.language', false)).toEqual([`${settingsJava}:13`, `${shopcore}/resources/shopcore/import/essentialdata-warranties.impex:4`]);
    await impex.close();
  });

  it('complete in local.properties the keys other files define, with their value', async () => {
    const local = await server.open('config/local.properties');
    await local.change(`${local.text}shop.warranty.ser`);
    const result = await server.client.sendRequest(CompletionRequest.type, { textDocument: local.textDocument, position: local.at('shop.warranty.ser', 0, 'shop.warranty.ser'.length) });
    const items = (Array.isArray(result) ? result : (result?.items ?? [])) as CompletionItem[];
    const url = items.find((i) => i.label === 'shop.warranty.service.url');
    expect(url).toMatchObject({ detail: 'http://localhost:9001/warranty', textEdit: { newText: 'shop.warranty.service.url=${1:http://localhost:9001/warranty}' } });
    // Not the keys this file already sets.
    expect(items.some((i) => i.label === 'shop.warranty.default.years')).toBe(false);
    await local.close();
    // Not in an extension's project.properties.
    const properties = await server.open(`${shopcore}/project.properties`);
    expect(await server.client.sendRequest(CompletionRequest.type, { textDocument: properties.textDocument, position: properties.at('shop.default', 0, 3) })).toBeNull();
    await properties.close();
  });

  it('read the optional config folder of HYBRIS_OPT_CONFIG_DIR in hybris.tests.environment', async () => {
    const settings = (environment: Record<string, string>) => ({ settings: { hybris: { tests: { environment } } } });
    await server.client.sendNotification(DidChangeConfigurationNotification.type, settings({ HYBRIS_OPT_CONFIG_DIR: '${workspaceFolder}/hybris/config/optional' }));
    await server.settled();
    const java = await server.open(settingsJava);
    expect(await definition(java, '"shop.warranty.default.years"', 3)).toEqual(['config/optional/10-local.properties:1']);
    expect(await hover(java, '"shop.warranty.default.years"', 3)).toMatch(/3\. \[optional config folder, 10-local\.properties\]\(.*\) `5` \(wins\)$/);
    await java.close();
    expect(optional).toContain('optional');
    await server.client.sendNotification(DidChangeConfigurationNotification.type, settings({}));
    await server.settled();
    const again = await server.open(settingsJava);
    expect(await definition(again, '"shop.warranty.default.years"', 3)).toEqual(['config/local.properties:1']);
    await again.close();
  });

  it('report a key defined twice in one file, and a key read that no file defines', async () => {
    const local = await server.open('config/local.properties');
    const localUri = local.uri;
    await local.change(`${local.text}shop.warranty.default.years=4\n`);
    const duplicates = await server.diagnostics(localUri, (d) => d.length > 0);
    expect(duplicates.map((d) => `${d.code} ${d.severity} ${d.range.start.line + 1}: ${d.message}`)).toEqual([
      'duplicate-key 2 1: shop.warranty.default.years is defined again on line 2 of this file, which wins.',
    ]);
    expect(duplicates[0]!.data).toMatchObject({ check: 'hybris.checks.properties.duplicateKey' });
    await local.close();
    expect(await server.diagnostics(localUri, (d) => d.length === 0)).toEqual([]);

    const java = await server.open(settingsJava);
    await java.change(java.text.replace('Config.getParameter("shop.warranty.default.years")', 'Config.getParameter("shop.warranty.default.yeers")'));
    const unknown = await server.diagnostics(java.uri, (d) => d.length > 0);
    expect(unknown.map((d) => `${d.code} ${d.severity} ${d.range.start.line + 1}`)).toEqual(['unknown-key 3 22']);
    // Turned off by its setting.
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { properties: { unknownKey: 'off' } } } } });
    expect(await server.diagnostics(java.uri, (d) => d.length === 0)).toEqual([]);
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: {} } } });
    await server.diagnostics(java.uri, (d) => d.length > 0);
    await java.close();
    expect(await server.diagnostics(java.uri, (d) => d.length === 0)).toEqual([]);
  });
});
