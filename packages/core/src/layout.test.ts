import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLayouts } from './layout';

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
