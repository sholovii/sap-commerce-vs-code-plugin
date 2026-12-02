import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DocumentSymbol } from 'vscode-languageserver';
import { parseImpex } from '@vscode-hybris/core';
import { backofficeOutline, beansOutline, extensionConfigOutline, impexOutline, isSpringXml, itemsOutline, processOutline, springOutline } from './outline';

const custom = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop');
/** name (detail) and children, indented. */
function tree(symbols: DocumentSymbol[] | undefined, depth = 0): string[] {
  return (symbols ?? []).flatMap((s) => [`${'  '.repeat(depth)}${s.name}${s.detail ? ` (${s.detail})` : ''}`, ...tree(s.children, depth + 1)]);
}

describe('outlines', () => {
  it('names the types, attributes, relation ends and enum values of an items.xml', () => {
    const outline = tree(itemsOutline(readFileSync(path.join(custom, 'shopcore/resources/shopcore-items.xml'), 'utf8')));
    expect(outline).toEqual(expect.arrayContaining([
      'Collection types (1)',
      '  WarrantyCodeList (list of java.lang.String)',
      'Enum types (2)',
      '  WarrantyType',
      '    STANDARD',
      '  ArticleApprovalStatus (adds values)',
      'Map types (1)',
      '  WarrantyTermsMap (Language → java.lang.String)',
      'Relations (1)',
      '  Product2WarrantyRelation (Product (one) ↔ Warranty (many))',
      '    product (source: Product (one))',
      '    warranties (target: Warranty (many))',
      'Item types (2)',
      '  Warranty',
      '    Warranty (extends GenericItem · table Warranties)',
      '      code (java.lang.String)',
      '      warrantyCodeIdx (index on code, unique)',
      '  Product',
      '    Product (adds to the type)',
      '      warrantyYears (java.lang.Integer)',
      '    ShopProduct (extends Product)',
    ]));
  });

  it('selects the code value, and spans the whole element', () => {
    const text = readFileSync(path.join(custom, 'shopcore/resources/shopcore-items.xml'), 'utf8');
    const types = itemsOutline(text).find((s) => s.name === 'Item types')!;
    const warranty = types.children!.find((s) => s.name === 'Warranty')!.children![0]!;
    const lines = text.split('\n');
    const { start, end } = warranty.selectionRange;
    expect(lines[start.line]!.slice(start.character, end.character)).toBe('Warranty');
    expect(warranty.range.end.line).toBeGreaterThan(warranty.range.start.line);
  });

  it('names the beans, properties and enum values of a beans.xml', () => {
    const outline = tree(beansOutline(readFileSync(path.join(custom, 'shopfacades/resources/shopfacades-beans.xml'), 'utf8')));
    expect(outline).toEqual(expect.arrayContaining([
      'WarrantyData (com.example.shop.facades.data)',
      '  code (String)',
      'ProductData (de.hybris.platform.commercefacades.product.data)',
      '  warranties (java.util.List<com.example.shop.facades.data.WarrantyData>)',
      'WarrantyBadge (com.example.shop.facades.data)',
      '  GOLD',
    ]));
  });

  const read = (p: string) => readFileSync(path.join(custom, p), 'utf8');

  it('names the nodes of a business process and where they lead', () => {
    expect(tree(processOutline(read('shopcore/resources/shopcore/processes/warranty-process.xml')))).toEqual([
      'warranty-process (WarrantyModel)',
      '  checkWarranty (checkWarrantyAction)',
      '    OK → waitForExpiry',
      '    NOK → error',
      '  waitForExpiry (wait)',
      '    then → sendReminder',
      '  sendReminder (sendWarrantyReminderAction)',
      '    OK → success',
      '  error (ERROR)',
      '  success (SUCCEEDED)',
    ]);
  });

  it('names the beans, aliases, imports and scans of a Spring file', () => {
    const text = read('shopcore/resources/shopcore-spring.xml');
    expect(isSpringXml(text)).toBe(true);
    expect(isSpringXml(read('shopcore/resources/shopcore-items.xml'))).toBe(false);
    expect(tree(springOutline(text))).toEqual([
      'warrantyService (→ defaultWarrantyService)',
      'defaultWarrantyService (com.example.shop.core.warranty.impl.DefaultWarrantyService)',
      'commercePriceService (→ shopCommercePriceService)',
      'shopCommercePriceService (com.example.shop.core.price.impl.ShopCommercePriceService)',
      'com.example.shop.core.process (component scan)',
      '(WarrantyConfig) (com.example.shop.core.config.WarrantyConfig)',
      'warrantyProcessDefinitionResource (de.hybris.platform.processengine.definition.ProcessDefinitionResource)',
      'warrantyReminderSettings (com.example.shop.core.warranty.impl.WarrantyReminderSettings)',
      'warrantyInterceptor (com.example.shop.core.interceptors.WarrantyInterceptor)',
      'warrantyInterceptorMapping (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      'productCodePrepareInterceptor (com.example.shop.core.interceptors.ProductCodePrepareInterceptor)',
      'productCodePrepareMapping (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      'shopProductPrepareInterceptor (com.example.shop.core.interceptors.ShopProductPrepareInterceptor)',
      'shopProductPrepareMapping (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      'shopProductValidator (com.example.shop.core.interceptors.ShopProductValidator)',
      'shopProductValidatorMapping (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      '(InterceptorMapping) (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      'shopProductDefaultsInterceptor (com.example.shop.core.interceptors.ShopProductDefaultsInterceptor)',
      'productDefaultsMapping (de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping)',
      'warrantyChecks (→ defaultWarrantyChecks)',
      'defaultWarrantyChecks (util:list)',
      'warrantyChannels (util:map)',
      'warrantyNotifier (com.example.shop.core.warranty.impl.WarrantyNotifier)',
      'shopWarrantyChecksDirective (parent listMergeDirective)',
      '(mapMergeDirective) (parent mapMergeDirective)',
      '(mapMergeDirective) (parent mapMergeDirective)',
      'smsChannelDirective (parent listMergeDirective)',
      'warrantyReminderJob (com.example.shop.core.warranty.impl.WarrantyReminderJob)',
      'warrantyClaimProcessDefinitionResource (de.hybris.platform.processengine.definition.ProcessDefinitionResource)',
      'defaultWarrantyClaimHandler (com.example.shop.core.warranty.impl.DefaultWarrantyClaimHandler)',
      'csvWarrantyExporter (com.example.shop.core.warranty.impl.FileWarrantyExporter)',
      'xmlWarrantyExporter (com.example.shop.core.warranty.impl.FileWarrantyExporter)',
      'plainWarrantyLabeler (com.example.shop.core.warranty.impl.PlainWarrantyLabeler)',
      'shopWarrantyLabeler (com.example.shop.core.warranty.impl.ShopWarrantyLabeler)',
    ]);
  });

  it('names the contexts of a Backoffice config, and the extensions of the configuration files', () => {
    expect(tree(backofficeOutline(read('shopcore/resources/shopcore-backoffice-config.xml'))).slice(0, 2)).toEqual([
      'explorer-tree (merge-by module · parent auto)',
      'listview (Warranty · merge-by type · parent GenericItem)',
    ]);
    expect(tree(extensionConfigOutline(read('shopcore/extensioninfo.xml')))[0]).toBe('shopcore (extension)');
    const local = readFileSync(path.resolve(custom, '../../../config/localextensions.xml'), 'utf8');
    expect(tree(extensionConfigOutline(local))).toEqual(expect.arrayContaining(['shopcore', '${HYBRIS_BIN_DIR}/custom/shop/shopocc (dir)']));
  });

  it('lists the macros, blocks with their columns, and user rights of an ImpEx file in order', () => {
    const text = '$lang=en\nINSERT_UPDATE Warranty;code[unique=true];name[lang=$lang]\n;a;A\n;b;B\n$START_USERRIGHTS\nType;UID\nUserGroup;g\n$END_USERRIGHTS\n';
    expect(tree(impexOutline(parseImpex(text)))).toEqual(['$lang (en)', 'INSERT_UPDATE Warranty (2 rows)', '  code ([unique=true])', '  name ([lang=$lang])', 'user rights']);
  });
});
