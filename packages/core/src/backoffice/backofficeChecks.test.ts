import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkBackoffice } from './backofficeChecks';
import { backofficeSlotAt, parseBackofficeConfig } from './backofficeConfig';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex } from '../text';
import { buildTypeIndex } from '../typeSystem/typeIndex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const model = discoverProject(findLayoutsInFolder(shop)[0]!);
const types = buildTypeIndex(model);
const fixture = path.join(shop, 'hybris/bin/custom/shop/shopcore/resources/shopcore-backoffice-config.xml');
const NS = `xmlns="http://www.hybris.com/cockpit/config" xmlns:lv="http://www.hybris.com/cockpitng/component/listView" xmlns:ea="http://www.hybris.com/cockpitng/component/editorArea" xmlns:df="http://www.hybris.com/cockpitng/component/dynamicForms"`;

function problems(body: string): string[] {
  const text = `<config ${NS}>\n${body}\n</config>`;
  const file = parseBackofficeConfig(text, '/gadgets-backoffice-config.xml', 'gadgets');
  const lines = new LineIndex(text);
  return checkBackoffice([file], types, { platformInstalled: true, isOwn: () => true, extensions: new Set(model.extensions.map((e) => e.name)) }).map(
    (p) => `${p.severity} ${p.code} ${text.slice(lines.offsetAt(p.location.range.start), lines.offsetAt(p.location.range.end))}`,
  );
}

describe('parseBackofficeConfig', () => {
  const text = readFileSync(fixture, 'utf8');
  const file = parseBackofficeConfig(text, fixture, 'shopcore');

  it('finds type codes and attribute paths by namespace, with the owner type', () => {
    expect(file.references.map((r) => `${r.role} ${r.owner ? `${r.owner}.` : ''}${r.value}`)).toEqual([
      'type-node Warranty',
      'context Warranty',
      'parent GenericItem',
      'column Warranty.code',
      'column Warranty.product.code',
      'context Warranty',
      'parent GenericItem',
      'editor-attribute Warranty.code',
      'editor-attribute Warranty.name',
      'editor-attribute Warranty.years',
      'context Warranty',
      'parent GenericItem',
      'search-field Warranty.code',
      'search-field Warranty.type',
      'sort-field Warranty.code',
      'context Warranty',
      'initialize Warranty',
      'wizard-property Warranty.code',
      'wizard-property Warranty.years',
    ]);
    expect(file.contexts.map((c) => `${c.component} ${c.mergeBy ?? '-'} ${c.parent ?? '-'}`)[0]).toBe('explorer-tree module auto');
  });

  it('finds the slot and path segment at an offset, also half-typed', () => {
    const at = backofficeSlotAt(file, text, text.indexOf('product.code') + 'product.co'.length)!;
    expect(at).toMatchObject({ segments: ['product', 'code'], index: 1, slot: { owner: 'Warranty', kind: 'attribute' } });
    expect(text.slice(at.segmentStart, at.segmentEnd)).toBe('code');
    const half = `<config ${NS}><context type="Warranty"><lv:list-view><lv:column qualifier=""/></lv:list-view></context></config>`;
    const parsed = parseBackofficeConfig(half, '/x', 'x');
    expect(backofficeSlotAt(parsed, half, half.indexOf('qualifier=""') + 11)).toMatchObject({ slot: { owner: 'Warranty' }, segments: [''] });
  });

  it('reports nothing in the fixture', () => {
    expect(checkBackoffice([file], types, { platformInstalled: true, isOwn: () => true, extensions: new Set(model.extensions.map((e) => e.name)) })).toEqual([]);
  });
});

describe('checkBackoffice', () => {
  it('reports unknown types and attributes, at the path segment that is wrong', () => {
    expect(
      problems(`<context type="Warrantee"/><context type="Warranty"><lv:list-view>
        <lv:column qualifier="colour"/><lv:column qualifier="product.colour"/>
      </lv:list-view></context>`),
    ).toEqual(['warning unknown-type Warrantee', 'warning unknown-attribute colour', 'warning unknown-attribute colour']);
  });

  it('leaves alone renderer columns, other namespaces, component and wizard contexts, and subtype attributes', () => {
    expect(
      problems(`<context type="Product"><lv:list-view><lv:column qualifier="preview" spring-bean="previewRenderer"/><lv:column qualifier="refurbished"/></lv:list-view>
        <df:dynamicForms><df:attribute qualifier="anything"/></df:dynamicForms></context>
        <context type="quicklist"/><context type="createProductWizard"/>`),
    ).toEqual([]);
  });

  it('checks merge-by values and that parent is a supertype or a loaded extension', () => {
    expect(
      problems(`<context type="Warranty" merge-by="type" parent="Product"/>
        <context type="ShopProduct" merge-by="type" parent="Product"/>
        <context merge-by="Type"/>
        <context merge-by="module" parent="shopcore"/><context merge-by="module" parent="nosuchbackoffice"/>`),
    ).toEqual([
      'warning parent-not-supertype Product',
      'warning unknown-merge-by Type',
      'warning unknown-parent-module nosuchbackoffice',
    ]);
  });
});
