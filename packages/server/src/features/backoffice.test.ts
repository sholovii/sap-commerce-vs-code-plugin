import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, parseBackofficeConfig } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { Workspace } from '../workspace';
import { backofficeCompletions, backofficeDefinition, backofficeDiagnosticsByFile, backofficeHover } from './backoffice';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const [project] = new Workspace(findLayoutsInFolder(shop), undefined, 'test', () => undefined).projects;
project!.load();
const configFile = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore-backoffice-config.xml');
const text = readFileSync(configFile, 'utf8');
const config = parseBackofficeConfig(text, configFile, 'shopcore');
const where = (l: { uri: string; range: { start: { line: number } } }) => `${path.relative(hybris, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;
const inside = (needle: string, into = 1) => text.indexOf(needle) + into;

describe('Backoffice config in the server', () => {
  it('goes from types and attribute paths to items.xml', () => {
    expect(backofficeDefinition(project!, config, text, inside('"Warranty" id'))?.map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:32']);
    expect(backofficeDefinition(project!, config, text, inside('product.code', 2))?.map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:25']);
    expect(backofficeDefinition(project!, config, text, inside('product.code', 9))?.map(where)).toEqual(['bin/platform/ext/core/resources/core-items.xml:77']);
    expect(backofficeDefinition(project!, config, text, inside('newWarranty.years', 14))?.map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:46']);
  });

  it('shows the attribute in a hover, for the path segment under the cursor', () => {
    const hover = backofficeHover(project!, config, text, inside('product.code', 9));
    const value = hover && typeof hover.contents === 'object' && 'value' in hover.contents ? hover.contents.value : '';
    expect(value).toMatch(/^\*\*Product\.code\*\*/);
  });

  it('completes attributes of the type the path has reached, and types', () => {
    const half = text.replace('qualifier="product.code"', 'qualifier="product."');
    const parsed = parseBackofficeConfig(half, configFile, 'shopcore');
    const items = backofficeCompletions(project!, parsed, half, half.indexOf('"product."') + 9) ?? [];
    expect(items.map((i) => i.label)).toEqual(expect.arrayContaining(['code', 'warrantyYears', 'catalogVersion']));
    expect((backofficeCompletions(project!, config, text, inside('"Warranty" id')) ?? []).map((i) => i.label)).toEqual(expect.arrayContaining(['Warranty', 'Product']));
  });

  it('publishes no problems for the fixture config', () => {
    expect([...backofficeDiagnosticsByFile(project!, () => undefined)]).toEqual([]);
  });
});
