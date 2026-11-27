import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, impexCompletionAt, impexTargetAt, parseImpex } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { toUri } from '../lsp';
import { Workspace } from '../workspace';
import { impexCompletions, impexDefinition, impexDiagnostics, impexHover, impexReferences, impexUsagesOfAttribute, impexUsagesOfType } from './impex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const [project] = new Workspace(findLayoutsInFolder(shop), undefined, 'test', () => undefined).projects;
project!.load();

const importDir = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore/import');
const warranties = path.join(importDir, 'essentialdata-warranties.impex');
const products = path.join(importDir, 'sampledata-products.impex');
const where = (l: { uri: string; range: { start: { line: number } } }) => `${path.relative(hybris, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}`;

/** The fixture file parsed, with the cursor inside the `nth` occurrence of `needle`. */
function open(file: string, needle: string, nth = 0) {
  const text = readFileSync(file, 'utf8');
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  if (offset < 0) throw new Error(`${needle} not in ${file}`);
  const doc = parseImpex(text);
  return { doc, offset: offset + 1, target: impexTargetAt(doc, project!.types, offset + 1), uri: toUri(file) };
}

describe('ImpEx in the server', () => {
  it('validates the fixture files', () => {
    for (const file of [warranties, products]) {
      const diagnostics = impexDiagnostics(project!, parseImpex(readFileSync(file, 'utf8')));
      expect(diagnostics.map((d) => `${d.code} ${d.message}`), file).toEqual([]);
    }
  });

  it('marks unused macros as unnecessary hints', () => {
    const [diagnostic] = impexDiagnostics(project!, parseImpex('$unused=1\n'));
    expect(diagnostic).toMatchObject({ code: 'unused-macro', severity: 4, tags: [1] });
  });

  it('goes to the items.xml declaration of types and attributes', () => {
    const type = open(warranties, 'Warranty;');
    expect(impexDefinition(project!, type.doc, type.target!, type.uri).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:32']);
    const attribute = open(warranties, 'type(code)');
    expect(attribute.target).toMatchObject({ kind: 'attribute', qualifier: 'type', declaredOn: 'Warranty' });
    expect(impexDefinition(project!, attribute.doc, attribute.target!, attribute.uri).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:42']);
    const inherited = open(products, 'code[unique=true]');
    expect(impexDefinition(project!, inherited.doc, inherited.target!, inherited.uri).map(where)).toEqual(['bin/platform/ext/core/resources/core-items.xml:77']);
  });

  it('goes from a macro to its definition, and from $config- to the property', () => {
    const macro = open(warranties, '$lang]');
    expect(impexDefinition(project!, macro.doc, macro.target!, macro.uri).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:4']);
    const config = open(warranties, '$config-shop.default.language');
    expect(impexDefinition(project!, config.doc, config.target!, config.uri).map(where)).toEqual(['bin/custom/shop/shopcore/project.properties:2']);
  });

  it('finds usages of a macro in its file, and of attributes across ImpEx files', () => {
    const macro = open(warranties, '$catalogVersion=');
    expect(impexReferences(project!, macro.doc, macro.target!, macro.uri, false).map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:7',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:13',
    ]);
    const code = open(products, 'code[unique=true]');
    expect(impexReferences(project!, code.doc, code.target!, code.uri, false).map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:7',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:13',
      'bin/custom/shop/shopcore/resources/shopcore/import/sampledata-products.impex:7',
    ]);
  });

  it('adds ImpEx usages to find references from items.xml', () => {
    expect(impexUsagesOfType(project!, 'warranty').map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:7',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:16',
    ]);
    expect(impexUsagesOfAttribute(project!, 'ShopProduct', 'refurbished').map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/sampledata-products.impex:7',
    ]);
  });

  it('shows a hover for macros, $config- keys and modifiers', () => {
    const hover = (file: string, needle: string) => {
      const at = open(file, needle);
      const value = impexHover(project!, at.target!)?.contents;
      return typeof value === 'object' && 'value' in value ? value.value : undefined;
    };
    expect(hover(warranties, '$defaultYears]')).toBe('**$defaultYears** = `$config-shop.warranty.default.years`');
    // The value that wins, and the files that define the key in the order they're read.
    const config = hover(warranties, '$config-shop.warranty')!;
    expect(config).toMatch(/^\*\*shop\.warranty\.default\.years\*\* = `3`\n/);
    expect(config).toMatch(/1\. \[shopcore, project\.properties\]\(.*#L3\) `2`\n2\. \[local\.properties\]\(.*#L1\) `3` \(wins\)$/);
    expect(hover(warranties, 'unique=true];name')).toMatch(/^\*\*unique\*\* \(column modifier\)/);
  });

  it('completes attributes with relation ends and inherited ones, and enum values in rows', () => {
    const complete = (text: string) => {
      const doc = parseImpex(text.replace('|', ''));
      const completion = impexCompletionAt(doc, project!.types, text.indexOf('|'))!;
      return impexCompletions(project!, doc, completion).map((i) => i.label);
    };
    const attributes = complete('INSERT_UPDATE Warranty;|');
    expect(attributes).toEqual(expect.arrayContaining(['code', 'name', 'type', 'years', 'product', 'creationtime']));
    expect(attributes.indexOf('code')).toBeLessThan(attributes.indexOf('creationtime'));
    expect(complete('INSERT_UPDATE Warranty;code;type(code)\n;w1;|')).toEqual(['STANDARD', 'EXTENDED']);
    expect(complete('INSERT_UPDATE Product2WarrantyRelation;|').slice(0, 2)).toEqual(['source', 'target']);
    expect(complete('INSERT_UPDATE Warranty;code[unique=|')).toEqual(['true', 'false']);
    expect(complete('$x=$config-shop.|')).toEqual(expect.arrayContaining(['$config-shop.default.language']));
  });
});
