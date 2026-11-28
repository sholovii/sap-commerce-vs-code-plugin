import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, impexCellAt, impexCompletionAt, impexTargetAt, parseImpex } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { toUri } from '../lsp';
import { Workspace } from '../workspace';
import { cronMarkdown, impexColumnMarkdown, impexCompletions, impexDefinition, impexDiagnostics, impexHover, impexReferences, impexUsagesOfAttribute, impexUsagesOfType } from './impex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const [project] = new Workspace(findLayoutsInFolder(shop), undefined, 'test', () => undefined).projects;
project!.load();

const importDir = path.join(hybris, 'bin/custom/shop/shopcore/resources/shopcore/import');
const warranties = path.join(importDir, 'essentialdata-warranties.impex');
const products = path.join(importDir, 'sampledata-products.impex');
const jobs = path.join(importDir, 'essentialdata-jobs.impex');
const scripts = path.join(importDir, 'sampledata-scripts.impex');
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
  it('validates the fixture files, with their classes once the jars are read', async () => {
    await project!.readCompiledInBackground();
    await project!.readJarsInBackground();
    for (const file of [warranties, products, jobs, scripts]) {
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
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:16',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:26',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:7',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:13',
      'bin/custom/shop/shopcore/resources/shopcore/import/sampledata-products.impex:7',
    ]);
  });

  it('adds ImpEx usages to find references from items.xml', () => {
    expect(impexUsagesOfType(project!, 'warranty').map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:21',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:7',
      'bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-warranties.impex:16',
      'bin/custom/shop/shopcore/resources/shopcore/import/sampledata-scripts.impex:3',
    ]);
    expect(impexUsagesOfAttribute(project!, 'ShopProduct', 'refurbished').map(where)).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore/import/sampledata-products.impex:7',
    ]);
  });

  it('goes from a document id to the rows that define it, and finds its uses', () => {
    const use = open(jobs, ';kettle;1;');
    expect(use.target).toMatchObject({ kind: 'documentId', qualifier: 'productRef', value: 'kettle', role: 'use' });
    expect(impexDefinition(project!, use.doc, use.target!, use.uri).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:18']);
    expect(impexReferences(project!, use.doc, use.target!, use.uri, false).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:23']);
    const column = open(jobs, '(&productRef)');
    expect(impexReferences(project!, column.doc, column.target!, column.uri, true).map(where)).toEqual([16, 21, 26].map((l) => `bin/custom/shop/shopcore/resources/shopcore/import/essentialdata-jobs.impex:${l}`));
  });

  it('goes from a class to its source, and from a springId to its bean', () => {
    const text = 'INSERT_UPDATE Warranty;code[unique=true];years[translator=com.example.shop.core.impex.WarrantyYearsTranslator]\n';
    const doc = parseImpex(text);
    const target = impexTargetAt(doc, project!.types, text.indexOf('WarrantyYears'))!;
    expect(target).toMatchObject({ kind: 'class', className: 'com.example.shop.core.impex.WarrantyYearsTranslator' });
    expect(impexDefinition(project!, doc, target, 'untitled:x').map(where)).toEqual(['bin/custom/shop/shopcore/src/com/example/shop/core/impex/WarrantyYearsTranslator.java:4']);
    // Given by a macro: the macro is the target.
    expect(open(jobs, '$yearsTranslator]').target).toMatchObject({ kind: 'macro', name: 'yearsTranslator' });
    const bean = open(jobs, ';warrantyReminderJob');
    expect(impexDefinition(project!, bean.doc, bean.target!, bean.uri).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-spring.xml:125']);
    const fromDefault = open(jobs, '=warrantyReminderJob]');
    expect(fromDefault.target).toMatchObject({ kind: 'bean', name: 'warrantyReminderJob' });
  });

  it('names the column of a value: the header cell, the attribute and its type', () => {
    const column = (file: string, needle: string, inside = 1) => {
      const { doc, offset } = open(file, needle);
      const cell = impexCellAt(doc, offset + inside - 1);
      return cell && impexColumnMarkdown(project!, doc, cell);
    };
    expect(column(warranties, 'Basic warranty')).toBe('**Column 2 of 5**: `name[lang=$lang]`\n\n`Warranty.name`: `localized:java.lang.String` · lang `$lang`');
    expect(column(warranties, ';EXTENDED;', 2)).toBe('**Column 3 of 5**: `type(code)`\n\n`Warranty.type`: `WarrantyType`');
    // A column given by a macro, and a value with a ; inside quotes.
    expect(column(warranties, ';;2')).toMatch(/^\*\*Column 2 of 3\*\*: `\$catalogVersion`\n\n`Product.catalogVersion`: `CatalogVersion` · unique · default `\$productCatalog:Staged`$/);
    expect(column(warranties, 'covers accidents')).toMatch(/^\*\*Column 2 of 5\*\*/);
    expect(column(jobs, 'coffeeMachine;P-2000')).toBe("**Column 1 of 3**: `&productRef`\n\nA document id column: the value names the row's item for references in this file.");
    // The empty subtype field says nothing; a value past the header has no column.
    expect(column(jobs, ';coffeeMachine', 0)).toBeUndefined();
    const extra = parseImpex('INSERT Warranty;code\n;w1;extra\n');
    expect(impexColumnMarkdown(project!, extra, impexCellAt(extra, 26)!)).toBe('**No column**: the header has 1 column, and this is value 2');
  });

  it('reads a cron expression in a hover', () => {
    const at = open(jobs, '0 0 2 ? * MON-FRI');
    const value = impexHover(project!, at.target!, at.doc)?.contents;
    expect(typeof value === 'object' && 'value' in value ? value.value : '').toBe(
      [
        '**Cron expression** (Quartz, seconds first)',
        '',
        'At 02:00, on Monday through Friday.',
        '',
        '| Field | Value | Means |',
        '|---|---|---|',
        '| Seconds | `0` | second 0 |',
        '| Minutes | `0` | minute 0 |',
        '| Hours | `2` | hour 2 |',
        '| Day of month | `?` | no value (the other day field decides) |',
        '| Month | `*` | every month |',
        '| Day of week | `MON-FRI` | Monday through Friday |',
      ].join('\n'),
    );
    expect(cronMarkdown('0 0 2 * * *')).toMatch(/^\*\*Cron expression\*\* \(Quartz, seconds first\)\n\nQuartz doesn't accept it: Support for specifying both/);
    expect(cronMarkdown('0 0 1 ? * MON/2')).toMatch(/\n\nNot read in words here; its fields:\n\n\| Field/);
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
