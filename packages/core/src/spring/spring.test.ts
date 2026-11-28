import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildSpringIndex, SpringIndex, springResources, type SpringContext } from './springIndex';
import { parseSpringXml } from './springXml';

describe('parseSpringXml', () => {
  const text = `<beans xmlns="http://www.springframework.org/schema/beans" xmlns:p="x" xmlns:util="y">
	<import resource="classpath:/other-spring.xml"/>
	<alias name="defaultThing" alias="thing"/>
	<bean id="defaultThing" name="thingA, thingB" class="a.Thing" parent="abstractThing" depends-on="one, two" p:service-ref="service">
		<property name="helper" ref="helper"/>
		<property name="inner"><bean class="a.Inner"><property name="x"><ref bean="deep"/></property></bean></property>
		<property name="map"><map><entry key-ref="k" value-ref="v"/></map></property>
	</bean>
	<util:list id="things"><ref bean="thing"/></util:list>
	<bean parent="modifyPopulatorList"><property name="list" ref="productConverter"/></bean>
	<beans profile="dev"><bean id="devOnly" class="a.Dev"/></beans>
</beans>`;
  const parsed = parseSpringXml(text, '/x/spring.xml', 'shopcore');

  it('reads top-level and inner beans', () => {
    expect(parsed.beans.map((b) => `${b.id ?? '-'}:${b.className ?? b.element}:${b.topLevel}`)).toEqual([
      'defaultThing:a.Thing:true',
      '-:a.Inner:false',
      'things:util:list:true',
      '-:bean:true',
      'devOnly:a.Dev:true',
    ]);
    expect(parsed.beans[0]!.names).toEqual(['defaultThing', 'thingA', 'thingB']);
    expect(parsed.beans[0]!.parent).toBe('abstractThing');
  });

  it('reads aliases and imports', () => {
    expect(parsed.aliases.map((a) => `${a.alias}->${a.name}`)).toEqual(['thing->defaultThing']);
    expect(parsed.imports.map((i) => i.resource)).toEqual(['classpath:/other-spring.xml']);
  });

  it('collects every reference to a bean name', () => {
    expect(parsed.references.map((r) => `${r.role}:${r.name}`)).toEqual([
      'alias:defaultThing',
      'parent:abstractThing',
      'depends-on:one',
      'depends-on:two',
      'ref:service',
      'ref:helper',
      'ref:deep',
      'ref:k',
      'ref:v',
      'ref:thing',
      'parent:modifyPopulatorList',
      'ref:productConverter',
    ]);
  });
});

describe('Spring Security tags', () => {
  it('register an authentication manager under its alias, and read references to it', () => {
    const parsed = parseSpringXml(
      `<beans:beans xmlns="http://www.springframework.org/schema/security" xmlns:beans="http://www.springframework.org/schema/beans">
	<http authentication-manager-ref="clientAuthenticationManager"/>
	<authentication-manager alias="authenticationManager"><authentication-provider ref="customerAuthenticationProvider"/></authentication-manager>
	<authentication-manager id="clientAuthenticationManager"/>
</beans:beans>`,
      '/x/security-spring.xml',
      'shopocc',
    );
    // Spring Security's <http> makes the filter chain, under a name it doesn't spell out.
    expect(parsed.beans.map((b) => `${b.names.join(',')}:${b.className}`)).toEqual([
      'springSecurityFilterChain:org.springframework.security.web.FilterChainProxy',
      'authenticationManager:org.springframework.security.authentication.ProviderManager',
      'clientAuthenticationManager:org.springframework.security.authentication.ProviderManager',
    ]);
    expect(parsed.references.map((r) => r.name)).toEqual(['clientAuthenticationManager', 'customerAuthenticationProvider']);
    expect(parsed.beans[0]!.implicit).toBe(true);
    // Beans' elements with a prefix, where Spring Security's namespace is the default.
    const prefixed = parseSpringXml(
      '<beans:beans xmlns:beans="http://www.springframework.org/schema/beans" xmlns="http://www.springframework.org/schema/security"><beans:import resource="classpath:a/commons-security-spring.xml"/><beans:alias name="x" alias="y"/><beans:bean id="z" class="Z"><beans:property name="p"><beans:ref bean="handler"/></beans:property></beans:bean></beans:beans>',
      '/x/security-spring.xml',
      'shopocc',
    );
    expect(prefixed.imports.map((i) => i.resource)).toEqual(['classpath:a/commons-security-spring.xml']);
    expect(prefixed.aliases.map((a) => `${a.alias}→${a.name}`)).toEqual(['y→x']);
    expect(prefixed.references.map((r) => `${r.role} ${r.name}`)).toEqual(['alias x', 'ref handler']);
    // The namespace declared on the element itself.
    expect(parseSpringXml('<beans xmlns="http://www.springframework.org/schema/beans"><beans><http xmlns="http://www.springframework.org/schema/security" pattern="/**"/></beans></beans>', '/x/a.xml', 'a').beans.map((b) => b.names[0])).toEqual(['springSecurityFilterChain']);
    // Not without Spring Security's namespace.
    expect(parseSpringXml('<beans xmlns="http://www.springframework.org/schema/beans"><http id="x"/></beans>', '/x/a.xml', 'a').beans.map((b) => b.names[0])).toEqual(['x']);
  });
});

describe('Spring contexts on fixtures/shop', () => {
  const project = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
  const index = buildSpringIndex(project);
  const names = (id: string) => index.context(id)?.files.map((f) => path.basename(f));

  it('assembles the core and web contexts in load order', () => {
    expect(names('global')).toEqual([]);
    expect(names('core')).toEqual([
      'core-spring.xml',
      'catalog-spring.xml',
      'commerceservices-spring.xml',
      'commercefacades-spring.xml',
      'shopcore-spring.xml',
      'shopextras-spring.xml',
      'shopfacades-spring.xml',
      'shopocc-spring.xml',
    ]);
    // shopextras' file comes from a classpath*: import with a pattern; the servlet XML from the
    // @ImportResource of the configuration class web.xml names.
    expect(names('web:shopocc')).toEqual(['dto-level-mappings-v2-spring.xml', 'shopextras-web-spring.xml', 'shopocc-web-app-config.xml', 'shopocc-v2-servlet.xml']);
    expect(index.resolve('web:shopocc', 'warrantyCodeValidator')?.bean?.extension).toBe('shopextras');
  });

  it('follows an alias overridden by a later extension', () => {
    const resolution = index.resolve('core', 'commercePriceService')!;
    expect(resolution.steps.map((s) => `${s.kind}@${s.extension}`)).toEqual(['alias@shopcore', 'bean@shopcore']);
    expect(resolution.bean?.id).toBe('shopCommercePriceService');
    expect(resolution.replaced.map((r) => r.extension)).toEqual(['commerceservices']);
    expect(resolution.uncertain).toEqual([]);
  });

  it('lets a web context override a bean only for the web', () => {
    expect(index.resolve('core', 'warrantyFacade')?.bean?.id).toBe('defaultWarrantyFacade');
    expect(index.resolve('web:shopocc', 'warrantyFacade')?.bean?.id).toBe('shopoccWarrantyFacade');
    expect(index.resolve('web:shopocc', 'modelService')?.bean?.id).toBe('defaultModelService');
  });

  it('finds beans by class and references by name', () => {
    expect(index.beansWithClass('com.example.shop.core.price.impl.ShopCommercePriceService').map((b) => b.id)).toEqual([
      'shopCommercePriceService',
    ]);
    expect(index.referencesTo('warrantyService').map((r) => path.basename(r.location.file))).toEqual([
      'shopcore-spring.xml',
      'shopfacades-spring.xml',
      'shopfacades-spring.xml',
    ]);
  });

  it('picks the web context for files of a web module', () => {
    const webConfig = index.context('web:shopocc')!.files[0]!;
    expect(index.contextFor(webConfig)).toBe('web:shopocc');
    expect(index.contextFor(index.context('core')!.files[0]!)).toBe('core');
    expect(index.contextFor('/elsewhere.java', 'shopocc')).toBe('web:shopocc');
  });
});

describe('SpringIndex uncertainty', () => {
  it('flags a winner from an extension that does not depend on the one it replaces', () => {
    const a = parseSpringXml('<beans><alias name="aImpl" alias="service"/><bean id="aImpl" class="A"/></beans>', '/a.xml', 'a');
    const b = parseSpringXml('<beans><alias name="bImpl" alias="service"/><bean id="bImpl" class="B"/></beans>', '/b.xml', 'b');
    const contexts: SpringContext[] = [{ id: 'core', kind: 'core', label: 'core', files: ['/a.xml', '/b.xml'] }];
    const files = new Map([
      ['/a.xml', a],
      ['/b.xml', b],
    ]);
    const unrelated = new SpringIndex(contexts, files, () => false).resolve('core', 'service')!;
    expect(unrelated.bean?.id).toBe('bImpl');
    expect(unrelated.uncertain.map((r) => r.extension)).toEqual(['a']);
    const related = new SpringIndex(contexts, files, (x, y) => x === 'b' && y === 'a').resolve('core', 'service')!;
    expect(related.uncertain).toEqual([]);
  });
});

describe('Spring XML inside jars', () => {
  const project = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
  const jar = path.join(project.layout.hybrisDir, 'bin/modules/commerce-services/commercefacades/bin/commercefacadesserver.jar');
  const files: [string, string][] = [
    ['META-INF/commercefacades-jar-spring.xml', jar],
    ['META-INF/commercefacades-jar-more-spring.xml', jar],
    ['META-INF/other/cockpit-spring.xml', '/lib/cockpit.jar'],
  ];
  const jars = { xmlIn: (resource: string) => files.find(([entry]) => entry === resource.replace(/^\/+/, ''))?.[1], xmlFiles: () => files };
  const resources = springResources(project, () => [], jars);

  it('are found after the resources folders, for classpath locations', () => {
    expect(resources.resolveAll('classpath:/META-INF/commercefacades-jar-spring.xml', undefined)).toEqual([{ file: `${jar}!/META-INF/commercefacades-jar-spring.xml`, extension: 'commercefacades' }]);
    // A resources folder wins.
    expect(resources.resolveAll('classpath:shopcore-spring.xml', undefined)[0]!.file).not.toContain('!/');
    // Patterns match the jars' files too.
    expect(resources.resolveAll('classpath*:/META-INF/*-jar-*spring.xml', undefined).map((r) => r.file.split('!/')[1])).toEqual(['META-INF/commercefacades-jar-spring.xml', 'META-INF/commercefacades-jar-more-spring.xml']);
    expect(resources.resolveAll('classpath:/META-INF/missing-spring.xml', undefined)).toEqual([]);
  });

  it('import other files of their jar by a relative path', () => {
    const inJar = `${jar}!/META-INF/commercefacades-jar-spring.xml`;
    expect(resources.resolveImport('commercefacades-jar-more-spring.xml', inJar, 'commercefacades')).toEqual([{ file: `${jar}!/META-INF/commercefacades-jar-more-spring.xml`, extension: 'commercefacades' }]);
    expect(resources.resolveImport('other/cockpit-spring.xml', inJar, 'commercefacades')).toEqual([]);
  });
});
