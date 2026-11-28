import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { classMembers, forEachJarFile, javaType, parseClassFile, readJarEntries } from './classFile';
import { writeJar } from './jarWriter';

const modules = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/modules/commerce-services');
// Built by fixtures/compiled/build.sh, with deflated entries.
const jar = path.join(modules, 'commercefacades/bin/commercefacadesserver.jar');
const classes = path.join(modules, 'commerceservices/classes');

function classesOf(file: string) {
  const found = new Map<string, Buffer>();
  forEachJarFile(file, readJarEntries(file).filter((e) => e.name.endsWith('.class')), (name, data) => found.set(name, data));
  return found;
}

describe('compiled classes', () => {
  const temporary = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-jar-'));
  afterAll(() => rmSync(temporary, { recursive: true, force: true }));

  it('are read from a jar with deflated entries', () => {
    expect([...classesOf(jar).keys()].sort()).toEqual([
      'de/hybris/platform/commercefacades/sample/AbstractSampleHelper.class',
      'de/hybris/platform/commercefacades/sample/SampleConfig.class',
      'de/hybris/platform/commercefacades/sample/SampleWarrantyHelper.class',
      'de/hybris/platform/commercewebservicescommons/dto/product/AbstractPriceWsDTO.class',
      'de/hybris/platform/commercewebservicescommons/dto/product/PriceWsDTO.class',
    ]);
  });

  it('are read from a jar with stored entries', () => {
    const stored = path.join(temporary, 'stored.jar');
    writeJar(classes, stored);
    const [data] = classesOf(stored).values();
    expect(parseClassFile(data!)).toMatchObject({ className: 'de.hybris.platform.commerceservices.sample.SamplePriceHelper', name: 'samplePriceHelper' });
  });

  it('tell components, abstract classes and configuration as sources do', () => {
    const found = classesOf(jar);
    const info = (name: string) => parseClassFile(found.get(`de/hybris/platform/commercefacades/sample/${name}.class`)!);
    expect(info('SampleWarrantyHelper')).toEqual({
      className: 'de.hybris.platform.commercefacades.sample.SampleWarrantyHelper',
      annotation: 'org.springframework.stereotype.Component',
      name: 'sampleWarrantyHelper',
      abstract: false,
      supertypes: ['de.hybris.platform.commercefacades.sample.AbstractSampleHelper'],
    });
    expect(info('AbstractSampleHelper')).toMatchObject({ abstract: true, name: 'abstractSampleHelper' });
    expect(info('SampleConfig')?.configuration).toEqual({
      beanMethods: [{ method: 'sampleClock', names: ['sampleClock', 'facadesClock'], className: 'java.time.Clock' }],
      importResources: [],
      componentScans: [],
      imports: [],
    });
  });

  it("aren't read from files that aren't jars or class files", () => {
    expect(readJarEntries(path.join(modules, 'commercefacades/extensioninfo.xml'))).toEqual([]);
    expect(parseClassFile(Buffer.from('not a class file'))).toBeNull();
  });
});

describe('class members', () => {
  it('are a class\'s supertypes and public setters with one parameter', () => {
    const members = new Map<string, ReturnType<typeof classMembers>>();
    forEachJarFile(jar, readJarEntries(jar), (name, data) => {
      if (name.endsWith('.class')) members.set(name, classMembers(data));
    });
    expect(members.get('de/hybris/platform/commercefacades/sample/AbstractSampleHelper.class')).toEqual({
      className: 'de.hybris.platform.commercefacades.sample.AbstractSampleHelper',
      supertypes: ['java.lang.Object'],
      setters: ['setPriority'],
      fields: [],
    });
    // Every field the class declares, with its generic type; static ones too, as getDeclaredField finds them.
    expect(members.get('de/hybris/platform/commercewebservicescommons/dto/product/PriceWsDTO.class')?.fields).toEqual([
      { name: 'currencyIso', type: 'java.lang.String' },
      { name: 'value', type: 'java.math.BigDecimal' },
      { name: 'formattedValue', type: 'java.lang.String' },
      { name: 'volumePrices', type: 'java.util.List<de.hybris.platform.commercewebservicescommons.dto.product.PriceWsDTO>' },
    ]);
    expect(members.get('de/hybris/platform/commercewebservicescommons/dto/product/AbstractPriceWsDTO.class')?.fields.map((f) => f.name)).toEqual(['serialVersionUID', 'priceType']);
    expect(members.get('de/hybris/platform/commercefacades/sample/SampleWarrantyHelper.class')?.supertypes).toEqual(['de.hybris.platform.commercefacades.sample.AbstractSampleHelper']);
    expect(classMembers(Buffer.from('not a class'))).toBeNull();
  });
});

describe('a field\'s type from its descriptor or signature', () => {
  it('is written as Java writes it', () => {
    expect(javaType('Ljava/lang/String;')).toBe('java.lang.String');
    expect(javaType('[[I')).toBe('int[][]');
    expect(javaType('Ljava/util/Map<Ljava/lang/String;+La/B;>;')).toBe('java.util.Map<java.lang.String, ? extends a.B>');
    expect(javaType('Ljava/util/List<*>;')).toBe('java.util.List<?>');
    expect(javaType('TRESULT;')).toBe('RESULT');
    expect(javaType('La/Outer<TT;>.Inner;')).toBe('a.Outer<T>$Inner');
  });
});
