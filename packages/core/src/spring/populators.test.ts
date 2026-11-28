import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JavaFiles } from '../java/javaFiles';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { readText } from '../readText';
import { parseJavaMembers } from './javaSpring';
import { isClassOf, PopulatorIndex, POPULATOR_LIST_INTERFACE, type AssembledPopulators, type PopulatorRef } from './populators';
import { buildSpringIndex, SpringIndex, type SpringContext } from './springIndex';
import { parseSpringXml, type SpringFile } from './springXml';

const BEANS = 'xmlns="http://www.springframework.org/schema/beans" xmlns:util="http://www.springframework.org/schema/util" xmlns:p="http://www.springframework.org/schema/p"';

describe('what the parse keeps of populators', () => {
  const parsed = parseSpringXml(
    `<beans ${BEANS}>
	<bean id="options" class="a.Configurable">
		<property name="populators">
			<map key-type="a.Option" merge="true">
				<entry key="BASIC" value-ref="basic"/>
				<entry><key><value>PRICE</value></key><ref bean="price"/></entry>
				<entry key="INNER"><bean class="a.Inner"/></entry>
			</map>
		</property>
	</bean>
	<util:list id="shared"><ref bean="basic"/><bean class="a.Other"/></util:list>
	<bean id="one" class="a.Converter"><property name="populators" ref="shared"/></bean>
	<bean id="many" class="a.Converter"><property name="populators"><list><ref bean="basic"/></list></property></bean>
</beans>`,
    '/x/spring.xml',
    'shop',
  );
  const bean = (id: string) => parsed.beans.find((b) => b.id === id)!;

  it('keeps a map\'s entries with their keys, and a util:list\'s items', () => {
    const map = bean('options').properties![0]!;
    expect(map.merge).toBe(true);
    expect(map.entries?.map((e) => `${e.key}=${e.value.kind === 'ref' ? e.value.name : e.value.kind === 'bean' ? parsed.beans[e.value.bean]!.className : '?'}`)).toEqual([
      'BASIC=basic',
      'PRICE=price',
      'INNER=a.Inner',
    ]);
    expect(bean('shared').items?.map((v) => (v.kind === 'ref' ? v.name : v.kind === 'bean' ? parsed.beans[v.bean]!.className : '?'))).toEqual(['basic', 'a.Other']);
  });

  it('tells a list of one from a ref', () => {
    expect(bean('one').properties![0]).toMatchObject({ values: [{ kind: 'ref', name: 'shared' }] });
    expect(bean('one').properties![0]!.collection).toBeUndefined();
    expect(bean('many').properties![0]!.collection).toBe(true);
  });
});

describe('whether a class is of a type', () => {
  const classes: Record<string, string[]> = { 'a.Mine': ['a.Base'], 'a.Base': ['de.hybris.platform.converters.impl.AbstractPopulatingConverter'], 'a.Jdk': ['java.util.Observable'], 'a.Plain': ['java.lang.Object'] };
  const supertypes = (name: string) => classes[name];

  it('follows the supertypes, and knows the platform\'s classes without reading them', () => {
    expect(isClassOf('a.Mine', POPULATOR_LIST_INTERFACE, supertypes)).toBe(true);
    expect(isClassOf('a.Plain', POPULATOR_LIST_INTERFACE, supertypes)).toBe(false);
    expect(isClassOf('a.Jdk', POPULATOR_LIST_INTERFACE, supertypes)).toBeUndefined();
  });
});

/** A core context of one file, with the platform's beans first. */
function oneFile(beans: string, dependsOn: (a: string, b: string) => boolean = () => true): PopulatorIndex {
  const platform = parseSpringXml(
    `<beans ${BEANS}>
	<bean class="de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor"/>
	<bean id="abstractPopulatingConverter" class="de.hybris.platform.converters.impl.AbstractPopulatingConverter" abstract="true"/>
	<bean id="abstractPopulatorList" class="de.hybris.platform.converters.impl.DefaultPopulatorList" abstract="true"/>
	<bean id="modifyPopulatorList" class="de.hybris.platform.converters.impl.ModifyPopulatorList" abstract="true"/>
	<bean id="a" class="x.A"/><bean id="b" class="x.B"/><bean id="c" class="x.C"/><bean id="d" class="x.D"/>
</beans>`,
    '/p/platform-spring.xml',
    'platformservices',
  );
  const own = parseSpringXml(`<beans ${BEANS}>${beans}</beans>`, '/o/own-spring.xml', 'own');
  const files = new Map<string, SpringFile>([
    [platform.file, platform],
    [own.file, own],
  ]);
  const contexts: SpringContext[] = [{ id: 'core', kind: 'core', label: 'core context', files: [platform.file, own.file] }];
  return new PopulatorIndex(new SpringIndex(contexts, files, dependsOn), () => undefined);
}

const shown = (r: PopulatorRef) => r.name ?? r.className ?? '?';
const run = (assembled: AssembledPopulators | undefined) =>
  assembled?.kind === 'list' ? assembled.populators.map((e) => shown(e.populator)) : assembled?.options.map((o) => `${o.key}=${shown(o.populator)}`);

describe('a converter\'s populators, as the platform assembles them', () => {
  it('merges the parents\' lists, takes out what is declared twice, then applies the changes in order', () => {
    const index = oneFile(`
	<bean id="base" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/><ref bean="b"/><ref bean="a"/></list></property></bean>
	<bean id="middle" parent="base" abstract="true"><property name="populators"><list merge="true"><ref bean="c"/></list></property></bean>
	<bean id="leaf" parent="middle"><property name="populators"><list merge="true"><ref bean="d"/></list></property></bean>
	<bean id="replacing" parent="base"><property name="populators"><list><ref bean="d"/></list></property></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="base"/><property name="remove" ref="a"/></bean>
	<bean parent="modifyPopulatorList" p:list-ref="base" p:add-ref="b"/>
	<bean parent="modifyPopulatorList"><property name="list" ref="leaf"/><property name="remove" ref="d"/></bean>`);
    // The base: a, b (the second a taken out), then a removed and b added again: it runs twice.
    const base = index.forName('core', 'base')!;
    expect(run(base)).toEqual(['b', 'b']);
    expect(base.kind === 'list' && base.populators[1]!.again).toBe(true);
    expect(base.kind === 'list' && base.duplicates.map(shown)).toEqual(['a']);
    // Its children get the base's changes, as their chain of parent names has it: one merged, one replacing the list.
    expect(run(index.forName('core', 'leaf'))).toEqual(['b', 'c', 'b']);
    expect(run(index.forName('core', 'replacing'))).toEqual(['d', 'b']);
    const leaf = index.forName('core', 'leaf')!;
    expect(leaf.kind === 'list' && leaf.removed.map((r) => `${shown(r.entry.populator)} by ${r.by.position}`)).toEqual(['a by 8', 'd by 10']);
  });

  it('follows aliases to the list, and takes a changed bean\'s add from its parent', () => {
    const index = oneFile(`
	<alias name="realConverter" alias="theConverter"/>
	<bean id="realConverter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean id="other" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/><ref bean="b"/></list></property></bean>
	<bean id="addC" parent="modifyPopulatorList"><property name="list" ref="theConverter"/><property name="add" ref="c"/></bean>
	<bean parent="addC"><property name="list" ref="other"/><property name="remove" ref="a"/></bean>`);
    expect(run(index.forName('core', 'theConverter'))).toEqual(['a', 'c']);
    expect(run(index.forName('core', 'other'))).toEqual(['b', 'c']);
  });

  it('reads a ref to a util:list as its items, and a ref to a populator list as that one populator', () => {
    const index = oneFile(`
	<util:list id="shared"><ref bean="a"/><ref bean="b"/></util:list>
	<bean id="fromList" parent="abstractPopulatingConverter" p:populators-ref="shared"/>
	<bean id="aList" parent="abstractPopulatorList"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean id="fromPopulatorList" parent="abstractPopulatingConverter"><property name="populators" ref="aList"/></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="aList"/><property name="add" ref="c"/></bean>`);
    expect(run(index.forName('core', 'fromList'))).toEqual(['a', 'b']);
    expect(run(index.forName('core', 'fromPopulatorList'))).toEqual(['aList']);
    expect(run(index.forName('core', 'aList'))).toEqual(['a', 'c']);
    // Where a bean runs: aList in the converter, a in the list (which is in the converter).
    const a = index.spring.resolve('core', 'a')!.bean!;
    expect(index.containersOf('core', a).map((c) => `${c.container.bean.id}@${c.position}`)).toEqual(['fromList@0', 'aList@0']);
  });

  it('goes by the definition a name has, when an alias of that name comes later (Spring keeps the definition)', () => {
    // As SAP's extensions do with abstractPopulatingConverter: the alias takes the name for `parent`
    // and getBean, but the post processor's chain of names still finds the first definition.
    const index = oneFile(`
	<bean id="betterBase" parent="abstractPopulatingConverter" abstract="true"/>
	<alias name="betterBase" alias="abstractPopulatingConverter"/>
	<bean id="converter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="converter"/><property name="add" ref="b"/></bean>`);
    expect(run(index.forName('core', 'converter'))).toEqual(['a', 'b']);
    expect(index.of('core').brokenChains).toEqual([]);
  });

  it('says when a removal finds nothing, and when the order of two extensions isn\'t certain', () => {
    const own = parseSpringXml(
      `<beans ${BEANS}>
	<bean id="converter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="converter"/><property name="remove" ref="d"/></bean>
	<bean parent="modifyPopulatorList"><property name="list" ref="converter"/><property name="add" ref="b"/></bean></beans>`,
      '/o/own-spring.xml',
      'own',
    );
    const other = parseSpringXml(`<beans ${BEANS}><bean parent="modifyPopulatorList"><property name="list" ref="converter"/><property name="add" ref="c"/></bean></beans>`, '/q/other-spring.xml', 'other');
    const platform = oneFile('').spring.files.get('/p/platform-spring.xml')!;
    const files = new Map([platform, own, other].map((f) => [f.file, f]));
    const contexts: SpringContext[] = [{ id: 'core', kind: 'core', label: 'core context', files: [...files.keys()] }];
    // own and other don't require each other; both require the platform.
    const index = new PopulatorIndex(new SpringIndex(contexts, files, (a, b) => b === 'platformservices'), () => undefined);
    const converter = index.forName('core', 'converter')!;
    expect(run(converter)).toEqual(['a', 'b', 'c']);
    expect(converter.missed.map((m) => shown(m.populator))).toEqual(['d']);
    expect(converter.uncertain.map((u) => `${u.first.bean.extension}/${u.second.bean.extension}`)).toEqual(['own/other']);
  });
});

describe('populators on fixtures/shop', () => {
  const project = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
  const spring = buildSpringIndex(project);
  const java = new JavaFiles(project);
  const index = new PopulatorIndex(spring, (name) => {
    const file = java.find(name);
    return file ? parseJavaMembers(readText(file))?.supertypes : undefined;
  });

  it('applies the own extensions\' changes in load order, to the converter and to its child', () => {
    expect(run(index.forName('core', 'productSearchConverter'))).toEqual(['productBasicPopulator', 'extrasWarrantyPopulator', 'productStockPopulator']);
    expect(run(index.forName('core', 'shopProductSearchConverter'))).toEqual([
      'productBasicPopulator',
      'shopWarrantyPopulator',
      'com.example.shop.facades.populators.WarrantyBadgePopulator',
      'extrasWarrantyPopulator',
      'productStockPopulator',
    ]);
    // shopextras and shopfacades don't require each other.
    expect(index.forName('core', 'productSearchConverter')!.uncertain.map((u) => `${u.first.bean.extension}/${u.second.bean.extension}`)).toEqual(['shopextras/shopfacades']);
    expect(run(index.forName('core', 'productConverter'))).toEqual(['shopWarrantyPopulator']);
  });

  it('works out a configurable populator by option: one replaced, one added', () => {
    const options = index.forName('core', 'productConfiguredPopulator')!;
    expect(run(options)).toEqual(['BASIC=productBasicPopulatorList', 'PRICE=shopPricePopulator', 'WARRANTY=shopWarrantyPopulator']);
    expect(options.kind === 'configurable' && options.replaced.map((r) => shown(r.option.populator))).toEqual(['productPricePopulator']);
  });

  it('in a web context: its own converter of the name, and changes its post processors don\'t apply', () => {
    const web = index.of('web:shopocc');
    expect(web.appliesLists).toBe(false);
    expect(run(index.forName('web:shopocc', 'productSearchConverter'))).toEqual(['productBasicPopulator', 'productPricePopulator']);
    expect(web.modifications.map((m) => m.noEffect)).toEqual(['the shopocc web context has no ModifyPopulatorListBeanPostProcessor']);
    // The core's converter, seen from the web context through a name the web doesn't redefine.
    expect(index.forName('web:shopocc', 'defaultProductSearchConverter')?.context).toBe('core');
  });
});

/** The platform's core beans, a converter of the core context, and a web context with these beans. */
function coreAndWeb(webBeans: string): PopulatorIndex {
  const platform = parseSpringXml(
    `<beans ${BEANS}>
	<bean class="de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor"/>
	<bean id="abstractPopulatingConverter" class="de.hybris.platform.converters.impl.AbstractPopulatingConverter" abstract="true"/>
	<bean id="modifyPopulatorList" class="de.hybris.platform.converters.impl.ModifyPopulatorList" abstract="true"/>
	<bean id="abstractConfigurablePopulator" class="de.hybris.platform.converters.impl.DefaultModifableConfigurablePopulator" abstract="true"/>
	<bean id="a" class="x.A"/><bean id="b" class="x.B"/><bean id="c" class="x.C"/>
	<bean id="currencyConverter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
</beans>`,
    '/p/platform-spring.xml',
    'platformservices',
  );
  const web = parseSpringXml(`<beans ${BEANS}>${webBeans}</beans>`, '/w/web/webroot/WEB-INF/web-spring.xml', 'shopstorefront');
  const files = new Map<string, SpringFile>([
    [platform.file, platform],
    [web.file, web],
  ]);
  const contexts: SpringContext[] = [
    { id: 'core', kind: 'core', label: 'core context', files: [platform.file] },
    { id: 'web:shopstorefront', kind: 'web', label: 'shopstorefront web context', extension: 'shopstorefront', parent: 'core', files: [web.file] },
  ];
  return new PopulatorIndex(new SpringIndex(contexts, files, () => true), () => undefined);
}

const PROCESSOR = '<bean class="de.hybris.platform.converters.impl.ModifyPopulatorListBeanPostProcessor"/>';
const OF_CORE = '<bean id="ofCore" parent="modifyPopulatorList"><property name="list" ref="currencyConverter"/><property name="add" ref="b"/></bean>';
const LOCAL = `<bean id="localConverter" class="de.hybris.platform.converters.impl.AbstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean id="ofLocal" parent="modifyPopulatorList"><property name="list" ref="localConverter"/><property name="add" ref="c"/></bean>`;
const PARENTED = `<bean id="parentedConverter" parent="abstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean id="ofParented" parent="modifyPopulatorList"><property name="list" ref="parentedConverter"/><property name="add" ref="c"/></bean>`;
const reasons = (index: PopulatorIndex) => Object.fromEntries(index.of('web:shopstorefront').modifications.map((m) => [m.bean.id, m.noEffect]));

// As three runs on a started 2211 server showed, in a storefront's root web context.
describe('a web context\'s modifications, as a started server applies them', () => {
  const ofCoreReason = 'its list is a bean of the core context, which a web context can\'t change, even with a ModifyPopulatorListBeanPostProcessor of its own';

  it('never changes a converter of the core context, without or with a post processor of its own', () => {
    for (const index of [coreAndWeb(OF_CORE), coreAndWeb(PROCESSOR + OF_CORE)]) {
      expect(reasons(index)).toEqual({ ofCore: ofCoreReason });
      expect(run(index.forName('web:shopstorefront', 'currencyConverter'))).toEqual(['a']);
      expect(index.of('web:shopstorefront').notApplied.get(index.forName('core', 'currencyConverter')!.bean)?.map((m) => m.bean.id)).toEqual(['ofCore']);
    }
  });

  it('changes a converter of its own only with the post processor', () => {
    const without = coreAndWeb(LOCAL);
    expect(reasons(without)).toEqual({ ofLocal: 'the shopstorefront web context has no ModifyPopulatorListBeanPostProcessor' });
    expect(run(without.forName('web:shopstorefront', 'localConverter'))).toEqual(['a']);
    const withIt = coreAndWeb(PROCESSOR + LOCAL + OF_CORE);
    expect(reasons(withIt)).toEqual({ ofLocal: undefined, ofCore: ofCoreReason });
    expect(run(withIt.forName('web:shopstorefront', 'localConverter'))).toEqual(['a', 'c']);
  });

  it('with the post processor, a converter whose parent is a bean of the core context stops the web application', () => {
    const index = coreAndWeb(PROCESSOR + LOCAL + PARENTED + OF_CORE);
    const failed =
      'the web application doesn\'t start: its ModifyPopulatorListBeanPostProcessor looks up the parent of every converter and populator list in the shopstorefront web context only, and `parentedConverter`\'s parent `abstractPopulatingConverter` is a bean of the core context (NoSuchBeanDefinitionException)';
    expect(reasons(index)).toEqual({ ofLocal: failed, ofParented: failed, ofCore: failed });
    expect(run(index.forName('web:shopstorefront', 'localConverter'))).toEqual(['a']);
    expect(run(index.forName('web:shopstorefront', 'parentedConverter'))).toEqual(['a']);
    // Without the post processor nothing looks the parents up: only "no post processor" again.
    expect(reasons(coreAndWeb(PARENTED))).toEqual({ ofParented: 'the shopstorefront web context has no ModifyPopulatorListBeanPostProcessor' });
  });

  it('the configurable post processor by the same rule, read in the class files', () => {
    const index = coreAndWeb(`<bean class="de.hybris.platform.converters.impl.ModifableConfigurablePopulatorPostProcessor"/>
	<bean id="abstractOptions" class="de.hybris.platform.converters.impl.DefaultModifableConfigurablePopulator" abstract="true"/>
	<bean id="options" parent="abstractOptions"><property name="populators"><map><entry key="BASIC" value-ref="a"/></map></property></bean>
	<bean id="coreParented" parent="abstractConfigurablePopulator"><property name="populators"><map><entry key="BASIC" value-ref="a"/></map></property></bean>
	<bean id="optionChange" class="de.hybris.platform.converters.config.ConfigurablePopulatorModification"><property name="target" ref="options"/><property name="key" value="PRICE"/><property name="add" ref="b"/></bean>`);
    expect(reasons(index).optionChange).toBe(
      'the web application doesn\'t start: its ModifableConfigurablePopulatorPostProcessor looks up the parent of every configurable populator in the shopstorefront web context only, and `coreParented`\'s parent `abstractConfigurablePopulator` is a bean of the core context (NoSuchBeanDefinitionException); read in the class files, not tried on a started server',
    );
  });
});

// The "doesn't start" reason only where the server showed it: a web context's parent name that is a bean of the core context.
describe('a chain of parent names the index can\'t follow', () => {
  const converter = (id: string, parent: string) =>
    `<bean id="${id}" parent="${parent}" class="de.hybris.platform.converters.impl.AbstractPopulatingConverter"><property name="populators"><list><ref bean="a"/></list></property></bean>
	<bean id="of${id}" parent="modifyPopulatorList"><property name="list" ref="${id}"/><property name="add" ref="b"/></bean>`;

  it('in the core context, a parent the index doesn\'t know changes nothing: the modification applies', () => {
    const index = oneFile(converter('orphan', 'unknownParent'));
    expect(index.of('core').brokenChains.map((b) => `${b.bean.id} → ${b.name}: ${b.kind}`)).toEqual(['orphan → unknownParent: unknown']);
    expect(index.of('core').modifications.map((m) => m.noEffect)).toEqual([undefined]);
    expect(run(index.forName('core', 'orphan'))).toEqual(['a', 'b']);
  });

  it('in a web context with the post processor, a parent unknown everywhere or an alias gives no "doesn\'t start" reason', () => {
    const index = coreAndWeb(`${PROCESSOR}${LOCAL}${converter('orphan', 'unknownParent')}
	<alias name="localConverter" alias="localAlias"/>
	${converter('aliased', 'localAlias')}`);
    expect(index.of('web:shopstorefront').brokenChains.map((b) => `${b.bean.id} → ${b.name}: ${b.kind}`)).toEqual(['orphan → unknownParent: unknown', 'aliased → localAlias: alias']);
    expect(reasons(index)).toEqual({ ofLocal: undefined, oforphan: undefined, ofaliased: undefined });
    expect(run(index.forName('web:shopstorefront', 'orphan'))).toEqual(['a', 'b']);
  });

  it('a parent that is a bean of the core context still gives it', () => {
    const index = coreAndWeb(PROCESSOR + converter('parented', 'abstractPopulatingConverter'));
    expect(index.of('web:shopstorefront').brokenChains.map((b) => b.kind)).toEqual(['parentContext']);
    expect(reasons(index).ofparented).toMatch(/^the web application doesn't start: .* `parented`'s parent `abstractPopulatingConverter` is a bean of the core context \(NoSuchBeanDefinitionException\)$/);
  });
});
