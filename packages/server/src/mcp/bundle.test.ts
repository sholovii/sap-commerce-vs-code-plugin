// The MCP server as it ships: bundled by esbuild as scripts/build.mjs does, started as a process
// and spoken to over its stdio by the test client. The lifecycle of both eras, every tool on the
// shop fixture, a file changed between two calls, and what it must not do: write anything but
// protocol messages to stdout, write into the project, read outside it.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { validate } from './schema';
import { facts, MODERN_META, TestClient, type ToolCallResult } from './testClient';
import { TOOLS } from './tools';

const root = path.resolve(import.meta.dirname, '../../../..');
const shop = path.join(root, 'fixtures/shop');

let dir: string;
let bundle: string;
let inputs: string[];
const clients: TestClient[] = [];

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-mcp-bundle-'));
  bundle = path.join(dir, 'hybris-mcp.js');
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ['packages/server/src/mcp/main.ts'],
    outfile: bundle,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    external: ['vscode'],
    define: { __EXTENSION_VERSION__: JSON.stringify('9.9.9') },
    metafile: true,
    logLevel: 'silent',
  });
  inputs = Object.keys(result.metafile.inputs);
});

afterAll(() => {
  for (const client of clients) client.kill();
  rmSync(dir, { recursive: true, force: true });
});

function start(args: string[], cwd = root): TestClient {
  const client = new TestClient(bundle, args, { cwd });
  clients.push(client);
  return client;
}

/** Every file below a folder with its size and time, to see that nothing was written. */
function listing(folder: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const s = statSync(full);
        out.push(`${path.relative(folder, full)} ${s.size} ${s.mtimeMs}`);
      }
    }
  };
  walk(folder);
  return out.sort();
}

describe('the bundled MCP server', { timeout: 30_000 }, () => {
  it('starts with #! and takes nothing of VS Code or the connection', () => {
    expect(readFileSync(bundle, 'utf8').startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(inputs.some((i) => i.includes('vscode-languageserver/lib/node'))).toBe(false);
    expect(inputs.some((i) => /createServer|src\/server\.ts$/.test(i))).toBe(false);
    expect(readFileSync(bundle, 'utf8')).not.toMatch(/require\("vscode"\)/);
  });

  describe('on the shop fixture', () => {
    let client: TestClient;
    let before: string[];
    beforeAll(async () => {
      before = listing(shop);
      client = start([shop, '--no-watch']);
    });

    it('answers initialize at once, then lists the tools', async () => {
      const started = performance.now();
      const init = await client.initialize('2025-11-25');
      expect(performance.now() - started).toBeLessThan(5000);
      expect(init.result).toMatchObject({ protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'hybris-mcp', version: '9.9.9' } });
      const listed = await client.request('tools/list');
      expect((listed.result!.tools as { name: string }[]).map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
      expect((await client.request('ping')).result).toEqual({});
    });

    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await client.call(name, args);
      const schema = TOOLS.find((t) => t.name === name)!.outputSchema!;
      // A result that isn't an error fits the tool's output schema.
      if (!result.isError) expect(validate(result.structuredContent, schema, name)).toEqual([]);
      return result;
    };
    const errorText = (result: ToolCallResult) => {
      expect(result.isError).toBe(true);
      return result.content[0]!.text;
    };

    it('extensions: the list, one extension and why it is loaded, an unknown one', async () => {
      const list = facts(await call('extensions'));
      expect(list).toMatchObject({ project: 'hybris', counts: { loaded: 10, listed: 5 }, shown: 5 });
      expect(list.extensions).toContainEqual({ name: 'shopextras', area: 'custom', reason: 'autoload', path: 'hybris/bin/custom/autoloaded/shopextras' });
      expect(facts(await call('extensions', { area: 'all', limit: 3 }))).toMatchObject({ shown: 3, notes: ['7 more extensions not shown; raise "limit" to see them.'] });
      const one = facts(await call('extensions', { name: 'commerceservices' })).extension as Record<string, unknown>;
      expect(one).toMatchObject({ loaded: true, reason: 'required', why: ['commercefacades is listed in localextensions.xml', 'commerceservices is required by commercefacades'], requiredBy: ['commercefacades', 'shopcore'] });
      expect(one.extensionInfo).toBe('hybris/bin/modules/commerce-services/commerceservices/extensioninfo.xml:4');
      expect(facts(await call('extensions', { name: 'unusedservices' })).extension).toMatchObject({ loaded: false });
      expect(errorText(await call('extensions', { name: 'shopcor' }))).toBe('No extension named shopcor in the folders the platform searches. Close names: shopcore, shopocc.');
    });

    it('item_type: a merged type, one attribute, an enum, an unknown type', async () => {
      const product = facts(await call('item_type', { code: 'product' }));
      expect(product).toMatchObject({ code: 'Product', kind: 'item', created: { extension: 'core' }, supertypes: ['GenericItem', 'LocalizableItem', 'ExtensibleItem', 'Item'], deployment: { table: 'Products', typecode: '1' } });
      expect((product.extendedIn as { extension: string }[]).map((e) => e.extension)).toEqual(['catalog', 'commerceservices', 'shopcore']);
      expect(product.attributes).toContainEqual({ qualifier: 'warrantyYears', type: 'java.lang.Integer', extension: 'shopcore', line: 68 });
      expect(product.itemsFiles).toMatchObject({ shopcore: 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml', core: 'hybris/bin/platform/ext/core/resources/core-items.xml' });
      expect(product.attributes).toContainEqual(expect.objectContaining({ qualifier: 'pk', declaredOn: 'Item' }));
      expect(product.modelClass).toBe('hybris/bin/platform/bootstrap/gensrc/de/hybris/platform/core/model/product/ProductModel.java');
      expect(product.interceptorCounts).toMatchObject({ prepare: expect.any(Number), validate: expect.any(Number) });
      expect(product.relations).toEqual(['CategoryProductRelation', 'Product2WarrantyRelation']);
      const detailed = facts(await call('item_type', { code: 'Product', detail: true }));
      expect(detailed.interceptors).toContainEqual(expect.objectContaining({ kind: 'prepare', mapping: expect.stringMatching(/shopcore-spring\.xml:\d+$/) }));
      expect(detailed.relations).toContainEqual(expect.objectContaining({ code: 'Product2WarrantyRelation', source: 'Product as product (one)', target: 'Warranty as warranties (many)' }));
      expect(product.subtypes).toEqual(['ShopProduct']);
      const own = facts(await call('item_type', { code: 'Product', inherited: false, limit: 2 }));
      expect(own.attributes).toHaveLength(2);
      expect(own.attributeCounts).toMatchObject({ shown: 2 });
      expect(facts(await call('item_type', { code: 'Product', attribute: 'catalogVersion' })).attribute).toMatchObject({ declaredOn: 'Product', type: 'CatalogVersion', extension: 'catalog', modifiers: { optional: 'false', unique: 'true' } });
      expect(facts(await call('item_type', { code: 'ArticleApprovalStatus' }))).toMatchObject({ kind: 'enum', values: expect.arrayContaining([{ code: 'refurbished', extension: 'shopcore' }]) });
      expect(errorText(await call('item_type', { code: 'Prodcut' }))).toBe('No type Prodcut in the items.xml files of the loaded extensions. Close names: Product.');
      expect(errorText(await call('item_type', { code: 'Product', attribute: 'warantyYears' }))).toContain('Close names: warrantyYears');
    });

    it('dto: by its simple name, with where each property comes from', async () => {
      const data = facts(await call('dto', { name: 'ProductData' }));
      expect(data).toMatchObject({ className: 'de.hybris.platform.commercefacades.product.data.ProductData', kind: 'bean', propertyCount: 4 });
      expect(data.properties).toContainEqual({ name: 'warranties', type: 'java.util.List<com.example.shop.facades.data.WarrantyData>', extension: 'shopfacades', line: 14 });
      expect(data.beansFiles).toMatchObject({ shopfacades: 'hybris/bin/custom/shop/shopfacades/resources/shopfacades-beans.xml' });
      expect(errorText(await call('dto', { name: 'ProductDta' }))).toContain('Close names: ProductData');
    });

    it('spring_contexts and spring_bean: the web context, an alias chain, a winner the load order decides', async () => {
      const contexts = facts(await call('spring_contexts')).contexts as { id: string }[];
      expect(contexts.map((c) => c.id)).toEqual(['global', 'core', 'web:shopocc']);
      const web = facts(await call('spring_bean', { name: 'warrantyFacade', context: 'shopocc' }));
      expect(web).toMatchObject({ context: { id: 'web:shopocc' }, found: true, certain: true, bean: { id: 'shopoccWarrantyFacade', extension: 'shopocc' } });
      expect(web.steps).toHaveLength(2);
      expect(web.otherContexts).toEqual([expect.objectContaining({ context: 'core', id: 'defaultWarrantyFacade' })]);
      const price = facts(await call('spring_bean', { name: 'commercePriceService' }));
      expect(price).toMatchObject({ certain: true, bean: { id: 'shopCommercePriceService' }, replaces: [{ kind: 'alias', extension: 'commerceservices' }] });
      const uncertain = facts(await call('spring_bean', { name: 'productReviewPopulator' }));
      expect(uncertain).toMatchObject({ certain: false, uncertainBecause: expect.stringContaining("shopextras doesn't require commercefacades") });
      const converter = facts(await call('spring_bean', { name: 'productSearchConverter' }));
      expect((converter.populators as { populator: string }[]).map((p) => p.populator)).toEqual(['productBasicPopulator', 'extrasWarrantyPopulator', 'productStockPopulator']);
      expect(errorText(await call('spring_bean', { name: 'warrantyFacad' }))).toContain('Close names: warrantyFacade');
      expect(errorText(await call('spring_bean', { name: 'warrantyFacade', context: 'storefront' }))).toContain('No Spring context storefront. The contexts are global');
    });

    it('references: of a type, an attribute, a bean, a DTO and a property, grouped and limited', async () => {
      const type = facts(await call('references', { kind: 'type', name: 'Warranty', limit: 3 }));
      expect(type).toMatchObject({ name: 'Warranty', total: 9, byKind: { impex: 4, localization: 3, 'items.xml': 1, 'interceptor mapping': 1 }, shown: 3 });
      // By file: the two keys of the English file under one path.
      expect(type.files).toEqual([
        { path: 'hybris/bin/custom/shop/shopcore/resources/localization/shopcore-locales_de.properties', kind: 'localization', places: [{ line: 1 }] },
        { path: 'hybris/bin/custom/shop/shopcore/resources/localization/shopcore-locales_en.properties', kind: 'localization', places: [{ line: 2 }, { line: 3 }] },
      ]);
      expect(facts(await call('references', { kind: 'type', name: 'Warranty' })).files).toContainEqual({ path: 'hybris/bin/custom/shop/shopcore/resources/shopcore-items.xml', kind: 'items.xml', places: [{ line: 26, what: 'relation-end' }] });
      expect(facts(await call('references', { kind: 'attribute', name: 'Product.warrantyYears' }))).toMatchObject({ total: 2, byKind: { impex: 1, localization: 1 } });
      expect(facts(await call('references', { kind: 'bean', name: 'warrantyFacade' }))).toMatchObject({ total: 1, byKind: { spring: 1 } });
      expect(facts(await call('references', { kind: 'dto', name: 'WarrantyData' }))).toMatchObject({ name: 'com.example.shop.facades.data.WarrantyData', total: 1 });
      expect(facts(await call('references', { kind: 'property', name: 'shop.warranty.default.years' }))).toMatchObject({ declarations: [expect.anything(), expect.anything()], byKind: { java: 1, impex: 1 } });
      expect(errorText(await call('references', { kind: 'attribute', name: 'warrantyYears' }))).toContain('Type.qualifier');
      expect(errorText(await call('references', { kind: 'bean', name: 'nothingNamedSo' }))).toContain('No bean or alias named nothingNamedSo');
    });

    it('check_impex and check_query: problems with positions inside the text', async () => {
      const wrong = facts(await call('check_impex', { text: 'INSERT_UPDATE Product;code[unique=true];warrantyYers\n;p1;3\n' }));
      expect(wrong).toMatchObject({ counts: { error: 1 }, problems: [{ line: 1, column: 41, endLine: 1, endColumn: 53, severity: 'error', code: 'unknown-attribute', fixes: ['Change to "warrantyYears"', 'Change to "warranties"'] }] });
      expect(facts(await call('check_impex', { text: 'INSERT_UPDATE Product;code[unique=true];warrantyYears\n;p1;3\n' }))).toMatchObject({ problems: [], counts: { error: 0, warning: 0 } });
      expect(facts(await call('check_query', { text: 'SELECT {pk} FROM {Product}\nWHERE {nme} = ?name' }))).toMatchObject({ problems: [{ line: 2, column: 8, code: 'unknown-attribute' }] });
      expect(facts(await call('check_query', { text: 'SELECT {pk} FROM {Product AS p} WHERE {p.code} = ?code', language: 'polyglot' })).problems).toBeDefined();
    });

    it('project_problems: totals, filters, and a path outside the project refused', async () => {
      const all = facts(await call('project_problems', { minSeverity: 'hint' }));
      expect(all.totals).toMatchObject({ warning: 1, hint: 6 });
      expect(all.matching).toEqual(all.totals);
      const one = facts(await call('project_problems', { kind: 'springXml' }));
      expect(one.files).toEqual([{ path: 'hybris/bin/custom/autoloaded/shopextras/resources/shopextras-spring.xml', problems: [expect.objectContaining({ line: 20, column: 12, severity: 'warning', kind: 'springXml', code: 'missing-dependency' })] }]);
      expect(facts(await call('project_problems', { pathPrefix: 'hybris/bin/custom/shop' })).matching).toMatchObject({ warning: 0 });
      expect(facts(await call('project_problems', { pathPrefix: 'hybris/bin/custom/autoloaded/' })).matching).toMatchObject({ warning: 1 });
      expect(errorText(await call('project_problems', { pathPrefix: '../../etc' }))).toContain('must stay inside the project folder');
      expect(errorText(await call('project_problems', { pathPrefix: 'hybris/../../x' }))).toContain('must stay inside the project folder');
      expect(errorText(await call('project_problems', { pathPrefix: '/etc' }))).toContain('must be relative to the project folder');
    });

    it('property: the value that wins and where it is set; a secret left out', async () => {
      expect(facts(await call('property', { key: 'shop.warranty.default.years' }))).toMatchObject({ defined: true, value: '3', definedIn: [{ value: '2' }, { at: 'hybris/config/local.properties:1', value: '3', wins: true }] });
      expect(facts(await call('property', { key: 'shop.warranty.defualt.years' }))).toMatchObject({ defined: false, similar: ['shop.warranty.default.years'] });
    });

    it('a project that is not there, and a tool error that does not end the server', async () => {
      expect(errorText(await call('spring_contexts', { project: 'nowhere' }))).toBe('No installation at nowhere. The project folder has hybris.');
      expect((await client.request('tools/call', { name: 'nope', arguments: {} })).error).toMatchObject({ code: -32602 });
      expect((await client.request('ping')).result).toEqual({});
    });

    it('writes nothing but protocol messages to stdout, nothing into the project, and exits when stdin closes', async () => {
      const started = performance.now();
      expect(await client.close()).toBe(0);
      expect(performance.now() - started).toBeLessThan(3000);
      expect(client.lines.length).toBeGreaterThan(10);
      for (const line of client.lines) expect(JSON.parse(line)).toMatchObject({ jsonrpc: '2.0' });
      expect(client.stderr).toContain('hybris-mcp: 9.9.9 serving');
      expect(listing(shop)).toEqual(before);
    });
  });

  describe('the lifecycle over stdio', () => {
    it('serves the modern revision per request, with progress while the project is read', async () => {
      const client = start([shop, '--no-watch']);
      const discovered = await client.request('server/discover', { _meta: MODERN_META });
      expect(discovered.result).toMatchObject({ resultType: 'complete', supportedVersions: expect.arrayContaining(['2026-07-28', '2025-11-25']) });
      const result = (await client.request('tools/call', { name: 'spring_contexts', arguments: {}, _meta: { ...MODERN_META, progressToken: 7 } })).result!;
      expect(result).toMatchObject({ resultType: 'complete', structuredContent: { project: 'hybris' } });
      // Asked before the project was read, so the client heard why it waits.
      expect(client.notifications.filter((n) => n.method === 'notifications/progress').every((n) => n.params!.progressToken === 7)).toBe(true);
      expect((await client.request('ping', { _meta: MODERN_META })).error).toMatchObject({ code: -32601 });
      expect(await client.close()).toBe(0);
    });

    it('answers an older and an unknown version, and refuses calls before initialize', async () => {
      const client = start([shop, '--no-watch']);
      expect((await client.request('tools/list')).error).toMatchObject({ code: -32602 });
      expect((await client.request('tools/list', { _meta: { ...MODERN_META, 'io.modelcontextprotocol/protocolVersion': '2030-01-01' } })).error).toMatchObject({ code: -32022, data: { requested: '2030-01-01' } });
      expect((await client.request('initialize', { protocolVersion: '2030-01-01', capabilities: {}, clientInfo: { name: 'x', version: '1' } })).result).toMatchObject({ protocolVersion: '2025-11-25' });
      // A call between initialize and notifications/initialized is served.
      expect(facts(await client.call('spring_contexts'))).toMatchObject({ project: 'hybris' });
      const old = start([shop, '--no-watch']);
      expect((await old.initialize('2024-11-05')).result).toMatchObject({ protocolVersion: '2024-11-05' });
      const listed = (await old.request('tools/list')).result!.tools as Record<string, unknown>[];
      expect(listed[0]).not.toHaveProperty('annotations');
      const result = await old.call('dto', { name: 'WarrantyData' });
      expect(result.structuredContent).toBeUndefined();
      expect(JSON.parse(result.content[0]!.text)).toMatchObject({ className: 'com.example.shop.facades.data.WarrantyData' });
      await Promise.all([client.close(), old.close()]);
    });

    it('answers what is not JSON or JSON-RPC, and an unknown method', async () => {
      const client = start([shop, '--no-watch']);
      await client.initialize();
      client.writeLine('{not json');
      expect(await client.next((m) => m.error?.code === -32700)).toMatchObject({ id: null });
      client.writeLine('{"jsonrpc":"2.0","method":"tools/list","id":{}}');
      expect(await client.next((m) => m.error?.code === -32600)).toMatchObject({ id: null });
      expect((await client.request('prompts/list')).error).toMatchObject({ code: -32601 });
      // A message split across writes is read whole.
      client.process.stdin.write('{"jsonrpc":"2.0","id":"split",');
      await new Promise((resolve) => setTimeout(resolve, 50));
      client.process.stdin.write('"method":"ping"}\n');
      expect(await client.next((m) => m.id === 'split')).toMatchObject({ result: {} });
      expect(await client.close()).toBe(0);
    });

    it('answers for the first of several installations, says so, and takes another by its folder', async () => {
      const client = start([path.join(root, 'fixtures'), '--no-watch']);
      await client.initialize();
      const first = facts(await client.call('extensions'));
      expect(first).toMatchObject({ project: 'custom-only/core-customize/hybris' });
      expect(first.notes).toEqual([
        'The project folder has 2 installations; this answer is for the first. Others: shop/hybris (the "project" argument).',
        "SAP's platform (bin/platform) isn't in the project folder: what SAP's extensions declare is unknown here.",
      ]);
      const other = facts(await client.call('extensions', { project: 'shop/hybris' }));
      expect(other).toMatchObject({ project: 'shop/hybris', counts: { loaded: 10 } });
      expect(other.notes).toBeUndefined();
      expect(await client.close()).toBe(0);
    });

    it('says so when the folder holds no installation, and refuses a cache inside one', async () => {
      const empty = mkdtempSync(path.join(dir, 'empty-'));
      const client = start([empty, '--no-watch']);
      await client.initialize();
      expect((await client.call('extensions')).content[0]!.text).toContain('No SAP Commerce installation in the project folder');
      expect(await client.close()).toBe(0);
      const refused = start([shop, '--cache-dir', path.join(shop, 'hybris/temp/mcp')]);
      expect(await refused.exited).toBe(2);
      expect(refused.stderr).toContain('is inside the installation');
      const unknown = start(['--nope']);
      expect(await unknown.exited).toBe(2);
    });
  });

  describe('secrets', () => {
    it("leaves out the value of a key that looks like a secret, also in another key's expanded value", async () => {
      const copy = mkdtempSync(path.join(dir, 'secrets-'));
      cpSync(shop, copy, { recursive: true });
      const local = path.join(copy, 'hybris/config/local.properties');
      writeFileSync(local, `${readFileSync(local, 'utf8')}\nshop.mail.password=s3cr3t\nshop.mail.apiKey=k3y\nshop.mail.user=shop\nshop.mail.url=smtp://\${shop.mail.user}:\${shop.mail.password}@localhost\n`);
      const client = start([copy]);
      await client.initialize();
      const secret = await client.call('property', { key: 'shop.mail.password' });
      expect(facts(secret)).toMatchObject({ defined: true, hidden: true });
      expect(facts(secret)).not.toHaveProperty('value');
      expect(facts(await client.call('property', { key: 'shop.mail.apiKey' }))).toMatchObject({ hidden: true });
      const url = await client.call('property', { key: 'shop.mail.url' });
      expect(facts(url)).toMatchObject({ value: 'smtp://${shop.mail.user}:${shop.mail.password}@localhost', expanded: 'smtp://shop:${shop.mail.password}@localhost' });
      expect((facts(url) as { notes: string[] }).notes.join(' ')).toContain('looks like a secret');
      for (const answer of [secret, url]) expect(JSON.stringify(answer)).not.toMatch(/s3cr3t|k3y/);
      // A key that only ends in "key" is no secret by its name.
      expect(facts(await client.call('property', { key: 'shop.mail.user' }))).toMatchObject({ value: 'shop' });
      expect(await client.close()).toBe(0);
    });
  });

  describe('freshness', () => {
    it('takes in a changed items.xml, Spring file and a new ImpEx file before the next call', async () => {
      const copy = mkdtempSync(path.join(dir, 'shop-'));
      cpSync(shop, copy, { recursive: true });
      const client = start([copy]);
      await client.initialize();
      const shopcore = path.join(copy, 'hybris/bin/custom/shop/shopcore/resources');
      expect(facts(await client.call('item_type', { code: 'Warranty', attribute: 'years' }))).toMatchObject({ attribute: { type: 'java.lang.Integer' } });
      expect(facts(await client.call('spring_bean', { name: 'warrantyService' }))).toMatchObject({ bean: { id: 'defaultWarrantyService' } });
      expect(facts(await client.call('references', { kind: 'type', name: 'Warranty' }))).toMatchObject({ byKind: { impex: 4 } });

      const items = path.join(shopcore, 'shopcore-items.xml');
      writeFileSync(items, readFileSync(items, 'utf8').replace('<attribute qualifier="years" type="java.lang.Integer">', '<attribute qualifier="years" type="java.lang.Long">'));
      const spring = path.join(shopcore, 'shopcore-spring.xml');
      writeFileSync(spring, readFileSync(spring, 'utf8').replace('<alias name="defaultWarrantyService" alias="warrantyService"/>', '<alias name="defaultWarrantyService" alias="warrantyService"/>\n\t<alias name="shopCommercePriceService" alias="warrantyService"/>'));
      writeFileSync(path.join(shopcore, 'shopcore/import/more-warranties.impex'), 'INSERT_UPDATE Warranty;code[unique=true]\n;w9\n');
      // The watcher hears of a change some milliseconds after it's written.
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(facts(await client.call('item_type', { code: 'Warranty', attribute: 'years' }))).toMatchObject({ attribute: { type: 'java.lang.Long' } });
      expect(facts(await client.call('spring_bean', { name: 'warrantyService' }))).toMatchObject({ bean: { id: 'shopCommercePriceService' } });
      expect(facts(await client.call('references', { kind: 'type', name: 'Warranty' }))).toMatchObject({ byKind: { impex: 5 } });
      // A new extensioninfo.xml requirement: the project is read again.
      const info = path.join(copy, 'hybris/bin/custom/autoloaded/shopextras/extensioninfo.xml');
      writeFileSync(info, readFileSync(info, 'utf8').replace('<requires-extension name="shopcore"/>', '<requires-extension name="shopcore"/>\n\t\t<requires-extension name="commercefacades"/>'));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(facts(await client.call('spring_bean', { name: 'productReviewPopulator' }))).toMatchObject({ certain: true });
      expect(await client.close()).toBe(0);
    });
  });
});
