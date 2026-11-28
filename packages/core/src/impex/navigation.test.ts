import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { impexCompletionAt } from './completion';
import { impexTargetAt, impexUsages, macroUsagesOf } from './navigation';
import { parseImpex } from './parser';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));

/** Parses `text` with `|` marking the cursor. */
function at(marked: string) {
  const offset = marked.indexOf('|');
  const doc = parseImpex(marked.replace('|', ''));
  return { doc, offset, slice: (s: { start: number; end: number }) => doc.text.slice(s.start, s.end) };
}

function target(marked: string): string {
  const { doc, offset, slice } = at(marked);
  const t = impexTargetAt(doc, types, offset);
  if (!t) return '-';
  switch (t.kind) {
    case 'attribute':
      return `attribute ${t.owner ?? '?'}.${t.qualifier} declared on ${t.declaredOn ?? '?'} at "${slice(t.span)}"`;
    case 'type':
      return `type ${t.code}`;
    case 'macro':
      return `macro ${t.name}${t.isDefinition ? ' (definition)' : ''}${t.definition ? ` = ${t.definition.value}` : ''}`;
    case 'config':
      return `config ${t.key}`;
    case 'modifier':
      return `${t.level} modifier ${t.modifier.key}`;
    case 'mode':
      return `mode ${t.header.mode}`;
    case 'documentIdColumn':
      return `id column &${t.qualifier}`;
    case 'documentId':
      return `id &${t.qualifier} ${t.value} (${t.role}) at "${slice(t.span)}"`;
    case 'class':
      return `class ${t.className}`;
    case 'bean':
      return `bean ${t.name} at "${slice(t.span)}"`;
    case 'cron':
      return `cron ${t.expression}`;
  }
}

describe('impexTargetAt', () => {
  it('finds modes, types, attributes and nested attributes', () => {
    expect(target('INSERT_UP|DATE ShopProduct;code')).toBe('mode INSERT_UPDATE');
    expect(target('INSERT_UPDATE Shop|Product;code')).toBe('type ShopProduct');
    expect(target('INSERT_UPDATE ShopProduct;co|de[unique=true]')).toBe('attribute ShopProduct.code declared on Product at "code"');
    expect(target('INSERT_UPDATE ShopProduct;catalogVersion(catalog(i|d),version)')).toBe('attribute Catalog.id declared on Catalog at "id"');
    expect(target('INSERT_UPDATE Product;warranties(Warr|anty.code)')).toBe('type Warranty');
    expect(target('INSERT_UPDATE Product;code;colo|ur')).toBe('attribute Product.colour declared on ? at "colour"');
  });

  it('finds modifiers on both levels', () => {
    expect(target('INSERT_UPDATE Product[batch|mode=true];code[unique=true]')).toBe('header modifier batchmode');
    expect(target('INSERT_UPDATE Product;code[uni|que=true]')).toBe('attribute modifier unique');
  });

  it('finds macros where they are defined and used, and $config- keys', () => {
    const text = ['$cv=catalogVersion(catalog(id),version)', '$lang=$config-shop.lang', 'INSERT_UPDATE Product;code;$c|v;name[lang=$lang]'].join('\n');
    expect(target(text)).toBe('macro cv = catalogVersion(catalog(id),version)');
    expect(target(text.replace('$c|v', '$cv').replace('$cv=', '$c|v='))).toBe('macro cv (definition) = catalogVersion(catalog(id),version)');
    expect(target(text.replace('$c|v', '$cv').replace('$config-shop', '$config-sh|op'))).toBe('config shop.lang');
  });
});

describe('impexUsages', () => {
  it('reports types and attributes by the type that declares them, macros at the reference', () => {
    const { doc, slice } = at(['$cv=catalogVersion(catalog(id),version)', 'INSERT_UPDATE ShopProduct;code[unique=true];$cv;warranties(Warranty.code);nothing|'].join('\n'));
    expect(impexUsages(doc, types).map((u) => `${u.kind} ${u.key} "${slice(u.span)}"`)).toEqual([
      'type shopproduct "ShopProduct"',
      'attribute product.code "code"',
      'attribute product.catalogversion "$cv"',
      'attribute catalogversion.catalog "$cv"',
      'attribute catalog.id "$cv"',
      'attribute catalogversion.version "$cv"',
      'attribute product.warranties "warranties"',
      'type warranty "Warranty"',
      'attribute warranty.code "code"',
    ]);
  });

  it('lists the references that see a macro definition', () => {
    const { doc, slice } = at(['$a=x|', 'INSERT Product;$a', '$a=y', 'INSERT Product;$a;$a'].join('\n'));
    expect(macroUsagesOf(doc, doc.macros[0]!).map(slice)).toEqual(['$a']);
    expect(macroUsagesOf(doc, doc.macros[1]!).length).toBe(2);
  });
});

function completion(marked: string): string {
  const { doc, offset, slice } = at(marked);
  const c = impexCompletionAt(doc, types, offset);
  if (!c) return '-';
  const span = `"${slice(c.span)}"`;
  switch (c.kind) {
    case 'attribute':
      return `attribute of ${c.owner?.code ?? '?'} ${span}`;
    case 'modifier':
      return `${c.level} modifier ${span}`;
    case 'modifierValue':
      return `value of ${c.key} ${span}`;
    case 'macro':
      return `macro ${c.macros.map((m) => m.name).join(',')} ${span}`;
    case 'value':
      return `value of column ${c.column.index} ${c.resolved.attribute?.attribute.qualifier ?? '?'} ${span}`;
    default:
      return `${c.kind} ${span}`;
  }
}

describe('impexCompletionAt', () => {
  it('completes modes and types', () => {
    expect(completion('INS|')).toBe('mode "INS"');
    expect(completion('INSERT_UPDATE Shop|')).toBe('type "Shop"');
    expect(completion('INSERT_UPDATE |')).toBe('type ""');
  });

  it('completes attributes of the type in scope', () => {
    expect(completion('INSERT_UPDATE ShopProduct;|')).toBe('attribute of ShopProduct ""');
    expect(completion('INSERT_UPDATE ShopProduct;code;war|')).toBe('attribute of ShopProduct "war"');
    expect(completion('INSERT_UPDATE ShopProduct;catalogVersion(catalog(|')).toBe('attribute of Catalog ""');
    expect(completion('INSERT_UPDATE ShopProduct;catalogVersion(catalog(id),ver|')).toBe('attribute of CatalogVersion "ver"');
    expect(completion('INSERT_UPDATE ShopProduct;warranties[mode=append](|')).toBe('attribute of Warranty ""');
    expect(completion('INSERT_UPDATE Product2WarrantyRelation;source(|')).toBe('attribute of Product ""');
    expect(completion('INSERT_UPDATE Product;picture(Media.co|')).toBe('attribute of Media "co"');
    expect(completion('INSERT_UPDATE Product;nothing(|')).toBe('attribute of ? ""');
  });

  it('completes modifiers and their values', () => {
    expect(completion('INSERT_UPDATE Product[|')).toBe('header modifier ""');
    expect(completion('INSERT_UPDATE Product;code[unique=true, all|')).toBe('attribute modifier "all"');
    expect(completion('INSERT_UPDATE Product;code[unique=|')).toBe('value of unique ""');
    expect(completion("INSERT_UPDATE Product;code[dateformat='dd.MM', mode=re|")).toBe('value of mode "re"');
  });

  it('completes macros defined above, and $config- keys', () => {
    expect(completion(['$a=1', '$b=2', 'INSERT_UPDATE Product;code[default=$|', '$c=3'].join('\n'))).toBe('macro a,b "$"');
    expect(completion('$lang=$config-shop.|')).toBe('config "$config-shop."');
  });

  it('completes values in data rows by column', () => {
    const text = ['INSERT_UPDATE Product;code[unique=true];approvalStatus(code)', ';p1;app|'].join('\n');
    expect(completion(text)).toBe('value of column 2 approvalStatus "app"');
    expect(completion(['INSERT_UPDATE Product;code', ';"a;b|'].join('\n'))).toBe('-');
  });

  it('completes nothing in comments', () => {
    expect(completion('# INSERT_UPDATE Product;|')).toBe('-');
  });
});
