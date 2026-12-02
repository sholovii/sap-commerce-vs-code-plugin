import { describe, expect, it } from 'vitest';
import type { JavaInjection } from '../java/javaInjections';
import { buildBeanTypeIndex, buildBeanTypeIndexNow, chooseByType, hasPrimaryConflict, noTypeLookup, type BeanCandidate } from './beanTypes';
import { parseJavaClass } from './javaSpring';
import { SpringIndex, type SpringContext } from './springIndex';
import { parseSpringXml, type SpringFile } from './springXml';

const BEANS = 'xmlns="http://www.springframework.org/schema/beans" xmlns:util="http://www.springframework.org/schema/util"';

/** x.Service is an interface; x.A and x.B implement it, x.Sub extends x.A; x.Factory is a FactoryBean. */
const SUPERTYPES: Record<string, string[]> = {
  'x.A': ['java.lang.Object', 'x.Service'],
  'x.B': ['java.lang.Object', 'x.Service', 'java.io.Serializable'],
  'x.Sub': ['x.A'],
  'x.Service': [],
  'x.Other': ['java.lang.Object'],
  'x.Factory': ['java.lang.Object', 'org.springframework.beans.factory.FactoryBean'],
  'org.springframework.beans.factory.FactoryBean': [],
};
const supertypes = (name: string) => SUPERTYPES[name];

function index(core: string, web = '') {
  const files = new Map<string, SpringFile>();
  const coreFile = parseSpringXml(`<beans ${BEANS}>${core}</beans>`, '/c/core-spring.xml', 'own');
  const webFile = parseSpringXml(`<beans ${BEANS}>${web}</beans>`, '/w/web-spring.xml', 'web');
  files.set(coreFile.file, coreFile);
  files.set(webFile.file, webFile);
  const contexts: SpringContext[] = [
    { id: 'core', kind: 'core', label: 'core context', files: [coreFile.file] },
    { id: 'web:w', kind: 'web', label: 'w web context', parent: 'core', extension: 'web', files: [webFile.file] },
  ];
  return buildBeanTypeIndexNow(new SpringIndex(contexts, files, () => false), supertypes);
}

const names = (candidates: readonly BeanCandidate[]) => candidates.map((c) => c.bean.id ?? c.className);

describe('the beans of a type', () => {
  it('are the beans whose class is the type, extends or implements it, in the context and its parents', () => {
    const types = index(
      `<bean id="a" class="x.A"/><bean id="sub" class="x.Sub"/><bean id="other" class="x.Other"/>
       <bean id="base" class="x.B" abstract="true"/><bean id="child" parent="base"/><bean class="x.B"/>`,
      '<bean id="webA" class="x.A"/>',
    );
    // A child takes its parent's class; an abstract bean is no candidate; a bean without a name is.
    expect(names(types.candidates('core', 'x.Service'))).toEqual(['a', 'sub', 'child', 'x.B']);
    expect(names(types.candidates('core', 'x.A'))).toEqual(['a', 'sub']);
    expect(names(types.candidates('web:w', 'x.A'))).toEqual(['webA', 'a', 'sub']);
    expect(names(types.candidates('core', 'java.io.Serializable'))).toEqual(['child', 'x.B']);
    expect(types.candidates('core', 'java.lang.Object')).toEqual([]);
    expect(types.classes).toContain('x.Service');
  });

  it('leave out a parent context’s bean whose name the context registers again, a FactoryBean, a factory’s bean and autowire-candidate="false"', () => {
    const types = index(
      `<bean id="a" class="x.A"/><bean id="b" class="x.B"/><bean id="made" class="x.A" factory-method="create"/>
       <bean id="factory" class="x.Factory"/><bean id="hidden" class="x.Sub" autowire-candidate="false"/>`,
      '<bean id="a" class="x.Other"/><alias name="c" alias="b"/><bean id="c" class="x.Other"/>',
    );
    expect(names(types.candidates('core', 'x.Service'))).toEqual(['a', 'b']);
    expect(types.candidates('web:w', 'x.Service')).toEqual([]);
    expect(types.stats).toMatchObject({ withoutClass: 1, factoryBeans: 1, notCandidates: 1 });
  });

  it('are built a few classes at a time', () => {
    const files = new Map<string, SpringFile>();
    const file = parseSpringXml(`<beans ${BEANS}><bean id="a" class="x.A"/><bean id="b" class="x.B"/><bean id="o" class="x.Other"/></beans>`, '/c/s.xml', 'own');
    files.set(file.file, file);
    const steps = buildBeanTypeIndex(new SpringIndex([{ id: 'core', kind: 'core', label: 'core', files: [file.file] }], files, () => false), supertypes, 2);
    let yields = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) yields++;
    expect(yields).toBeGreaterThan(0);
    expect(names(step.value.candidates('core', 'x.Service'))).toEqual(['a', 'b']);
  });
});

describe('the bean Spring takes among them', () => {
  const types = index('<bean id="a" class="x.A"/><bean id="b" class="x.B" primary="true"/><bean id="sub" class="x.Sub"/><bean id="o" class="x.Other"/>');

  it('is the primary one, else the only one, else none of several', () => {
    expect(chooseByType(types.candidates('core', 'x.Service'))).toMatchObject({ how: 'primary', beans: [{ bean: { id: 'b' } }] });
    expect(chooseByType(types.candidates('core', 'x.Other'))).toMatchObject({ how: 'only', beans: [{ bean: { id: 'o' } }] });
    const several = chooseByType(types.candidates('core', 'x.A'));
    expect(several?.how).toBe('several');
    expect(names(several!.beans)).toEqual(['a', 'sub']);
    expect(chooseByType(types.candidates('core', 'x.Nothing'))).toBeUndefined();
  });

  it('counts a bean of the class being injected only when no other bean does', () => {
    const self = (c: BeanCandidate) => c.className === 'x.Sub';
    expect(names(chooseByType(types.candidates('core', 'x.A'), self)!.beans)).toEqual(['a']);
    expect(names(chooseByType(types.candidates('core', 'x.Sub'), self)!.beans)).toEqual(['sub']);
  });

  it('is shown as several when more than one is primary', () => {
    const two = index('<bean id="a" class="x.A" primary="true"/><bean id="b" class="x.B" primary="true"/><bean id="sub" class="x.Sub"/>');
    expect(chooseByType(two.candidates('core', 'x.Service'))).toMatchObject({ how: 'several', beans: [{ bean: { id: 'a' } }, { bean: { id: 'b' } }] });
  });

  it('beats the bean named as the field when another bean of the type is primary', () => {
    const candidates = types.candidates('core', 'x.Service');
    const bean = (id: string) => candidates.find((c) => c.bean.id === id)!.bean;
    expect(hasPrimaryConflict(candidates, bean('a'))).toBe(true);
    expect(hasPrimaryConflict(candidates, bean('b'))).toBe(false);
  });

  it('is primary by its own definition, not its parent’s', () => {
    const child = index('<bean id="base" class="x.A" primary="true" abstract="true"/><bean id="child" parent="base"/><bean id="b" class="x.B"/>');
    expect(chooseByType(child.candidates('core', 'x.Service'))?.how).toBe('several');
  });
});

describe('@Primary', () => {
  it('is read on a component and on a @Bean method, before or after @Bean', () => {
    const component = parseJavaClass(`package x;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Service;
@Primary
@Service
public class A implements Service {}
`);
    expect(component?.primary).toBe(true);
    const config = parseJavaClass(`package x;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
@Configuration
public class Config
{
	@Primary
	@Bean
	public A first() { return new A(); }

	@Bean
	public A second() { return new A(); }

	@Bean
	@Primary
	public A third() { return new A(); }
}
`);
    expect(config?.configuration?.beanMethods.map((m) => `${m.method} ${m.primary ?? false}`)).toEqual(['first true', 'second false', 'third true']);
    // Not another annotation of that name.
    expect(parseJavaClass('package x;\nimport org.springframework.stereotype.Service;\nimport y.Primary;\n@Primary @Service public class B {}\n')?.primary).toBeUndefined();
  });
});

describe('whether an injection is looked up by type', () => {
  const injection = (over: Partial<JavaInjection>): JavaInjection => ({
    annotation: 'Autowired',
    member: 'field',
    memberName: 'service',
    memberRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    annotationRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    type: 'Service',
    generic: false,
    array: false,
    ...over,
  });

  it('is not for a name, a qualifier, an array, a type with type arguments, several beans or a type the file doesn’t tell', () => {
    expect(noTypeLookup(injection({}), 'x.Service')).toBeUndefined();
    expect(noTypeLookup(injection({ annotation: 'Resource' }), 'x.Service')).toBeUndefined();
    expect(noTypeLookup(injection({ annotation: 'Resource', resourceName: 's' }), 'x.Service')).toBe('named');
    expect(noTypeLookup(injection({ qualifier: 's' }), 'x.Service')).toBe('qualifier');
    expect(noTypeLookup(injection({ array: true }), 'x.Service')).toBe('array');
    expect(noTypeLookup(injection({ generic: true }), 'x.Converter')).toBe('generic');
    expect(noTypeLookup(injection({ generic: true }), 'java.util.List')).toBe('several beans');
    expect(noTypeLookup(injection({}), 'java.util.Optional')).toBe('several beans');
    expect(noTypeLookup(injection({}), 'org.springframework.beans.factory.ObjectProvider')).toBe('several beans');
    expect(noTypeLookup(injection({}), undefined)).toBe('type not known');
  });
});
