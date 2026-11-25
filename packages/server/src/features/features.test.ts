import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildTypeIndex, discoverProject, findLayoutsInFolder, JavaFiles, LineIndex } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { diagnosticsByFile, extensionCompletions, extensionDefinition, extensionHover, extensionTargetAt } from './extensionConfig';
import { itemsDefinition, itemsHover, itemsReferences, itemsTargetAt } from './itemsXml';
import { fuzzyMatch, typeList, typeSymbols } from './symbols';

const hybris = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris');
const project = discoverProject(findLayoutsInFolder(path.dirname(hybris))[0]!);
const types = buildTypeIndex(project);
const indexes = { types, java: new JavaFiles(project) };

const shopcoreItems = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-items.xml');
const coreItems = path.join(hybris, 'bin/platform/ext/core/resources/core-items.xml');
const relative = (uri: string) => path.relative(hybris, URI.parse(uri).fsPath);

/** Text of `file` and the offset of the `nth` occurrence of `needle` (cursor placed inside it). */
function cursor(file: string, needle: string, nth = 0) {
  const text = readFileSync(file, 'utf8');
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  if (offset < 0) throw new Error(`${needle} not found in ${file}`);
  const lines = new LineIndex(text);
  return { text, offset: offset + 1, range: lines.range({ start: offset, end: offset + needle.length }) };
}

describe('items.xml', () => {
  it('goes from extends to the type declaration', () => {
    const at = cursor(shopcoreItems, 'GenericItem');
    const target = itemsTargetAt(at.text, at.offset)!;
    expect(target).toMatchObject({ kind: 'type', code: 'GenericItem' });
    const [location] = itemsDefinition(indexes, target, shopcoreItems, at.range);
    expect(relative(location!.uri)).toBe('bin/platform/ext/core/resources/core-items.xml');
    expect(location!.range.start.line).toBeGreaterThan(0);
  });

  it('goes from a type extension to where the type is created', () => {
    const at = cursor(shopcoreItems, '"Product" autocreate');
    const [location] = itemsDefinition(indexes, itemsTargetAt(at.text, at.offset)!, shopcoreItems, at.range);
    expect(relative(location!.uri)).toBe('bin/platform/ext/core/resources/core-items.xml');
  });

  it('offers the extensions that add to a type, from its creating declaration', () => {
    const at = cursor(coreItems, 'code="Product"');
    const target = itemsTargetAt(at.text, at.offset + 6)!;
    const files = itemsDefinition(indexes, target, coreItems, at.range).map((l) => path.basename(URI.parse(l.uri).fsPath));
    expect(files).toEqual(['catalog-items.xml', 'commerceservices-items.xml', 'shopcore-items.xml']);
  });

  it('resolves attribute types, including localized map types and relation ends', () => {
    const localized = cursor(shopcoreItems, 'localized:java.lang.String');
    expect(itemsTargetAt(localized.text, localized.offset)).toMatchObject({ kind: 'type', code: 'localized:java.lang.String' });
    const end = cursor(shopcoreItems, 'type="Warranty"');
    expect(itemsTargetAt(end.text, end.offset + 6)).toMatchObject({ kind: 'type', code: 'Warranty' });
  });

  it('knows the attribute behind a relation qualifier', () => {
    const at = cursor(shopcoreItems, 'qualifier="warranties"');
    expect(itemsTargetAt(at.text, at.offset + 11)).toMatchObject({ kind: 'attribute', owner: 'Product', qualifier: 'warranties' });
  });

  it('finds every reference to a type', () => {
    const at = cursor(coreItems, 'code="GenericItem"');
    const target = itemsTargetAt(at.text, at.offset + 6)!;
    const refs = itemsReferences(types, target, false).map((l) => relative(l.uri));
    expect(refs).toContain('bin/custom/shop/shopcore/resources/shopcore-items.xml');
    expect(refs).toContain('bin/platform/ext/catalog/resources/catalog-items.xml');
  });

  it('shows the merged type in a hover', () => {
    const at = cursor(shopcoreItems, '"Product" autocreate');
    const hover = itemsHover(types, itemsTargetAt(at.text, at.offset)!);
    const text = (hover?.contents as { value: string }).value;
    expect(text).toContain('**Product**: item type');
    expect(text).toContain('`Product` → `GenericItem` → `LocalizableItem` → `ExtensibleItem` → `Item`');
    expect(text).toMatch(/\| `warranties` \| `Set<Warranty>` \| shopcore \|/);
    expect(text).toMatch(/extended in \[catalog\]\(file:/);
  });

  it('shows an attribute in a hover', () => {
    const at = cursor(shopcoreItems, 'qualifier="years"');
    const text = (itemsHover(types, itemsTargetAt(at.text, at.offset + 11)!)?.contents as { value: string }).value;
    expect(text).toContain('**Warranty.years**: `java.lang.Integer`');
    expect(text).toContain('persistence `property`');
  });

  it('returns nothing outside type references', () => {
    const at = cursor(shopcoreItems, 'Warranties');
    expect(itemsTargetAt(at.text, at.offset)).toBeUndefined();
  });
});

describe('type search', () => {
  it('matches type codes fuzzily', () => {
    expect(fuzzyMatch('wrty', 'Warranty')).toBe(true);
    expect(fuzzyMatch('ytw', 'Warranty')).toBe(false);
    expect(typeSymbols(types, 'warr').map((s) => s.name)).toEqual([
      'Warranty',
      'WarrantyType',
      'WarrantyCodeList',
      'WarrantyTermsMap',
      'Product2WarrantyRelation',
    ]);
  });

  it('leaves out Java types and generated collections', () => {
    const codes = typeList(types).map((t) => t.code);
    expect(codes).toContain('Product');
    expect(codes).not.toContain('java.lang.String');
    expect(codes).not.toContain('boolean');
    expect(codes.some((c) => c.endsWith('Coll'))).toBe(false);
  });
});

describe('localextensions.xml and extensioninfo.xml', () => {
  const local = path.join(hybris, 'config/localextensions.xml');
  const shopfacadesInfo = path.join(hybris, 'bin/custom/shop/shopfacades/extensioninfo.xml');

  it('goes from a listed extension to its extensioninfo.xml', () => {
    const at = cursor(local, 'shopcore');
    const target = extensionTargetAt(at.text, at.offset, 'localextensions')!;
    const [location] = extensionDefinition(project, target, local);
    expect(relative(location!.uri)).toBe('bin/custom/shop/shopcore/extensioninfo.xml');
  });

  it('follows an extension listed by folder', () => {
    const at = cursor(local, 'custom/shop/shopocc');
    const target = extensionTargetAt(at.text, at.offset, 'localextensions')!;
    expect(relative(extensionDefinition(project, target, local)[0]!.uri)).toBe('bin/custom/shop/shopocc/extensioninfo.xml');
  });

  it('goes from requires-extension to the required extension', () => {
    const at = cursor(shopfacadesInfo, 'commercefacades');
    const target = extensionTargetAt(at.text, at.offset, 'extensioninfo')!;
    expect(relative(extensionDefinition(project, target, shopfacadesInfo)[0]!.uri)).toBe(
      'bin/modules/commerce-services/commercefacades/extensioninfo.xml',
    );
    const hover = (extensionHover(project, target, shopfacadesInfo)?.contents as { value: string }).value;
    expect(hover).toContain('**commercefacades**: modules extension, loaded (listed)');
  });

  it('completes extension names, loaded ones first', () => {
    const at = cursor(shopfacadesInfo, 'shopcore');
    const items = extensionCompletions(project, extensionTargetAt(at.text, at.offset, 'extensioninfo')!, at.text);
    expect(items.map((i) => i.label)).toContain('unusedservices');
    const sorted = [...items].sort((a, b) => a.sortText!.localeCompare(b.sortText!)).map((i) => i.label);
    expect(sorted.at(-1)).toBe('unusedservices');
  });

  it('turns discovery problems into diagnostics', () => {
    const customOnly = discoverProject(findLayoutsInFolder(path.resolve(hybris, '../../custom-only'))[0]!);
    const byFile = diagnosticsByFile(customOnly);
    const [file, diagnostics] = [...byFile].find(([f]) => f.endsWith('localextensions.xml'))!;
    expect(file).toContain('custom-only');
    expect(diagnostics[0]).toMatchObject({ severity: 3, source: 'SAP Commerce', code: 'missing-extension' });
    expect(diagnostics[0]!.range.start.line).toBeGreaterThan(0);
  });
});
