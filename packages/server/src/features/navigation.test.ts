import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildBeanIndex, buildBeanTypeIndexNow, buildSpringIndex, buildTypeIndex, discoverProject, findLayoutsInFolder, JavaFiles, LineIndex, parseJavaMembers, parseSpringXml } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { declarationLink } from '../protocol';
import { beansCodeLenses, beansDefinition, beansHover, beansTargetAt } from './beansXml';
import { itemsCodeLenses, itemsDefinition, itemsTargetAt } from './itemsXml';
import { javaCodeLenses, javaDefinition, javaHover, javaHoverLinks } from './java';
import { springCompletions, springDefinition, springHover, springTargetAt } from './springXml';

const hybris = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris');
const model = discoverProject(findLayoutsInFolder(path.dirname(hybris))[0]!);
const project = {
  model,
  types: buildTypeIndex(model),
  beans: buildBeanIndex(model),
  spring: buildSpringIndex(model),
  java: new JavaFiles(model),
};
const custom = (p: string) => path.join(hybris, 'bin/custom/shop', p);
const relative = (uri: string) => path.relative(hybris, URI.parse(uri).fsPath);
const hoverText = (hover: { contents: unknown } | undefined) => (hover?.contents as { value: string } | undefined)?.value ?? '';

function cursor(file: string, needle: string, inside = 1) {
  const text = readFileSync(file, 'utf8');
  const offset = text.indexOf(needle);
  if (offset < 0) throw new Error(`${needle} not found in ${file}`);
  const lines = new LineIndex(text);
  return { text, offset: offset + inside, position: lines.positionAt(offset + inside), range: lines.range({ start: offset, end: offset + needle.length }) };
}

describe('Spring XML', () => {
  const facades = custom('shopfacades/resources/shopfacades-spring.xml');

  it('goes from a ref to the bean that wins', () => {
    const at = cursor(facades, 'ref="warrantyService"', 7);
    const target = springTargetAt(at.text, at.offset, project.java)!;
    expect(target).toMatchObject({ kind: 'reference', name: 'warrantyService' });
    const [location] = springDefinition(project, target, facades, at.range);
    expect(relative(location!.uri)).toBe('bin/custom/shop/shopcore/resources/shopcore-spring.xml');
  });

  it('resolves a test context file no context lists: its own beans, then the core context', () => {
    const file = custom('shopcore/resources/shopcore/test/shopcore-test-spring.xml');
    const text = '<beans>\n  <bean id="testClock" class="java.time.Clock"/>\n  <bean id="x" class="X"><property name="clock" ref="testClock"/><property name="s" ref="warrantyService"/></bean>\n</beans>\n';
    const loose = parseSpringXml(text, file, '');
    const at = (needle: string) => {
      const offset = text.indexOf(needle) + 'ref="'.length + 1;
      const lines = new LineIndex(text);
      return { target: springTargetAt(text, offset, project.java)!, range: lines.range({ start: offset, end: offset + 1 }) };
    };
    const own = at('ref="testClock"');
    expect(springDefinition(project, own.target, file, own.range, loose).map((l) => l.range.start.line)).toEqual([1]);
    const core = at('ref="warrantyService"');
    expect(relative(springDefinition(project, core.target, file, core.range, loose)[0]!.uri)).toBe('bin/custom/shop/shopcore/resources/shopcore-spring.xml');
  });

  it('names the jar of a bean that is a compiled class, and goes nowhere in it', () => {
    const at = cursor(facades, 'name="sampleWarrantyHelper"', 7);
    const target = springTargetAt(at.text, at.offset, project.java)!;
    expect(springDefinition(project, target, facades, at.range)).toEqual([]);
    expect(hoverText(springHover(project, target, facades))).toContain('`@Component` class in `commercefacadesserver.jar` of commercefacades (compiled, no source)');
  });

  it('goes from class to the Java source', () => {
    const at = cursor(facades, 'com.example.shop.facades.warranty.impl.DefaultWarrantyFacade', 5);
    const [location] = springDefinition(project, springTargetAt(at.text, at.offset, project.java)!, facades, at.range);
    expect(relative(location!.uri)).toBe('bin/custom/shop/shopfacades/src/com/example/shop/facades/warranty/impl/DefaultWarrantyFacade.java');
    expect(location!.range.start.line).toBeGreaterThan(0);
  });

  it('explains an overridden alias in the hover', () => {
    const file = path.join(hybris, 'bin/modules/commerce-services/commerceservices/resources/commerceservices-spring.xml');
    const at = cursor(file, 'commercePriceService"', 2);
    const text = hoverText(springHover(project, springTargetAt(at.text, at.offset, project.java)!, file));
    expect(text).toContain('**commercePriceService** → `shopCommercePriceService`');
    expect(text).toMatch(/alias in \[shopcore\]\(file:.*\) → bean in \[shopcore\]/);
    expect(text).toMatch(/Replaces alias in \[commerceservices\]/);
    expect(text).not.toContain('Not certain');
  });

  it('resolves names in the web context for web configuration', () => {
    const web = custom('shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml');
    const at = cursor(web, 'parent="defaultWarrantyFacade"', 9);
    const [location] = springDefinition(project, springTargetAt(at.text, at.offset, project.java)!, web, at.range);
    expect(relative(location!.uri)).toBe('bin/custom/shop/shopfacades/resources/shopfacades-spring.xml');
  });

  it('completes bean names in references', () => {
    const at = cursor(facades, 'ref="warrantyService"', 7);
    const labels = springCompletions(project.spring, springTargetAt(at.text, at.offset, project.java)!, at.text, facades).map((c) => c.label);
    expect(labels).toEqual(expect.arrayContaining(['warrantyService', 'modelService', 'commercePriceService']));
  });
});

describe('beans.xml', () => {
  const file = custom('shopfacades/resources/shopfacades-beans.xml');

  it('goes from a bean extension to its declaration and generated DTO', () => {
    const at = cursor(file, 'de.hybris.platform.commercefacades.product.data.ProductData');
    const target = beansTargetAt(at.text, at.offset)!;
    const files = beansDefinition(project, target, file, at.range).map((l) => path.basename(relative(l.uri)));
    expect(files).toEqual(['commercefacades-beans.xml', 'ProductData.java']);
  });

  it('goes from a class inside a generic property type to its bean', () => {
    const at = cursor(file, 'com.example.shop.facades.data.WarrantyData>', 3);
    const target = beansTargetAt(at.text, at.offset)!;
    expect(target).toMatchObject({ kind: 'class', className: 'com.example.shop.facades.data.WarrantyData' });
    expect(relative(beansDefinition(project, target, file, at.range)[0]!.uri)).toBe('bin/custom/shop/shopfacades/resources/shopfacades-beans.xml');
  });

  it('shows merged properties in the hover and links to generated classes', () => {
    const at = cursor(file, 'de.hybris.platform.commercefacades.product.data.ProductData');
    const text = hoverText(beansHover(project.beans, beansTargetAt(at.text, at.offset)!));
    expect(text).toContain('**ProductData**: DTO bean');
    expect(text).toMatch(/\| `warranties` \| `java\.util\.List<com\.example\.shop\.facades\.data\.WarrantyData>` \| shopfacades \|/);
    expect(beansCodeLenses(project, file).map((l) => l.command?.title)).toEqual(['WarrantyData.java', 'ProductData.java', 'WarrantyBadge.java']);
  });
});

describe('items.xml and Model classes', () => {
  const file = custom('shopcore/resources/shopcore-items.xml');

  it('links every item and enum type to its generated class', () => {
    expect(itemsCodeLenses(project, file).map((l) => l.command?.title)).toEqual([
      'WarrantyType.java',
      'ArticleApprovalStatus.java',
      'WarrantyModel.java',
      'ProductModel.java',
      'ShopProductModel.java',
    ].filter((t) => t !== 'ArticleApprovalStatus.java'));
  });

  it('includes the Model getter when going to an attribute', () => {
    const at = cursor(file, 'qualifier="warrantyYears"', 11);
    const files = itemsDefinition(project, itemsTargetAt(at.text, at.offset)!, file, at.range).map((l) => path.basename(relative(l.uri)));
    expect(files).toEqual(['ProductModel.java']);
  });
});

describe('Java', () => {
  const gensrc = path.join(hybris, 'bin/platform/bootstrap/gensrc');
  const read = (file: string) => readFileSync(file, 'utf8');

  it('goes from @Resource to the bean, in the web context for web code', () => {
    const service = custom('shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');
    const at = cursor(service, 'flexibleSearchService")', 3);
    expect(relative(javaDefinition(project, service, at.text, at.position)[0]!.uri)).toBe('bin/platform/ext/core/resources/core-spring.xml');
    expect(hoverText(javaHover(project, service, at.text, at.position))).toContain('**flexibleSearchService** → `defaultFlexibleSearchService`');

    // An abstract base class in no scanned package: the context of the controllers extending it.
    const base = custom('shopocc/web/src/com/example/shop/occ/BaseShopController.java');
    const inBase = cursor(base, 'warrantyFacade")', 3);
    expect(relative(javaDefinition(project, base, inBase.text, inBase.position)[0]!.uri)).toBe('bin/custom/shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml');

    const controller = custom('shopocc/web/src/com/example/shop/occ/controllers/WarrantyController.java');
    const web = cursor(controller, 'warrantyFacade")', 3);
    expect(relative(javaDefinition(project, controller, web.text, web.position)[0]!.uri)).toBe(
      'bin/custom/shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml',
    );
  });

  it('adds code lenses to Model classes, DTOs and classes used by Spring beans', () => {
    const lenses = (file: string) => javaCodeLenses(project, file, read(file)).map((l) => l.command?.title);
    expect(lenses(path.join(gensrc, 'com/example/shop/core/model/WarrantyModel.java'))).toEqual(['items.xml: shopcore, shopextras']);
    expect(lenses(path.join(gensrc, 'de/hybris/platform/commercefacades/product/data/ProductData.java'))).toEqual(['beans.xml: commercefacades, shopfacades']);
    expect(lenses(custom('shopcore/src/com/example/shop/core/price/impl/ShopCommercePriceService.java'))).toEqual(['Spring bean: shopCommercePriceService']);
  });

  // The class's sources tell the supertypes, as the project's class members index does.
  const supertypesOf = (className: string) => {
    const file = project.java.find(className);
    return file ? parseJavaMembers(read(file))?.supertypes : undefined;
  };
  const withTypes = { ...project, supertypesOf };
  // And the beans by type, once built.
  const beanTypes = buildBeanTypeIndexNow(project.spring, supertypesOf);
  const byType = { ...withTypes, beanTypes: () => beanTypes };

  it('adds a lens to each injected field and setter, to the bean of the name Spring looks up', () => {
    const job = custom('shopcore/src/com/example/shop/core/warranty/impl/WarrantyReminderJob.java');
    const text = read(job);
    const lineOf = (needle: string) => text.slice(0, text.indexOf(needle)).split('\n').length - 1;
    const lenses = javaCodeLenses(withTypes, job, text);
    expect(lenses.map((l) => `${l.range.start.line} ${l.command?.title}`)).toEqual([
      `${lineOf('public class WarrantyReminderJob')} Spring bean: warrantyReminderJob`,
      // Above the annotation, not between it and the field. The alias is followed.
      `${lineOf('@Resource\n\tprivate WarrantyService warrantyService')} Spring bean: defaultWarrantyService`,
      `${lineOf('@Autowired\n\tprivate WarrantyNotifier warrantyNotifier')} Spring bean: warrantyNotifier`,
      `${lineOf('@Autowired\n\t@Qualifier')} Spring bean: warrantyReminderSettings`,
      // extendedWarrantyService: no bean has the name. warrantyReminderSettings: its bean is no WarrantyNotifier.
      `${lineOf('@Autowired\n\tpublic void setChecks')} Spring bean: defaultWarrantyChecks`,
      `${lineOf('@Resource\n\tpublic void setWarrantyChannels')} Spring bean: warrantyChannels`,
    ]);
    // It opens the bean's definition, from the field's name.
    const command = lenses[1]!.command!;
    const fieldLine = lineOf('private WarrantyService warrantyService');
    expect(command.command).toBe('hybris.showLocations');
    expect(command.arguments![1]).toEqual({ line: fieldLine, character: text.split('\n')[fieldLine]!.indexOf('warrantyService') });
    expect(relative((command.arguments![2] as { uri: string }[])[0]!.uri)).toBe('bin/custom/shop/shopcore/resources/shopcore-spring.xml');
    // Without the supertypes, the field whose bean is of another class has its lens: whether it's of the type isn't known.
    expect(javaCodeLenses(project, job, text).filter((l) => l.command?.title === 'Spring bean: warrantyReminderSettings')).toHaveLength(2);
    // The setting off: the class's lens only.
    expect(javaCodeLenses(withTypes, job, text, { injectedBeans: false }).map((l) => l.command?.title)).toEqual(['Spring bean: warrantyReminderJob']);
    // With the beans by type, the two fields without a bean of their name get theirs.
    expect(javaCodeLenses(byType, job, text).map((l) => `${l.range.start.line} ${l.command?.title}`)).toEqual([
      ...lenses.slice(0, 4).map((l) => `${l.range.start.line} ${l.command?.title}`),
      `${lineOf('@Resource\n\tprivate WarrantyService extendedWarrantyService')} Spring bean: defaultWarrantyService`,
      `${lineOf('@Autowired\n\tprivate WarrantyNotifier warrantyReminderSettings')} Spring bean: warrantyNotifier`,
      ...lenses.slice(4).map((l) => `${l.range.start.line} ${l.command?.title}`),
    ]);
  });

  it('finds the bean by type where no bean has the name: the only one, the primary one, or all of several', () => {
    const service = custom('shopcore/src/com/example/shop/core/warranty/impl/WarrantyClaimService.java');
    const text = read(service);
    const lineOf = (needle: string) => text.slice(0, text.indexOf(needle)).split('\n').length - 1;
    const lenses = javaCodeLenses(byType, service, text);
    expect(lenses.map((l) => `${l.range.start.line} ${l.command?.title}`)).toEqual([
      `${lineOf('@Autowired\n\tprivate WarrantyClaimHandler')} Spring bean: defaultWarrantyClaimHandler`,
      `${lineOf('@Autowired\n\tprivate WarrantyExporter exporter')} Spring beans: 2`,
      `${lineOf('@Autowired\n\tprivate WarrantyLabeler labeler')} Spring bean: shopWarrantyLabeler`,
      // The bean of the field's name loses to the primary one.
      `${lineOf('@Autowired\n\tprivate WarrantyLabeler plainWarrantyLabeler')} Spring bean: shopWarrantyLabeler`,
      // The list: none.
    ]);
    // Both beans of the type, to peek at, from the field.
    const several = lenses[1]!.command!;
    expect(several.arguments![1]).toEqual({ line: lineOf('private WarrantyExporter exporter'), character: text.split('\n')[lineOf('private WarrantyExporter exporter')]!.indexOf('exporter') });
    expect((several.arguments![2] as { uri: string; range: { start: { line: number } } }[]).map((l) => relative(l.uri))).toEqual([
      'bin/custom/shop/shopcore/resources/shopcore-spring.xml',
      'bin/custom/shop/shopcore/resources/shopcore-spring.xml',
    ]);
    // Before the beans by type are built: by name only, so the field named as a bean keeps it.
    expect(javaCodeLenses(withTypes, service, text).map((l) => l.command?.title)).toEqual(['Spring bean: plainWarrantyLabeler']);
  });


  it('opens the bean a web module’s context gives the name of a bare @Resource field', () => {
    const controller = custom('shopocc/web/src/com/example/shop/occ/controllers/pages/WarrantyPageController.java');
    const lenses = javaCodeLenses(project, controller, read(controller));
    // The context's bean for warrantyFacade, not the core's.
    expect(lenses.map((l) => l.command?.title)).toEqual(['Spring bean: shopoccWarrantyFacade']);
    expect(relative((lenses[0]!.command!.arguments![2] as { uri: string }[])[0]!.uri)).toBe('bin/custom/shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml');
    // By type: the only bean of the class is the web context's.
    expect(javaCodeLenses(byType, controller, read(controller)).map((l) => l.command?.title)).toEqual(['Spring bean: shopoccWarrantyFacade', 'Spring bean: warrantyController']);
  });

  it('goes from a Model getter or attribute constant to items.xml', () => {
    const productModel = path.join(gensrc, 'de/hybris/platform/core/model/product/ProductModel.java');
    const getter = cursor(productModel, 'getWarrantyYears', 3);
    expect(relative(javaDefinition(project, productModel, getter.text, getter.position)[0]!.uri)).toBe('bin/custom/shop/shopcore/resources/shopcore-items.xml');
    const constant = cursor(productModel, 'WARRANTYYEARS =', 3);
    expect(relative(javaDefinition(project, productModel, constant.text, constant.position)[0]!.uri)).toBe('bin/custom/shop/shopcore/resources/shopcore-items.xml');
  });

  it('goes from a Model class, an enum or a DTO used in any Java file to its generated class', () => {
    const populator = custom('shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java');
    const at = (needle: string) => cursor(populator, needle, 3);
    const model = at('ProductModel source');
    expect(relative(javaDefinition(project, populator, model.text, model.position)[0]!.uri)).toBe('bin/platform/bootstrap/gensrc/de/hybris/platform/core/model/product/ProductModel.java');
    const dto = at('ProductData target');
    expect(relative(javaDefinition(project, populator, dto.text, dto.position)[0]!.uri)).toBe('bin/platform/bootstrap/gensrc/de/hybris/platform/commercefacades/product/data/ProductData.java');
    // The hover, for when Red Hat Java has none: the item type, and the generated class.
    const hover = hoverText(javaHover(project, populator, model.text, model.position));
    expect(hover).toContain('**Product**: item type');
    expect(hover).toContain('Generated class: [ProductModel.java]');
    expect(hoverText(javaHover(project, populator, dto.text, dto.position))).toContain('Generated class: [ProductData.java]');
  });

  it('leaves a class of the same name imported from elsewhere alone', () => {
    const file = custom('shopfacades/src/com/example/shop/facades/Other.java');
    const text = 'package x;\n\nimport com.acme.ProductModel;\n\nclass Other { ProductModel p; }\n';
    const position = new LineIndex(text).positionAt(text.lastIndexOf('ProductModel') + 2);
    expect(javaDefinition(project, file, text, position)).toEqual([]);
  });

  it('offers links for the Java extension hover on class names', () => {
    const populator = custom('shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java');
    const model = cursor(populator, 'ProductModel source', 3);
    expect(javaHoverLinks(project, populator, model.text, model.position).map((c) => c.title)).toEqual(['Open in items.xml']);
    const data = cursor(populator, 'ProductData target', 3);
    expect(javaHoverLinks(project, populator, data.text, data.position).map((c) => c.title)).toEqual(['Open in beans.xml']);
  });

  it('says what each hover link opens, which "Go to declaration" picks by', () => {
    const populator = custom('shopfacades/src/com/example/shop/facades/populators/WarrantyPopulator.java');
    const model = cursor(populator, 'ProductModel source', 3);
    const data = cursor(populator, 'ProductData target', 3);
    const service = custom('shopcore/src/com/example/shop/core/warranty/impl/DefaultWarrantyService.java');
    const bean = cursor(service, 'DefaultWarrantyService implements', 3);
    const items = javaHoverLinks(project, populator, model.text, model.position);
    const beans = javaHoverLinks(project, populator, data.text, data.position);
    const spring = javaHoverLinks(project, service, bean.text, bean.position);
    expect([...items, ...beans, ...spring].map((c) => `${c.opens}: ${c.title}`)).toEqual(['itemsXml: Open in items.xml', 'beansXml: Open in beans.xml', 'springBeans: Show Spring beans (1)']);
    expect(declarationLink(items)).toBe(items[0]);
    expect(declarationLink([...spring, ...beans])).toBe(beans[0]);
    expect(declarationLink(spring)).toBeUndefined();
    // By the field, not the title.
    expect(declarationLink([{ ...spring[0]!, title: 'Open in items.xml' }, { ...items[0]!, title: 'Elsewhere' }])?.title).toBe('Elsewhere');
  });
});
