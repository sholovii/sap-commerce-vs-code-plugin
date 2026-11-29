import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { previewLinks } from './reviewLinks';

describe('the links of the review page', () => {
  const page = (link: string) => `- Added [Warranty.years](${link}): java.lang.String\n  - Note: no link here\n`;

  it('become paths from the first workspace folder, which the Markdown preview opens at the line', () => {
    const posix = (markdown: string, folder: string | undefined) => previewLinks(markdown, folder, path.posix, (uri) => decodeURIComponent(uri.slice('file://'.length)));
    expect(posix(page('file:///work/shop/hybris/bin/custom/shopcore/resources/shopcore-items.xml#L46'), '/work/shop')).toBe(page('/hybris/bin/custom/shopcore/resources/shopcore-items.xml#L46'));
    // A file outside the folder (another workspace folder, a platform elsewhere), and a link without a line.
    expect(posix(page('file:///work/platform/ext/core/resources/core-items.xml#L135'), '/work/shop')).toBe(page('/../platform/ext/core/resources/core-items.xml#L135'));
    expect(posix(page('file:///work/shop/a.xml'), '/work/shop')).toBe(page('/a.xml'));
    // What would end the link, or be read as something else, is encoded again.
    expect(posix(page('file:///work/shop/my%20ext%20%281%29/a%23b-items.xml#L2'), '/work/shop')).toBe(page('/my%20ext%20%281%29/a%23b-items.xml#L2'));
  });

  it('keep an escaped bracket in their text, and leave other links alone', () => {
    const posix = (markdown: string) => previewLinks(markdown, '/work', path.posix, (uri) => decodeURIComponent(uri.slice('file://'.length)));
    expect(posix('[a\\[b\\]](file:///work/x.xml#L1) and [docs](https://example.com/a) and `code`')).toBe('[a\\[b\\]](/x.xml#L1) and [docs](https://example.com/a) and `code`');
    expect(posix('[one](file:///work/a.xml#L1), [two](file:///work/b.xml#L2)')).toBe('[one](/a.xml#L1), [two](/b.xml#L2)');
  });

  it('keep only their text where no such path can be written', () => {
    expect(previewLinks(page('file:///work/shop/a.xml#L1'), undefined)).toBe(page('').replace('[Warranty.years]()', 'Warranty.years'));
    // Another drive on Windows: no path leads there from the folder.
    const windows = (markdown: string, folder: string) => previewLinks(markdown, folder, path.win32, (uri) => decodeURIComponent(uri.slice('file:///'.length)).replaceAll('/', '\\'));
    expect(windows(page('file:///d%3A/platform/core-items.xml#L3'), 'c:\\work\\shop')).toBe(page('').replace('[Warranty.years]()', 'Warranty.years'));
    expect(windows(page('file:///c%3A/work/shop/hybris/a-items.xml#L3'), 'C:\\work\\shop')).toBe(page('/hybris/a-items.xml#L3'));
  });

  it("read a file: URI as this system's path by default", () => {
    const folder = path.resolve('some', 'folder');
    const file = path.join(folder, 'hybris', 'x-items.xml');
    const uri = `file://${file.split(path.sep).join('/').replace(/^(?!\/)/, '/')}`;
    expect(previewLinks(`[X](${uri}#L7)`, folder)).toBe('[X](/hybris/x-items.xml#L7)');
  });
});
