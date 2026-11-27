import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { JavaFiles } from '../java/javaFiles';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { readText } from '../readText';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { DEFAULT_INTERCEPTOR_ORDER, InterceptorIndex, interceptorKinds, interceptorTypeCode, type TypeInterceptors } from './interceptors';
import { parseJavaMembers } from './javaSpring';
import { buildSpringIndex } from './springIndex';
import { parseSpringXml } from './springXml';

describe('the values of the properties an interceptor mapping sets', () => {
  const text = `<beans xmlns="http://www.springframework.org/schema/beans" xmlns:p="http://www.springframework.org/schema/p">
	<bean id="m" class="a.Mapping" p:typeCode="Product" p:interceptor-ref="one">
		<property name="order" value="5"/>
		<property name="replacedInterceptors">
			<list merge="true"><ref bean="two"/><bean class="a.Inner"/><value> three </value></list>
		</property>
		<property name="other" value="not kept"/>
	</bean>
	<bean id="n" class="a.Mapping">
		<property name="interceptor"><bean class="a.Other"/></property>
		<property name="typeCode"><value>Media</value></property>
	</bean>
</beans>`;
  const parsed = parseSpringXml(text, '/x/spring.xml', 'shopcore');
  const values = (bean: number, name: string) => parsed.beans[bean]!.properties?.find((p) => p.name === name);

  it('keeps refs, values and inner beans in order, and names only for the rest', () => {
    expect(values(0, 'typeCode')?.values?.map((v) => (v.kind === 'value' ? v.value : v.kind))).toEqual(['Product']);
    expect(values(0, 'interceptor')?.values?.map((v) => (v.kind === 'ref' ? v.name : v.kind))).toEqual(['one']);
    expect(values(0, 'order')?.values?.[0]).toMatchObject({ kind: 'value', value: '5' });
    const replaced = values(0, 'replacedInterceptors')!;
    expect(replaced.merge).toBe(true);
    expect(replaced.values?.map((v) => (v.kind === 'ref' ? v.name : v.kind === 'bean' ? parsed.beans[v.bean]!.className : v.kind === 'value' ? v.value : v.kind))).toEqual(['two', 'a.Inner', 'three']);
    expect(values(0, 'other')?.values).toBeUndefined();
    // An inner bean in the property itself; a <value> element.
    const inner = values(2, 'interceptor')?.values?.[0];
    expect(inner?.kind === 'bean' && parsed.beans[inner.bean]!.className).toBe('a.Other');
    const media = values(2, 'typeCode')?.values?.[0];
    expect(media?.kind === 'value' && media.value).toBe('Media');
    expect(media?.kind === 'value' && media.location.range.start.line).toBe(10);
  });

  it('reads the type of a Model constant, and nothing else of an expression', () => {
    expect(interceptorTypeCode(' Product ')).toBe('Product');
    expect(interceptorTypeCode('#{T(de.hybris.platform.core.model.user.EmployeeModel)._TYPECODE}')).toBe('Employee');
    expect(interceptorTypeCode('#{someBean.code}')).toBeUndefined();
    expect(interceptorTypeCode('${shop.type}')).toBeUndefined();
  });
});

describe('the kinds of an interceptor class', () => {
  const classes: Record<string, string[]> = {
    'a.Both': ['a.Base', 'de.hybris.platform.servicelayer.interceptor.ValidateInterceptor'],
    'a.Base': ['java.lang.Object', 'de.hybris.platform.servicelayer.interceptor.PrepareInterceptor'],
    'a.Jdk': ['java.util.Observable'],
  };
  const supertypes = (name: string) => classes[name];

  it('come from the interfaces of the class and of its superclasses', () => {
    expect(interceptorKinds('a.Both', supertypes)).toEqual({ kinds: ['prepare', 'validate'], complete: true });
  });

  it('are incomplete when a class on the way up can\'t be read', () => {
    expect(interceptorKinds('a.Jdk', supertypes)).toEqual({ kinds: [], complete: false });
    expect(interceptorKinds('a.Nowhere', supertypes)).toEqual({ kinds: [], complete: false });
  });
});

describe('interceptors on fixtures/shop', () => {
  const project = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
  const spring = buildSpringIndex(project);
  const types = buildTypeIndex(project);
  const java = new JavaFiles(project);
  const index = new InterceptorIndex(spring);
  const kindsOf = (className: string) =>
    interceptorKinds(className, (name) => {
      const file = java.find(name);
      return file ? parseJavaMembers(readText(file))?.supertypes : undefined;
    });
  const summary = (found: TypeInterceptors) =>
    Object.fromEntries([...found.byKind].map(([kind, list]) => [kind, list.map((i) => `${i.mapping.interceptor?.name ?? i.mapping.interceptor?.className}@${i.declaredOn}`)]));

  it('takes the winning InterceptorMapping beans of the core context, named or not', () => {
    expect(index.mappings.map((m) => `${m.bean.id ?? '-'}:${m.typeCode}:${m.bean.extension}`)).toEqual([
      'mandatoryAttributesValidatorMapping:Item:core',
      // shopcore's bean of this name takes the core's place.
      'productDefaultsMapping:Product:shopcore',
      'warrantyInterceptorMapping:Warranty:shopcore',
      'productCodePrepareMapping:Product:shopcore',
      'shopProductPrepareMapping:ShopProduct:shopcore',
      'shopProductValidatorMapping:ShopProduct:shopcore',
      '-:Product:shopcore',
    ]);
    const anonymous = index.mappings.at(-1)!;
    expect(anonymous.typeCodeExpression).toBe('#{T(de.hybris.platform.core.model.product.ProductModel)._TYPECODE}');
    expect(anonymous.interceptor).toMatchObject({ className: 'com.example.shop.core.interceptors.ProductRemoveInterceptor' });
    expect(index.mappingsOf('product').map((m) => m.bean.id ?? '-')).toEqual(['productDefaultsMapping', 'productCodePrepareMapping', '-']);
    expect(index.mappingOf(index.mappings[2]!.bean)?.order).toBe(10);
    expect(index.mappings[0]!.order).toBe(DEFAULT_INTERCEPTOR_ORDER);
    expect(index.mappings[4]!.order).toBe(-2147483648);
  });

  it('works out what runs for a type: its supertypes\' too, by kind and order', () => {
    expect(summary(index.interceptorsOf(types, 'Product', kindsOf))).toEqual({
      initDefaults: ['shopProductDefaultsInterceptor@Product'],
      prepare: ['productCodePrepareInterceptor@Product'],
      validate: ['mandatoryAttributesValidator@Item'],
      remove: ['com.example.shop.core.interceptors.ProductRemoveInterceptor@Product'],
    });
    // One class of two kinds, with an order before the default of the platform's validator.
    expect(summary(index.interceptorsOf(types, 'Warranty', kindsOf))).toEqual({
      prepare: ['warrantyInterceptor@Warranty'],
      validate: ['warrantyInterceptor@Warranty', 'mandatoryAttributesValidator@Item'],
    });
  });

  it('puts a lower order first across the hierarchy, and leaves out what a mapping replaces', () => {
    const found = index.interceptorsOf(types, 'shopproduct', kindsOf);
    expect(summary(found)).toEqual({
      initDefaults: ['shopProductDefaultsInterceptor@Product'],
      prepare: ['shopProductPrepareInterceptor@ShopProduct', 'productCodePrepareInterceptor@Product'],
      validate: ['shopProductValidator@ShopProduct'],
      remove: ['com.example.shop.core.interceptors.ProductRemoveInterceptor@Product'],
    });
    expect(found.replaced.map((r) => `${r.removed.mapping.interceptor?.name} by ${r.by.mapping.bean.id} (${r.kind})`)).toEqual([
      'mandatoryAttributesValidator by shopProductValidatorMapping (validate)',
    ]);
    expect(found.unknownKind).toEqual([]);
  });

  it('lists a mapping whose interceptor class can\'t be read apart', () => {
    const found = index.interceptorsOf(types, 'Warranty', () => ({ kinds: [], complete: false }));
    expect(found.byKind.size).toBe(0);
    expect(found.unknownKind.map((i) => i.mapping.bean.id)).toEqual(['mandatoryAttributesValidatorMapping', 'warrantyInterceptorMapping']);
  });
});
