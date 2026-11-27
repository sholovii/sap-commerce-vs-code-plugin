import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { impexPropertyUses, javaPropertyConstants, javaPropertyUses, springPropertyUses, type PropertyUse } from './propertyUses';

const shopcore = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop/shopcore');

/** Each use as `key [default] (constant): the text at its span`. */
const seen = (text: string, uses: PropertyUse[]) => uses.map((u) => `${u.key}${u.hasDefault ? ' [default]' : ''}${u.constant ? ` (${u.constant})` : ''}: ${text.slice(u.span.start, u.span.end)}`);

describe('where properties are read', () => {
  it('in Java: Config, getConfiguration(), @Value, with literals and constants of the class', () => {
    const text = readFileSync(path.join(shopcore, 'src/com/example/shop/core/warranty/impl/WarrantyReminderSettings.java'), 'utf8');
    expect(seen(text, javaPropertyUses(text))).toEqual([
      'shop.default.language: shop.default.language',
      'shop.warranty.default.years: shop.warranty.default.years',
      'shop.warranty.service.url (SERVICE_URL_KEY): SERVICE_URL_KEY',
      'shop.warranty.reminders.max [default]: shop.warranty.reminders.max',
    ]);
    // The declaration of the constant, for navigation from there.
    expect(seen(text, javaPropertyConstants(text))).toEqual(['shop.warranty.service.url (SERVICE_URL_KEY): shop.warranty.service.url']);
  });

  it('in Java: the typed getters, defaults, and what isn\'t followed', () => {
    const text = [
      'class A {',
      '  static final private String KEY = "a.key";',
      '  private final static String OTHER = "b.key";',
      '  void m() {',
      '    Config.getBoolean("c.key", false);',
      '    de.hybris.platform.util.Config.getString(KEY, "x");',
      '    configurationService.getConfiguration().getInt(OTHER);',
      '    getConfiguration().getList("d.key", List.of());',
      '    Config.getParameter(prefix + ".e");',
      '    Config.getParameter(Other.KEY);',
      '    otherConfig.getString("not.a.property");',
      '  }',
      '  @Value("${f.key:fallback}") String f;',
      '  @Value(value = "#{\'${g.key}\'.split(\',\')}") List<String> g;',
      '  @Value("${" + KEY + ":}") String h;',
      '}',
    ].join('\n');
    expect(seen(text, javaPropertyUses(text))).toEqual([
      'c.key [default]: c.key',
      'a.key [default] (KEY): KEY',
      'b.key (OTHER): OTHER',
      'd.key [default]: d.key',
      'f.key [default]: f.key',
      'g.key: g.key',
      'a.key [default] (KEY): KEY',
    ]);
    expect(javaPropertyUses('class B { void m() { System.out.println("x"); } }')).toEqual([]);
  });

  it('in Spring XML: placeholders outside comments, nested ones in a default too', () => {
    const text = '<beans>\n<!-- ${commented.out} -->\n<bean p:url="${shop.url}" p:size="${shop.size:${shop.default.size}}"/>\n</beans>';
    expect(seen(text, springPropertyUses(text))).toEqual(['shop.url: shop.url', 'shop.size [default]: shop.size', 'shop.default.size: shop.default.size']);
  });

  it('in ImpEx: $config- macros outside comment lines', () => {
    const text = '# $config-commented\n$lang=$config-shop.default.language\n';
    expect(seen(text, impexPropertyUses(text))).toEqual(['shop.default.language: shop.default.language']);
  });
});
