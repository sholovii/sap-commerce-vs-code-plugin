import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { forEachJarFile, parseClassFile, readJarEntries } from './classFile';
import { writeJar } from './jarWriter';

const modules = path.resolve(import.meta.dirname, '../../../fixtures/shop/hybris/bin/modules/commerce-services');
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
