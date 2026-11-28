import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, parseImpex, parseProcessXml } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { Workspace } from '../workspace';
import { impexFolding, impexHighlights, processHighlights, propertiesLinks, springHighlights, springLinks } from './documentFeatures';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const custom = (p: string) => path.join(fixture, 'hybris/bin/custom/shop', p);
const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
project.load();
const name = (uri: string | undefined) => (uri ? path.basename(URI.parse(uri).fsPath) : undefined);

describe('ImpEx folding and highlights', () => {
  const text = ['# one', '# two', '$lang=en', 'INSERT Warranty;code;name[lang=$lang]', ';a;A', ';b;B', '$START_USERRIGHTS', 'Type;UID', 'UserGroup;g', '$END_USERRIGHTS', 'UPDATE Product;code[unique=true];name[lang=$lang]', ';p;P'].join('\n');
  const doc = parseImpex(text);

  it('folds blocks, comment runs and user rights sections', () => {
    expect(impexFolding(doc).map((r) => `${r.startLine}-${r.endLine}${r.kind ? ` ${r.kind}` : ''}`)).toEqual(['0-1 comment', '3-5', '6-9 region', '10-11']);
  });

  it('highlights where a macro is defined and used', () => {
    const highlights = impexHighlights(doc, text.indexOf('$lang]') + 2);
    expect(highlights.map((h) => `${h.range.start.line}:${h.kind}`)).toEqual(['2:3', '3:2', '10:2']);
    expect(impexHighlights(doc, text.indexOf('Warranty'))).toEqual([]);
  });
});

describe('highlights in XML', () => {
  it('show a process node with what leads to it, and an action bean', () => {
    const text = readFileSync(custom('shopcore/resources/shopcore/processes/warranty-process.xml'), 'utf8');
    const definition = parseProcessXml(text)!;
    expect(processHighlights(definition, text, text.indexOf('id="error"') + 5)).toHaveLength(3);
    expect(processHighlights(definition, text, text.indexOf('bean="checkWarrantyAction"') + 7)).toHaveLength(1);
  });

  it('show a Spring bean name where it is defined, aliased and referenced', () => {
    const file = custom('shopcore/resources/shopcore-spring.xml');
    const text = readFileSync(file, 'utf8');
    expect(springHighlights(text, file, 'defaultWarrantyService').map((h) => h.kind)).toEqual([3, 2]);
    expect(springHighlights(text, file, 'warrantyService').map((h) => h.kind)).toEqual([3, 2]);
  });
});

describe('links', () => {
  it('on Spring imports and classpath values', () => {
    const file = custom('shopcore/resources/shopcore-spring.xml');
    const links = springLinks(project.springResources, project.model.extensions.find((e) => e.name === 'shopcore'), file, readFileSync(file, 'utf8'));
    expect(links.map((l) => name(l.target))).toEqual(['warranty-process.xml', 'warranty-claim-process.xml']);
    const web = custom('shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml');
    // A relative import is; a classpath*: pattern isn't.
    expect(springLinks(project.springResources, undefined, web, readFileSync(web, 'utf8')).map((l) => name(l.target))).toEqual(['dto-level-mappings-v2-spring.xml']);
  });

  it('on the Spring files project.properties names', () => {
    const links = propertiesLinks(project.springResources, project.model.extensions, readFileSync(custom('shopcore/project.properties'), 'utf8'));
    expect(links.map((l) => `${l.range.start.line}:${name(l.target)}`)).toEqual(['0:shopcore-spring.xml']);
  });
});
