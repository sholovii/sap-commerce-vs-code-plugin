import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { Workspace } from '../workspace';
import { springDiagnosticsByFile } from './springChecks';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');

describe('Spring checks of a project', () => {
  it('wait for the jars, then find only the fixture\'s bean that the load order decides', async () => {
    const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
    project.load();
    expect(project.jarContents).toBeUndefined();
    expect(springDiagnosticsByFile(project).size).toBe(0);
    // As the server does: SAP's compiled beans first (an alias of the fixture names one), then the jars.
    await project.readCompiledInBackground();
    expect(await project.readJarsInBackground()).toBe(true);
    // The compiled facades jar's classes are known.
    expect(project.jarContents!.hasClass('de.hybris.platform.commercefacades.sample.SampleWarrantyHelper')).toBe(true);
    // shopextras replaces a bean of commercefacades, which it doesn't require.
    const extras = path.join(fixture, 'hybris/bin/custom/autoloaded/shopextras/resources/shopextras-spring.xml');
    expect([...springDiagnosticsByFile(project)].map(([file, diagnostics]) => [file, diagnostics.map((d) => `${d.code} ${d.range.start.line} ${d.message}`)])).toEqual([
      [
        extras,
        ['missing-dependency 19 This "productReviewPopulator" replaces the one in commercefacades only because shopextras happens to load later: shopextras doesn\'t require it (add it to extensioninfo.xml)'],
      ],
    ]);
    // The Spring XML commercefacades imports from its jar is in the index: an alias of the fixture names a bean there.
    const resolved = project.spring.resolve('core', 'warrantyFormatter');
    expect(resolved?.bean?.file).toMatch(/commercefacadesserver\.jar!\/META-INF\/commercefacades-jar-spring\.xml$/);
    // With the relative import inside the jar.
    expect(project.spring.resolve('core', 'jarFormatter')?.bean?.id).toBe('sampleJarFormatter');
    // The source classes follow Java files as they come and go.
    const mapper = path.join(fixture, 'hybris/bin/custom/shop/shopocc/web/src/com/example/shop/occ/mapping/WarrantyMapper.java');
    expect(project.sourceClassIndex().names.has('com.example.shop.occ.mapping.WarrantyMapper')).toBe(true);
    project.javaFileChanged(mapper, 'deleted');
    expect(project.sourceClassIndex().names.has('com.example.shop.occ.mapping.WarrantyMapper')).toBe(false);
    expect([...springDiagnosticsByFile(project).values()].flat().map((d) => d.code).sort()).toEqual(['missing-dependency', 'unknown-class']);
    project.javaFileChanged(mapper, 'created');
    expect(project.sourceClassIndex().bySimpleName.get('WarrantyMapper')).toEqual(['com.example.shop.occ.mapping.WarrantyMapper']);
  });
});
