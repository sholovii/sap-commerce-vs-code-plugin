import { describe, expect, it } from 'vitest';
import { BeanIndex, parseBeansXml } from '../typeSystem/beansXml';
import { checkSpring } from './springChecks';
import { dtoFields, fieldTypeShape, FieldMappingIndex, parseFieldList, ValueText, type ClassFieldReader, type ResolvedField } from './fieldMappings';
import { SpringIndex, type SpringContext, type SpringResources } from './springIndex';
import { parseSpringXml } from './springXml';

const BEANS = 'xmlns="http://www.springframework.org/schema/beans"';
const MAPPING = 'de.hybris.platform.webservicescommons.mapping.config.FieldSetLevelMapping';

describe('a level\'s value, split as the field set builder splits it', () => {
  const names = (text: string): unknown[] => parseFieldList(text).map((n) => (n.children ? { [n.name]: names(text.slice(n.open! + 1, n.close ?? text.length)) } : n.name));

  it('splits at commas, trims whitespace and line breaks, and nests what parentheses hold', () => {
    expect(names('code, name ,\n\t price(value,currencyIso)')).toEqual(['code', 'name', { price: ['value', 'currencyIso'] }]);
    expect(names('entries(product(code,images(url)),quantity),BASIC')).toEqual([{ entries: [{ product: ['code', { images: ['url'] }] }, 'quantity'] }, 'BASIC']);
  });

  it('keeps the offsets of each name, and of the parentheses', () => {
    const [first, second] = parseFieldList(' a ,b( c )');
    expect(first).toEqual({ name: 'a', start: 1, end: 2 });
    expect(second).toMatchObject({ name: 'b', start: 4, end: 5, open: 5, close: 9 });
    expect(second!.children).toEqual([{ name: 'c', start: 7, end: 8 }]);
  });

  it('doesn\'t fail on what is being typed: an unclosed parenthesis takes the rest, empty elements are left out', () => {
    expect(names('a,b(c,')).toEqual(['a', { b: ['c'] }]);
    expect(parseFieldList('a(c')[0]).toMatchObject({ open: 1 });
    expect(parseFieldList('a(c')[0]).not.toHaveProperty('close');
    expect(names('a,,b,')).toEqual(['a', 'b']);
    // A map's parentheses: the key's fields, then the value's.
    expect(names('m(()(BASIC))')).toEqual([{ m: [{ '': [] }, { '': ['BASIC'] }] }]);
  });

  it('turns offsets into positions in the file, over line breaks', () => {
    const text = new ValueText('a,\n  b', { line: 4, character: 10 });
    expect(text.positionAt(1)).toEqual({ line: 4, character: 11 });
    expect(text.positionAt(5)).toEqual({ line: 5, character: 2 });
    expect(text.offsetAt({ line: 5, character: 2 })).toBe(5);
    expect(text.offsetAt({ line: 4, character: 11 })).toBe(1);
  });
});

describe('what a field\'s parentheses are read against', () => {
  it('the element type of a collection or an array, nothing for a map or a simple type', () => {
    expect(fieldTypeShape('java.util.List<a.B>')).toEqual({ kind: 'class', className: 'a.B' });
    expect(fieldTypeShape('java.util.Collection< ? extends a.B >')).toEqual({ kind: 'class', className: 'a.B' });
    expect(fieldTypeShape('a.B[]')).toEqual({ kind: 'class', className: 'a.B' });
    expect(fieldTypeShape('java.util.Map<String, a.B>')).toEqual({ kind: 'map' });
    for (const simple of ['String', 'java.lang.Integer', 'int', 'java.util.Date', 'java.math.BigDecimal', 'java.util.List<String>', 'java.util.Set']) {
      expect(fieldTypeShape(simple), simple).toEqual({ kind: 'simple' });
    }
    expect(fieldTypeShape('a.Generic<T>')).toEqual({ kind: 'class', className: 'a.Generic' });
  });
});

const beansXml = `<beans>
  <bean class="a.ProductWsDTO">
    <property name="code" type="String"/>
    <property name="price" type="a.PriceWsDTO"/>
    <property name="images" type="java.util.List&lt;a.ImageWsDTO>"/>
    <property name="attributes" type="java.util.Map&lt;String,a.ImageWsDTO>"/>
  </bean>
  <bean class="a.ImageWsDTO"><property name="url" type="String"/></bean>
  <bean class="a.ShopProductWsDTO" extends="a.ProductWsDTO"><property name="extra" type="String"/></bean>
  <bean class="a.CompiledChildWsDTO" extends="a.CompiledBaseWsDTO"><property name="own" type="String"/></bean>
  <bean class="a.PageWsDTO"><property name="page" type="Integer"/></bean>
  <bean class="a.ContentPageWsDTO" extends="a.PageWsDTO"><property name="label" type="String"/></bean>
  <enum class="a.Kind"><value>ONE</value></enum>
</beans>`;
const beans = new BeanIndex([parseBeansXml(beansXml, '/x/a-beans.xml', 'a')]);
/** Classes only jars have: the price, its superclass, and a base class of a beans.xml DTO; a class that can't be read. */
const classFiles: ClassFieldReader = (name) =>
  ({
    'a.PriceWsDTO': { superclass: 'a.AbstractPriceWsDTO', fields: [{ name: 'value', type: 'java.math.BigDecimal' }] },
    'a.AbstractPriceWsDTO': { superclass: 'java.lang.Object', fields: [{ name: 'currencyIso', type: 'java.lang.String' }] },
    'a.CompiledBaseWsDTO': { superclass: 'a.Unreadable', fields: [{ name: 'base', type: 'java.lang.String' }] },
  })[name];

describe('the fields of a DTO', () => {
  it('come from beans.xml, through extends, nearest first', () => {
    const fields = dtoFields(beans, classFiles, 'a.ShopProductWsDTO')!;
    expect([...fields.fields.keys()]).toEqual(['extra', 'code', 'price', 'images', 'attributes']);
    expect(fields.fields.get('code')).toMatchObject({ declaredOn: 'a.ProductWsDTO', type: 'String', extension: 'a' });
    expect(fields.complete).toBe(true);
  });

  it('come from a class file where beans.xml has none, up the superclasses', () => {
    expect(dtoFields(beans, classFiles, 'a.PriceWsDTO')).toMatchObject({ complete: true, fields: new Map([['value', expect.objectContaining({ compiled: true })], ['currencyIso', expect.anything()]]) });
  });

  it('are incomplete when a class on the way up can\'t be read, and unknown for a class nowhere or an enum', () => {
    const child = dtoFields(beans, classFiles, 'a.CompiledChildWsDTO')!;
    expect([...child.fields.keys()]).toEqual(['own', 'base']);
    expect(child.complete).toBe(false);
    expect(dtoFields(beans, classFiles, 'a.Nowhere')).toBeUndefined();
    expect(dtoFields(beans, classFiles, 'a.Kind')).toBeUndefined();
  });
});

/** A core context with the abstract parent and a mapping, and a web context with more. */
function index(coreBeans: string, webBeans: string) {
  const core = parseSpringXml(
    `<beans ${BEANS}>
  <alias alias="fieldSetLevelMapping" name="defaultFieldSetLevelMapping"/>
  <bean id="defaultFieldSetLevelMapping" class="${MAPPING}" abstract="true"/>
  ${coreBeans}
</beans>`,
    '/x/core-spring.xml',
    'platform',
  );
  const web = parseSpringXml(`<beans ${BEANS}>\n${webBeans}\n</beans>`, '/x/web/dto-level-mappings-spring.xml', 'own');
  const files = new Map([
    [core.file, core],
    [web.file, web],
  ]);
  const contexts: SpringContext[] = [
    { id: 'core', kind: 'core', label: 'core context', files: [core.file] },
    { id: 'web:w', kind: 'web', label: 'w web context', parent: 'core', extension: 'own', files: [web.file] },
  ];
  const resources: SpringResources = { resolveImport: () => [], expand: () => [], importResource: () => [], extensionOf: () => 'own' } as unknown as SpringResources;
  const spring = new SpringIndex(contexts, files, () => false, { resources });
  return new FieldMappingIndex(spring, beans, classFiles);
}

const mapping = (dto: string, entries: Record<string, string>, extra = '') =>
  `<bean parent="fieldSetLevelMapping" ${extra}><property name="dtoClass" value="${dto}"/><property name="levelMapping"><map>${Object.entries(entries)
    .map(([k, v]) => `<entry key="${k}" value="${v}"/>`)
    .join('')}</map></property></bean>`;

/** name:resolution, with what's in parentheses. */
const shown = (fields: readonly ResolvedField[] | undefined): string[] =>
  (fields ?? []).map((f) => `${f.name}:${f.resolution}${f.children ? `(${shown(f.children).join(',')})` : ''}`);

describe('field-level mappings', () => {
  const fields = index(
    mapping('a.ProductWsDTO', { BASIC: 'code', DEFAULT: 'BASIC,price(value,currencyIso)' }),
    [
      mapping('a.ProductWsDTO', { DEFAULT: 'images(url)', EXTENDED: 'DEFAULT,attributes((x)(url))' }),
      mapping('a.ShopProductWsDTO', { BASIC: 'code,extra,images(BASIC,ulr),EXTENDED,cdoe', FULL: 'price(FULL,currencyIso)' }),
      mapping('a.CompiledChildWsDTO', { BASIC: 'own,base,anything' }),
      mapping('a.Nowhere', { BASIC: 'anything(at,all)' }),
      `<bean class="${MAPPING}" id="multiLine"><property name="dtoClass" value="a.ImageWsDTO"/><property name="levelMapping"><map><entry key="BASIC"><value>
        url,
        size
      </value></entry></map></property></bean>`,
    ].join('\n'),
  );
  const levels = (dto: string) => fields.mappings.filter((m) => m.dtoClass === dto).flatMap((m) => m.levels);

  it('are the FieldSetLevelMapping beans each context makes, by their class or a parent\'s', () => {
    expect(fields.mappings.map((m) => `${m.dtoClass} ${m.contexts.join(',')}`)).toEqual([
      'a.ProductWsDTO core',
      'a.ProductWsDTO web:w',
      'a.ShopProductWsDTO web:w',
      'a.CompiledChildWsDTO web:w',
      'a.Nowhere web:w',
      'a.ImageWsDTO web:w',
    ]);
  });

  it('resolve fields against the DTO at their depth: a collection\'s element type, a class file\'s fields, levels of the class there', () => {
    expect(levels('a.ProductWsDTO').map((l) => `${l.level}=${shown(l.fields).join(',')}`)).toEqual([
      'BASIC=code:field',
      'DEFAULT=BASIC:level,price:field(value:field,currencyIso:field)',
      'DEFAULT=images:field(url:field)',
      // A map's parentheses aren't followed.
      'EXTENDED=DEFAULT:level,attributes:field(:not-checked(x:not-checked),:not-checked(url:not-checked))',
    ]);
  });

  it('report a field the DTO and its superclasses lack, as unknown, also one in parentheses; a level of another class is no level here', () => {
    // EXTENDED is a level of ProductWsDTO only: a subclass has its own levels.
    expect(shown(levels('a.ShopProductWsDTO')[0]!.fields)).toEqual(['code:field', 'extra:field', 'images:field(BASIC:level,ulr:unknown)', 'EXTENDED:unknown', 'cdoe:unknown']);
    expect(shown(levels('a.ShopProductWsDTO')[1]!.fields)).toEqual(['price:field(FULL:level,currencyIso:field)']);
  });

  it('don\'t tell when a class on the way up or the DTO itself can\'t be read', () => {
    expect(shown(levels('a.CompiledChildWsDTO')[0]!.fields)).toEqual(['own:field', 'base:field', 'anything:not-checked']);
    expect(shown(levels('a.Nowhere')[0]!.fields)).toEqual(['anything:not-checked(at:not-checked,all:not-checked)']);
  });

  it('keep the positions of names in a value over several lines', () => {
    const [url, size] = levels('a.ImageWsDTO')[0]!.fields!;
    expect(url).toMatchObject({ name: 'url', resolution: 'field' });
    expect(size).toMatchObject({ name: 'size', resolution: 'unknown' });
    expect(size!.location.range.start.line - url!.location.range.start.line).toBe(1);
    expect(size!.location.range.end.character - size!.location.range.start.character).toBe(4);
  });

  it('join the levels of one class over every mapping, in any context, and say where each is defined', () => {
    expect(fields.levelsOf('a.ProductWsDTO')).toEqual(['BASIC', 'DEFAULT', 'FULL', 'EXTENDED']);
    expect(fields.levelsOf('a.ImageWsDTO')).toEqual(['BASIC', 'DEFAULT', 'FULL']);
    expect(fields.levelDefinitions('a.ProductWsDTO', 'DEFAULT').map((d) => d.mapping.contexts[0])).toEqual(['core', 'web:w']);
  });

  it('list where a property is named, by the class that declares it', () => {
    // `code` of ShopProductWsDTO is ProductWsDTO's.
    expect(fields.referencesTo('a.ProductWsDTO', 'code').map((l) => l.file)).toEqual(['/x/core-spring.xml', '/x/web/dto-level-mappings-spring.xml']);
    // In a list's parentheses and in a value of its own.
    expect(fields.referencesTo('a.ImageWsDTO', 'url')).toHaveLength(2);
  });

  it('look in the subclasses a SubclassMapping registers for a field the DTO lacks', () => {
    const registered = index(
      `<bean class="de.hybris.platform.webservicescommons.mapping.config.SubclassMapping"><property name="parentClass" value="a.PageWsDTO"/><property name="subclassesSet"><set><value>a.ContentPageWsDTO</value></set></property></bean>`,
      mapping('a.PageWsDTO', { BASIC: 'page,label,missing' }),
    );
    expect(shown(registered.mappings[0]!.levels[0]!.fields)).toEqual(['page:field', 'label:field', 'missing:unknown']);
    expect(registered.mappings[0]!.levels[0]!.fields![1]!.field?.declaredOn).toBe('a.ContentPageWsDTO');
  });

  it('are checked in the own files only, with the DTO in the problem for the quick fix', () => {
    const problems = checkSpring(fields.spring, { isOwn: (e) => e === 'own', platformInstalled: true, fieldMappings: () => fields }).filter((p) => p.code === 'unknown-field');
    expect(problems.map((p) => `${p.message.slice(0, p.message.indexOf(':'))} ${p.data?.owner}`)).toEqual([
      'No field "ulr" in ImageWsDTO or its superclasses a.ImageWsDTO',
      'No field "EXTENDED" in ShopProductWsDTO or its superclasses a.ShopProductWsDTO',
      'No field "cdoe" in ShopProductWsDTO or its superclasses a.ShopProductWsDTO',
      'No field "size" in ImageWsDTO or its superclasses a.ImageWsDTO',
    ]);
    expect(problems[0]!.message).toContain('a request whose fields reach this level fails with "Incorrect field:\'ulr\'"');
  });
});

describe('what the parse keeps of a value', () => {
  it('the place of a <value>\'s text without the whitespace around it, and whether entities change it', () => {
    const spring = parseSpringXml(
      `<beans ${BEANS}><bean id="m" class="${MAPPING}"><property name="levelMapping"><map>
<entry key="A"><value>
  a,b
</value></entry>
<entry key="B" value="x&amp;y"/>
</map></property></bean></beans>`,
      '/x/s.xml',
      'own',
    );
    const [a, b] = spring.beans[0]!.properties![0]!.entries!;
    expect(a!.value).toMatchObject({ kind: 'value', value: 'a,b', location: { range: { start: { line: 2, character: 2 }, end: { line: 2, character: 5 } } } });
    expect(a!.value).not.toHaveProperty('decoded');
    expect(b!.value).toMatchObject({ value: 'x&y', decoded: true });
  });
});
