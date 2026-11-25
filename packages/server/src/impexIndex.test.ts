import { describe, expect, it } from 'vitest';
import { headersOnly } from './impexIndex';

describe('headersOnly', () => {
  it('keeps headers, macros and their continuations, and empties rows without moving lines', () => {
    const text = ['$cv=catalogVersion(catalog(id),\\', '  version)', 'INSERT_UPDATE Product;code[unique=true];\\', '  name[lang=en]', ';p1;One', '# comment', 'update Product;code', ';p2'].join('\n');
    const reduced = headersOnly(text);
    expect(reduced.split('\n')).toEqual(['$cv=catalogVersion(catalog(id),\\', '  version)', 'INSERT_UPDATE Product;code[unique=true];\\', '  name[lang=en]', '', '', 'update Product;code', '']);
  });
});
