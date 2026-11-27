import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLayouts, findLayoutsInFolder } from './layout';

const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures');

describe('findLayoutsInFolder', () => {
  it('finds hybris/ below the folder', () => {
    const [layout] = findLayoutsInFolder(path.join(fixtures, 'shop'));
    expect(layout?.hybrisDir).toBe(path.join(fixtures, 'shop', 'hybris'));
    expect(layout?.platformDir).toBeDefined();
  });

  it('finds core-customize/hybris/ in a CCv2 repository', () => {
    const [layout] = findLayoutsInFolder(path.join(fixtures, 'custom-only'));
    expect(layout?.hybrisDir).toBe(path.join(fixtures, 'custom-only', 'core-customize', 'hybris'));
    expect(layout?.platformDir).toBeUndefined();
  });

  it('accepts the hybris folder itself', () => {
    expect(findLayoutsInFolder(path.join(fixtures, 'shop', 'hybris'))).toHaveLength(1);
  });

  it('finds nothing elsewhere', () => {
    expect(findLayoutsInFolder(fixtures)).toEqual([]);
  });
});

const root = path.resolve('/work');
const p = (...parts: string[]) => path.join(root, ...parts);

describe('detectLayouts', () => {
  it('combines platform and config markers of one installation', () => {
    const layouts = detectLayouts([
      p('shop', 'hybris', 'bin', 'platform', 'project.properties'),
      p('shop', 'hybris', 'config', 'localextensions.xml'),
    ]);

    expect(layouts).toEqual([
      {
        hybrisDir: p('shop', 'hybris'),
        binDir: p('shop', 'hybris', 'bin'),
        customDir: p('shop', 'hybris', 'bin', 'custom'),
        configDir: p('shop', 'hybris', 'config'),
        platformDir: p('shop', 'hybris', 'bin', 'platform'),
        localExtensionsFile: p('shop', 'hybris', 'config', 'localextensions.xml'),
      },
    ]);
  });

  it('accepts a CCv2 repository without the platform', () => {
    const [layout] = detectLayouts([p('repo', 'core-customize', 'hybris', 'config', 'localextensions.xml')]);

    expect(layout?.hybrisDir).toBe(p('repo', 'core-customize', 'hybris'));
    expect(layout?.platformDir).toBeUndefined();
    expect(layout?.localExtensionsFile).toBeDefined();
  });

  it('returns one layout per installation, sorted by folder', () => {
    const layouts = detectLayouts([
      p('b', 'hybris', 'config', 'localextensions.xml'),
      p('a', 'hybris', 'bin', 'platform', 'project.properties'),
    ]);

    expect(layouts.map((l) => l.hybrisDir)).toEqual([p('a', 'hybris'), p('b', 'hybris')]);
  });

  it('ignores files that are not markers', () => {
    expect(
      detectLayouts([
        p('hybris', 'bin', 'custom', 'shop', 'project.properties'),
        p('config', 'devel', 'localextensions.xml'),
      ]),
    ).toEqual([]);
  });

  it('ignores duplicates of the same marker', () => {
    const marker = p('hybris', 'config', 'localextensions.xml');
    expect(detectLayouts([marker, marker])).toHaveLength(1);
  });
});
