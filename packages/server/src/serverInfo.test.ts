import { describe, expect, it } from 'vitest';
import { SERVER_NAME } from './protocol';
import { createServerInfo, readInitializationOptions } from './serverInfo';

const layout = {
  hybrisDir: '/work/hybris',
  binDir: '/work/hybris/bin',
  customDir: '/work/hybris/bin/custom',
  configDir: '/work/hybris/config',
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

describe('createServerInfo', () => {
  it('reports name, version and layouts', () => {
    expect(createServerInfo({ layouts: [layout] }, '1.2.3')).toEqual({
      name: SERVER_NAME,
      version: '1.2.3',
      layouts: [layout],
    });
  });
});
