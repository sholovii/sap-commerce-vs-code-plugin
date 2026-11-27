import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { mergeIntoList, MergeDirectiveIndex, type MergedCollection, type MergeValue } from './mergeDirectives';
import { PopulatorIndex } from './populators';
import { buildSpringIndex, SpringIndex, type SpringContext } from './springIndex';
import { parseSpringXml, type SpringFile } from './springXml';

const BEANS = 'xmlns="http://www.springframework.org/schema/beans" xmlns:util="http://www.springframework.org/schema/util" xmlns:p="http://www.springframework.org/schema/p"';

describe('what the parse keeps of merge directives and their targets', () => {
  const parsed = parseSpringXml(
    `<beans ${BEANS}>
	<bean id="d" parent="mapMergeDirective" depends-on="first, second">
		<property name="key"><util:constant static-field="a.Channel.DEFAULT"/></property>
		<property name="value"><list><ref bean="x"/></list></property>
	</bean>
	<util:map id="m" map-class="java.util.HashMap">
		<entry key="A"><list><value>one</value><bean class="a.Inner"/></list></entry>
	</util:map>
	<bean id="t" class="a.T"><property name="items"><list><value>one</value></list></property><property name="other" value="no"/></bean>
</beans>`,
    '/x/spring.xml',
    'shop',
  );
  const bean = (id: string) => parsed.beans.find((b) => b.id === id)!;

  it('keeps depends-on, a constant, a list as one value, a util:map with its class', () => {
    expect(bean('d').dependsOn).toEqual(['first', 'second']);
    expect(bean('d').properties![0]!.values).toMatchObject([{ kind: 'constant', field: 'a.Channel.DEFAULT' }]);
    expect(bean('d').properties![1]).toMatchObject({ collection: true, values: [{ kind: 'ref', name: 'x' }] });
    expect(bean('m').collectionClass).toBe('java.util.HashMap');
    const value = bean('m').entries![0]!.value;
    expect(value.kind === 'list' && value.items.map((v) => v.kind)).toEqual(['value', 'bean']);
  });

  it('keeps the values of any property set to a collection, and not of the others', () => {
    expect(bean('t').properties![0]!.values).toMatchObject([{ kind: 'value', value: 'one' }]);
    expect(bean('t').properties![1]!.values).toBeUndefined();
  });
});

describe('a list directive\'s add, placed as SortListProcessor places it', () => {
  const probes = { key: (s: string) => s, bean: (name: string) => (name === 'missing' ? undefined : name), value: (text: string) => text, isA: (s: string, c: string) => s.startsWith(c) };
  const merge = (list: string[], add: string, after?: string[], before?: string[]) => {
    const result = mergeIntoList(list, add, after && { beanNames: after }, before && { beanNames: before }, probes);
    return { list, ...result };
  };

  it('appends, and moves behind the last of the after names and in front of the first of the before names', () => {
    expect(merge(['a', 'b', 'c'], 'x')).toEqual({ list: ['a', 'b', 'c', 'x'] });
    expect(merge(['a', 'b', 'c'], 'x', ['a', 'missing'])).toEqual({ list: ['a', 'b', 'c', 'x'] });
    expect(merge(['a', 'b', 'c'], 'x', undefined, ['c', 'b'])).toEqual({ list: ['a', 'x', 'b', 'c'], moved: 'before' });
  });

  it('puts it first when none of the before names is in the list', () => {
    expect(merge(['a', 'b'], 'x', undefined, ['missing'])).toEqual({ list: ['x', 'a', 'b'], moved: 'first' });
  });

  it('moves the first copy when the list has it already, keeping the one appended', () => {
    // indexOf finds the earlier one; the after name is behind it, so that one moves there.
    expect(merge(['x', 'a', 'b'], 'x', ['a'])).toEqual({ list: ['a', 'x', 'b', 'x'], moved: 'after' });
  });

  it('takes the instances of a class from the end, over the names', () => {
    const result = mergeIntoList(['a1', 'b', 'a2', 'c'], 'x', { beanNames: ['c'], classes: ['a'] }, undefined, probes);
    expect(result).toEqual({});
    expect(mergeIntoList(['a1', 'b', 'c'], 'x', { classes: ['b'] }, undefined, probes)).toEqual({});
    const moved = ['a1', 'b', 'c', 'd'];
    expect(mergeIntoList(moved, 'x', undefined, { classes: ['c'] }, probes)).toEqual({ moved: 'before' });
    expect(moved).toEqual(['a1', 'b', 'x', 'c', 'd']);
  });

  it('goes between an instance of one class and one of another', () => {
    // An `add` appended at the end: the after class is found further up, the before class in front of it.
    const list = ['first', 'afterOne', 'beforeOne', 'last'];
    expect(mergeIntoList(list, 'x', { classes: ['after'] }, { classes: ['before'] }, probes)).toEqual({ moved: 'before' });
    expect(list).toEqual(['first', 'afterOne', 'x', 'beforeOne', 'last']);
  });

  it('says the platform fails when the after part moved it and the before part would too', () => {
    // After moves the first x behind c; before (none of its names there) then takes out the old place, which is a now.
    expect(merge(['x', 'a', 'c'], 'x', ['c'], ['missing'])).toMatchObject({ fails: expect.stringContaining('fails') });
    // When before finds its name in front of the old place only, nothing more happens.
    expect(merge(['x', 'a', 'c'], 'x', ['c'], ['a'])).toEqual({ list: ['a', 'c', 'x', 'x'], moved: 'after' });
  });
});

/** A core context of one file, with the platform's beans first, and a web context of another. */
function contexts(own: string, web = '', dependsOn: (a: string, b: string) => boolean = () => true): MergeDirectiveIndex {
  const platform = parseSpringXml(
    `<beans ${BEANS}>
	<bean id="listMergeBeanPostProcessor" class="de.hybris.platform.spring.config.ListMergeDirectiveBeanPostProcessor"/>
	<bean id="listMergeDirective" class="de.hybris.platform.spring.config.ListMergeDirective" abstract="true"/>
	<bean id="mapMergeDirective" class="de.hybris.platform.commerceservices.spring.config.MapMergeDirective" abstract="true"/>
	<bean id="a" class="x.A"/><bean id="b" class="x.B"/><bean id="c" class="x.C"/>
</beans>`,
    '/p/platform-spring.xml',
    'core',
  );
  const files = new Map<string, SpringFile>([[platform.file, platform]]);
  const ownFile = parseSpringXml(`<beans ${BEANS}>${own}</beans>`, '/o/own-spring.xml', 'own');
  const webFile = parseSpringXml(`<beans ${BEANS}>${web}</beans>`, '/w/web-spring.xml', 'web');
  files.set(ownFile.file, ownFile);
  files.set(webFile.file, webFile);
  const all: SpringContext[] = [
    { id: 'core', kind: 'core', label: 'core context', files: [platform.file, ownFile.file] },
    { id: 'web:w', kind: 'web', label: 'w web context', parent: 'core', extension: 'web', files: [webFile.file] },
  ];
  return new MergeDirectiveIndex(new SpringIndex(all, files, dependsOn), () => undefined);
}

const shown = (v: MergeValue): string => (v.items ? `[${v.items.map(shown).join(',')}]` : (v.text ?? v.constant ?? v.name ?? v.className ?? '?'));
const items = (m: MergedCollection | undefined) => m?.items.map((i) => shown(i.value));
const entries = (m: MergedCollection | undefined) => m?.entries.map((e) => `${e.key}=${e.value.items ? `[${[...e.value.items, ...e.appended.map((x) => x.value)].map(shown).join(',')}]` : shown(e.value)}`);
const collection = (index: MergeDirectiveIndex, context: string, name: string, property?: string) =>
  index.of(context).collections.find((m) => m.target.names[0] === name && m.property === property);

describe('what merge directives add', () => {
  it('applies those that name the bean by its own name when it is made, then those by an alias, each in the order of the beans', () => {
    const index = contexts(`
	<alias name="realList" alias="theList"/>
	<util:list id="realList"><ref bean="a"/></util:list>
	<bean id="byAlias" depends-on="theList" parent="listMergeDirective"><property name="add" ref="b"/></bean>
	<bean id="byName" depends-on="realList" parent="listMergeDirective"><property name="add" ref="c"/></bean>
	<bean id="aText" depends-on="realList" parent="listMergeDirective"><property name="add" value="text"/></bean>`);
    const list = collection(index, 'core', 'realList');
    expect(items(list)).toEqual(['a', 'c', 'text', 'b']);
    expect(list?.applied.map((a) => `${a.directive.bean.id}:${a.when}`)).toEqual(['byName:target', 'aText:target', 'byAlias:directive']);
    // The two by name are from one extension: their order is certain.
    expect(list?.uncertain).toEqual([]);
  });

  it('reads a property\'s list through the parents, and a property set to a list bean as that bean', () => {
    const index = contexts(`
	<util:list id="shared"><ref bean="a"/></util:list>
	<bean id="parentBean" class="x.T" abstract="true"><property name="items"><list><ref bean="a"/></list></property></bean>
	<bean id="child" parent="parentBean"><property name="items"><list merge="true"><ref bean="b"/></list></property></bean>
	<bean id="sharing" class="x.T"><property name="populators" ref="shared"/><property name="items" ref="shared"/></bean>
	<bean id="unset" class="x.T"/>
	<bean depends-on="child" parent="listMergeDirective" p:listPropertyDescriptor="items" p:add-ref="c"/>
	<bean depends-on="sharing" parent="listMergeDirective"><property name="fieldName" value="populators"/><property name="add" ref="c"/></bean>
	<bean depends-on="sharing" parent="listMergeDirective"><property name="fieldName" value="items"/><property name="add" ref="c"/></bean>
	<bean depends-on="unset" parent="listMergeDirective"><property name="listPropertyDescriptor" value="items"/><property name="add" ref="c"/></bean>`);
    expect(items(collection(index, 'core', 'child', 'items'))).toEqual(['a', 'b', 'c']);
    // A ref is kept for the properties the index reads (populators and the like), not for every property.
    const sharing = collection(index, 'core', 'sharing', 'populators')!;
    expect(items(sharing)).toEqual(['a', 'c']);
    expect(sharing.sharedWith?.id).toBe('shared');
    expect(collection(index, 'core', 'sharing', 'items')?.startUnknown).toContain("isn't read");
    expect(collection(index, 'core', 'unset', 'items')?.startUnknown).toContain("doesn't set `items`");
  });

  it('puts into a map, adds to a value that is a collection, and puts a sourceMap', () => {
    const index = contexts(`
	<util:map id="m"><entry key="A" value-ref="a"/><entry key="L"><list><ref bean="a"/></list></entry></util:map>
	<util:map id="hashed" map-class="java.util.HashMap"/>
	<bean depends-on="m" parent="mapMergeDirective"><property name="key" value="A"/><property name="value" ref="b"/></bean>
	<bean depends-on="m" parent="mapMergeDirective"><property name="key" value="L"/><property name="value"><list><ref bean="b"/><ref bean="c"/></list></property></bean>
	<bean depends-on="m" parent="mapMergeDirective"><property name="sourceMap"><map><entry key="N" value-ref="c"/><entry key="A" value-ref="c"/></map></property></bean>
	<bean depends-on="hashed" parent="mapMergeDirective"><property name="key"><util:constant static-field="x.Channel.DEFAULT"/></property><property name="value" ref="a"/></bean>`);
    const m = collection(index, 'core', 'm');
    expect(entries(m)).toEqual(['A=c', 'L=[a,b,c]', 'N=c']);
    expect(m?.entries[0]!.replaced.map((r) => shown(r.value))).toEqual(['a', 'b']);
    const hashed = collection(index, 'core', 'hashed');
    expect(entries(hashed)).toEqual(['DEFAULT=a']);
    expect(hashed?.unordered).toBe('java.util.HashMap');
  });

  it('says why a directive changes nothing', () => {
    const index = contexts(
      `<util:list id="l"/>
	<alias name="l" alias="lAlias"/>
	<bean depends-on="nothing" parent="listMergeDirective" p:add-ref="a"/>
	<bean depends-on="lAlias" parent="listMergeDirective" abstract="true" p:add-ref="a"/>
	<bean id="noTarget" parent="listMergeDirective" p:add-ref="a"/>`,
      `<bean depends-on="l" parent="mapMergeDirective"><property name="key" value="k"/><property name="value" ref="a"/></bean>`,
    );
    const why = index.of('core').directives.flatMap((d) => d.applications.map((a) => a.noEffect));
    expect(why).toEqual(["there's no bean `nothing`", expect.stringContaining("an abstract bean isn't")]);
    expect(index.of('core').directives.find((d) => d.bean.id === 'noTarget')?.applications).toEqual([]);
    expect(index.of('web:w').directives[0]!.applications[0]!.noEffect).toBe('the w web context has no MapMergeDirectiveBeanPostProcessor');
  });

  it('applies a web context\'s directives to a core bean when that context has the post processor, after the core\'s', () => {
    const index = contexts(
      `<util:list id="l"><ref bean="a"/></util:list><bean depends-on="l" parent="listMergeDirective" p:add-ref="b"/>`,
      `<bean id="listMergeBeanPostProcessor" class="de.hybris.platform.spring.config.ListMergeDirectiveBeanPostProcessor"/>
	<bean depends-on="l" parent="listMergeDirective" p:add-ref="c"/>`,
    );
    const web = collection(index, 'web:w', 'l')!;
    expect(web.fromChildContext).toBe(true);
    expect(items(web)).toEqual(['a', 'b', 'c']);
    expect(items(collection(index, 'core', 'l'))).toEqual(['a', 'b']);
    expect(index.forBean(web.target).map((m) => m.context)).toEqual(['core', 'web:w']);
  });

  it('marks the order of two extensions that don\'t require each other', () => {
    const index = contexts(`<util:list id="l"/><bean depends-on="l" parent="listMergeDirective" p:add-ref="a"/>`, '', () => false);
    const second = parseSpringXml(`<beans ${BEANS}><bean depends-on="l" parent="listMergeDirective" p:add-ref="b"/></beans>`, '/s/second-spring.xml', 'second');
    const spring = index.spring;
    const files = new Map(spring.files);
    files.set(second.file, second);
    const all = spring.contexts.map((c) => (c.id === 'core' ? { ...c, files: [...c.files, second.file] } : c));
    const both = new MergeDirectiveIndex(new SpringIndex(all, files, () => false), () => undefined);
    expect(collection(both, 'core', 'l')?.uncertain.map((u) => `${u.first.directive.bean.extension}/${u.second.directive.bean.extension}`)).toEqual(['own/second']);
  });
});

describe('merge directives on the shop fixture', () => {
  const root = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
  const project = discoverProject(findLayoutsInFolder(root)[0]!);
  const spring = buildSpringIndex(project);
  const index = new MergeDirectiveIndex(spring, () => undefined);

  it('merges into a list by its name and by its alias, into a map and into a property, and in the web context', () => {
    expect(items(collection(index, 'core', 'defaultWarrantyChecks'))).toEqual(['warrantyInterceptor', 'shopProductPrepareInterceptor', 'productCodePrepareInterceptor', 'extrasWarrantyPopulator', 'shopWarrantyPopulator']);
    expect(collection(index, 'core', 'defaultWarrantyChecks')?.uncertain).toHaveLength(1);
    expect(entries(collection(index, 'core', 'warrantyChannels'))).toEqual(['EMAIL=warrantyReminderSettings', 'LETTER=[warrantyInterceptor,shopProductValidator]']);
    expect(items(collection(index, 'core', 'warrantyNotifier', 'channels'))).toEqual(['email', 'sms']);
    expect(items(collection(index, 'web:shopocc', 'defaultWarrantyChecks'))?.at(-1)).toBe('warrantyController');
    expect(index.of('web:shopocc').processors).toEqual({ list: 1, map: 0 });
    expect(index.notApplied(spring.resolve('core', 'warrantyChannels')!.bean!).map((a) => a.directive.bean.id)).toEqual(['occWarrantyChannelsDirective']);
  });

  it('adds to a converter\'s populators when the converter is made, before the modifyPopulatorList beans', () => {
    const populators = new PopulatorIndex(spring, () => undefined, index);
    const converter = populators.forName('core', 'productConverter');
    expect(converter?.kind === 'list' && converter.populators.map((e) => `${e.populator.name}${e.addedBy ? `:${e.addedBy.kind}` : ''}`)).toEqual(['productStockPopulator:merge', 'shopWarrantyPopulator:list']);
  });
});
