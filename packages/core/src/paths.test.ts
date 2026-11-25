import { describe, expect, it } from 'vitest';
import { isInside, normalizeDrive } from './paths';

describe('paths', () => {
  it('lower-cases the drive letter on Windows only', () => {
    expect(normalizeDrive('C:\\projects\\shop', 'win32')).toBe('c:\\projects\\shop');
    expect(normalizeDrive('c:\\projects\\shop', 'win32')).toBe('c:\\projects\\shop');
    expect(normalizeDrive('/C:/odd', 'win32')).toBe('/C:/odd');
    expect(normalizeDrive('C:/projects', 'darwin')).toBe('C:/projects');
  });

  it('compares folders without case and with either separator on Windows', () => {
    expect(isInside('c:\\projects\\hybris', 'C:\\Projects\\hybris\\bin\\custom\\a.xml', 'win32')).toBe(true);
    expect(isInside('c:/projects/hybris', 'c:\\projects\\hybris\\x', 'win32')).toBe(true);
    expect(isInside('c:\\projects\\hybris', 'c:\\projects\\hybris2\\x', 'win32')).toBe(false);
    expect(isInside('c:\\projects\\hybris', 'c:\\projects\\hybris', 'win32')).toBe(false);
  });

  it('keeps case on other systems', () => {
    expect(isInside('/projects/hybris', '/projects/hybris/bin/x', 'darwin')).toBe(true);
    expect(isInside('/projects/hybris', '/Projects/hybris/bin/x', 'linux')).toBe(false);
  });
});
