import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { JavaFiles } from './javaFiles';
import { parseJavaMembers } from '../spring/javaSpring';
import { parseJavaOutline } from './javaOutline';
import { findLayoutsInFolder } from '../project/layout';
import { parseProperties } from '../project/properties';
import { LineIndex, type Range } from '../text';

const hybris = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris');

describe('parseProperties', () => {
  it('reads keys, values, escapes and continuations', () => {
    const props = parseProperties(
      [
        '# comment',
        '! also a comment',
        'a=1',
        'b : two words',
        'c three',
        'web.additionalWebSpringConfigs.x=classpath\\:/x/web-spring.xml',
        'list=one,\\',
        '     two',
        'empty=',
      ].join('\n'),
    );
    expect(Object.fromEntries(props)).toEqual({
      a: '1',
      b: 'two words',
      c: 'three',
      'web.additionalWebSpringConfigs.x': 'classpath:/x/web-spring.xml',
      list: 'one,two',
      empty: '',
    });
  });
});

describe('parseJavaOutline', () => {
  const text = `package com.example.shop.core.warranty.impl;

import javax.annotation.Resource;

/** A class "comment" with class Fake inside. */
public class DefaultWarrantyService implements WarrantyService
{
	// private static final String COMMENTED = "x";
	public static final String QUERY = "SELECT {pk} FROM {Warranty}";
	private static final String NAME = "with \\"escaped\\" quotes";

	@Resource(name = "flexibleSearchService")
	private FlexibleSearchService flexibleSearchService;

	@Qualifier("modelService")
	private ModelService modelService;

	@Override
	public List<WarrantyModel> getWarranties(final ProductModel product)
	{
		if (product == null) return List.of();
		String s = "class NotAType";
		return flexibleSearchService.search(QUERY);
	}

	enum Inner { A }
}
`;
  const outline = parseJavaOutline(text);
  const lines = new LineIndex(text);
  const at = (r: Range) => text.slice(lines.offsetAt(r.start), lines.offsetAt(r.end));

  it('finds the package and declared types, ignoring comments and strings', () => {
    expect(outline.packageName).toBe('com.example.shop.core.warranty.impl');
    expect(outline.types.map((t) => `${t.kind} ${t.name}`)).toEqual(['class DefaultWarrantyService', 'enum Inner']);
    expect(outline.qualifiedName).toBe('com.example.shop.core.warranty.impl.DefaultWarrantyService');
    expect(at(outline.types[0]!.nameRange)).toBe('DefaultWarrantyService');
  });

  it('finds declared methods', () => {
    expect(outline.methods.map((m) => m.name)).toEqual(['getWarranties']);
    expect(at(outline.methods[0]!.nameRange)).toBe('getWarranties');
  });

  it('finds String constants with their values', () => {
    expect(outline.constants.map((c) => [c.name, c.value])).toEqual([
      ['QUERY', 'SELECT {pk} FROM {Warranty}'],
      ['NAME', 'with \\"escaped\\" quotes'],
    ]);
    expect(at(outline.constants[0]!.valueRange)).toBe('SELECT {pk} FROM {Warranty}');
  });

  it('finds bean names in @Resource and @Qualifier', () => {
    expect(outline.beanNames.map((b) => `${b.annotation}:${b.name}`)).toEqual(['Resource:flexibleSearchService', 'Qualifier:modelService']);
    expect(at(outline.beanNames[0]!.valueRange)).toBe('flexibleSearchService');
  });
});

describe('JavaFiles on fixtures/shop', () => {
  const files = new JavaFiles(discoverProject(findLayoutsInFolder(path.dirname(hybris))[0]!));

  it('finds sources by fully qualified name in extensions and generated code', () => {
    expect(files.find('com.example.shop.core.warranty.impl.DefaultWarrantyService')).toBe(
      path.join(hybris, 'bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java'),
    );
    expect(files.find('com.example.shop.occ.controllers.WarrantyController')).toContain(path.join('shopocc', 'web', 'src'));
    expect(files.find('de.hybris.platform.core.model.product.ProductModel')).toContain(path.join('bootstrap', 'gensrc'));
    expect(files.find('com.example.shop.core.constants.GeneratedShopcoreConstants$TC')).toContain(path.join('shopcore', 'gensrc'));
    expect(files.find('de.hybris.platform.servicelayer.model.impl.DefaultModelService')).toBeUndefined();
  });

  it('finds generated files by simple name', () => {
    expect(files.findGenerated('WarrantyModel').map((f) => path.basename(f))).toEqual(['WarrantyModel.java']);
    expect(files.findGenerated('Nope')).toEqual([]);
  });

  it('knows the class name and extension of a file', () => {
    const file = files.find('com.example.shop.facades.populators.WarrantyPopulator')!;
    expect(files.qualifiedNameOf(file)).toBe('com.example.shop.facades.populators.WarrantyPopulator');
    expect(files.extensionOf(file)).toBe('shopfacades');
    expect(files.isGenerated(file)).toBe(false);
    expect(files.isGenerated(files.find('de.hybris.platform.core.model.product.ProductModel')!)).toBe(true);
  });
});

describe('Java members', () => {
  it('are the top-level type\'s supertypes, qualified by the imports, and its setters', () => {
    const text = 'package com.shop;\nimport de.hybris.platform.Base;\nimport java.util.List;\n/** A class. */\npublic class Thing extends Base implements Named, java.io.Serializable {\n  public void setName(String n) {}\n  public void setoAuth2Token(String t) {}\n  void settle() {}\n  public String getName() { return null; }\n}\n';
    expect(parseJavaMembers(text)).toEqual({ className: 'com.shop.Thing', supertypes: ['de.hybris.platform.Base', 'com.shop.Named', 'java.io.Serializable'], setters: ['setName', 'setoAuth2Token'] });
    // Lombok writes the setters: they can't be told.
    // Lombok writes the setters: they aren't known, the supertypes are.
    expect(parseJavaMembers('package a;\nimport lombok.Data;\n@Data\npublic class B implements C {\n  private String name;\n}\n')).toEqual({ className: 'a.B', supertypes: ['a.C'], setters: undefined });
  });
});
