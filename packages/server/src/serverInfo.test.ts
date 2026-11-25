import type { LoadedExtension, ProjectModel } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { SERVER_NAME } from './protocol';
import { createServerInfo, readInitializationOptions, summarizeProject } from './serverInfo';

const layout = {
  hybrisDir: '/work/hybris',
  binDir: '/work/hybris/bin',
  customDir: '/work/hybris/bin/custom',
  configDir: '/work/hybris/config',
  platformDir: '/work/hybris/bin/platform',
};

const extension = (name: string, area: LoadedExtension['area']): LoadedExtension => ({
  name,
  area,
  dir: `/work/${name}`,
  file: `/work/${name}/extensioninfo.xml`,
  requires: [],
  requiresAt: [],
  nameRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
  requiredByAll: false,
  meta: {},
  reason: 'listed',
});

const model: ProjectModel = {
  layout,
  extensions: [extension('core', 'platform'), extension('commercefacades', 'modules'), extension('shopcore', 'custom')],
  available: [],
  availableCount: 5,
  problems: [{ severity: 'info', code: 'missing-extension', message: 'x' }],
  durationMs: 12,
};

describe('readInitializationOptions', () => {
  it('keeps valid layouts', () => {
    expect(readInitializationOptions({ layouts: [layout] })).toEqual({ layouts: [layout] });
  });

  it('drops malformed input', () => {
    expect(readInitializationOptions(undefined)).toEqual({ layouts: [] });
    expect(readInitializationOptions({ layouts: 'x' })).toEqual({ layouts: [] });
    expect(readInitializationOptions({ layouts: [{ hybrisDir: 1 }, layout] })).toEqual({ layouts: [layout] });
  });
});

describe('summarizeProject', () => {
  it('counts extensions by area', () => {
    expect(summarizeProject(model)).toEqual({
      hybrisDir: '/work/hybris',
      platformInstalled: true,
      extensionCount: 3,
      byArea: { platform: 1, modules: 1, custom: 1, other: 0 },
      availableCount: 5,
      problemCount: 1,
      durationMs: 12,
    });
  });
});

describe('createServerInfo', () => {
  it('reports name, version, layouts and projects', () => {
    const info = createServerInfo({ layouts: [layout] }, '1.2.3', [model]);
    expect(info).toMatchObject({ name: SERVER_NAME, version: '1.2.3', layouts: [layout] });
    expect(info.projects).toHaveLength(1);
  });
});
