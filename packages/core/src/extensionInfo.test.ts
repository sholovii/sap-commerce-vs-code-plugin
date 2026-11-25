import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { areaOf, parseExtensionInfo } from './extensionInfo';
import { detectLayouts } from './layout';
import type { Problem } from './problems';

const hybris = path.resolve('/work/hybris');
const [layout] = detectLayouts([path.join(hybris, 'bin', 'platform', 'project.properties')]);
const bin = path.join(hybris, 'bin');

describe('parseExtensionInfo', () => {
  it('reads name, requirements, modules and meta', () => {
    const file = path.join(bin, 'custom', 'shop', 'shopocc', 'extensioninfo.xml');
    const text = `<extensioninfo>
      <extension name="shopocc" requiredbyall="false">
        <requires-extension name="shopfacades"/>
        <requires-extension name="commercewebservices" version="2211"/>
        <coremodule generated="true" manager="com.example.ShopoccManager" packageroot="com.example.shop.occ"/>
        <webmodule jspcompile="false" webroot="/shopocc"/>
        <meta key="backoffice-module" value="true"/>
      </extension>
    </extensioninfo>`;
    const problems: Problem[] = [];

    const info = parseExtensionInfo(text, file, layout!, problems);
    expect(info?.requiresAt.map((r) => `${r.name}@${r.range.start.line}`)).toEqual(['shopfacades@2', 'commercewebservices@3']);
    expect(info?.nameRange.start).toEqual({ line: 1, character: 23 });
    expect(info).toMatchObject({
      name: 'shopocc',
      dir: path.dirname(file),
      file,
      area: 'custom',
      requires: ['shopfacades', 'commercewebservices'],
      requiredByAll: false,
      coreModule: { packageRoot: 'com.example.shop.occ', manager: 'com.example.ShopoccManager' },
      webModule: { webRoot: '/shopocc' },
      meta: { 'backoffice-module': 'true' },
    });
    expect(problems).toEqual([]);
  });

  it('reports a requirement listed twice', () => {
    const problems: Problem[] = [];
    const file = path.join(bin, 'custom', 'x', 'extensioninfo.xml');
    const text = '<extensioninfo><extension name="x"><requires-extension name="a"/><requires-extension name="a"/></extension></extensioninfo>';
    expect(parseExtensionInfo(text, file, layout!, problems)?.requires).toEqual(['a']);
    expect(problems).toMatchObject([{ code: 'duplicate-requirement', severity: 'warning', file }]);
  });

  it('reports a file without an extension name', () => {
    const problems: Problem[] = [];
    const file = path.join(bin, 'custom', 'x', 'extensioninfo.xml');
    expect(parseExtensionInfo('<extensioninfo><extension/></extensioninfo>', file, layout!, problems)).toBeUndefined();
    expect(problems).toMatchObject([{ code: 'invalid-file', file }]);
  });
});

describe('areaOf', () => {
  it('tells platform, module and custom extensions apart', () => {
    expect(areaOf(layout!, path.join(bin, 'platform', 'ext', 'core'))).toBe('platform');
    expect(areaOf(layout!, path.join(bin, 'modules', 'commerce-services', 'commerceservices'))).toBe('modules');
    expect(areaOf(layout!, path.join(bin, 'custom', 'shop', 'shopcore'))).toBe('custom');
    expect(areaOf(layout!, path.join(hybris, 'elsewhere', 'ext'))).toBe('other');
    expect(areaOf(layout!, path.join(bin, 'customer'))).toBe('other');
  });
});
