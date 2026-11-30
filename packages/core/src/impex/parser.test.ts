import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseImpex, type ImpexAttribute, type Span } from './parser';

const fixture = (name: string) =>
  readFileSync(path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop/shopcore/resources/shopcore/import', name), 'utf8');

/** A compact picture of a descriptor tree: qualifier(children)[keys]. */
function shape(a: ImpexAttribute | undefined): string {
  if (!a) return '-';
  const prefix = a.kind === 'macro' ? '$' : a.kind === 'special' ? '@' : a.kind === 'documentId' ? '&' : '';
  const type = a.typeQualifier ? `${a.typeQualifier.name}.` : '';
  const children = a.hasParentheses ? `(${a.children.map(shape).join(',')})` : '';
  const modifiers = a.modifiers.length ? `[${a.modifiers.map((m) => `${m.key}=${m.value}`).join(',')}]` : '';
  const expansion = a.expansion ? `{${shape(a.expansion)}}` : '';
  return `${type}${prefix}${a.name}${children}${modifiers}${expansion}`;
}

describe('parseImpex modifiers', () => {
  const columns = (text: string) => parseImpex(text).blocks[0]!.header.columns.map((c) => c.attribute!.modifiers.map((m) => `${m.key}=${m.value}`));

  it("reads quoted values with doubled quotes, and commas that don't start another modifier", () => {
    expect(columns("INSERT Order;date[dateformat='yyyy-MM-dd''T''HH:mm:ss', unique=true];sent[dateformat=MMM d, yyyy, h:mm:ss a,lang=en]")).toEqual([
      ["dateformat=yyyy-MM-dd'T'HH:mm:ss", 'unique=true'],
      ['dateformat=MMM d, yyyy, h:mm:ss a', 'lang=en'],
    ]);
  });

  it('expands a macro standing for modifiers, keeping the span of the reference', () => {
    const text = ['$u=unique=true, allownull = true', 'INSERT_UPDATE Product[$h];code[$u,lang=en];name[$u][$missing]', '$h=batchmode=true'].join('\n');
    const doc = parseImpex(text);
    const header = doc.blocks[0]!.header;
    expect(header.typeModifiers.map((m) => m.key)).toEqual(['$h']);
    const modifiers = header.columns.map((c) => c.attribute!.modifiers.map((m) => `${m.key}=${m.value}${m.fromMacro ? `<${m.fromMacro}` : ''}`));
    expect(modifiers).toEqual([['unique=true<u', 'allownull=true<u', 'lang=en'], ['unique=true<u', 'allownull=true<u', '$missing=']]);
    const unique = header.columns[0]!.attribute!.modifiers[0]!;
    expect(text.slice(unique.keySpan.start, unique.keySpan.end)).toBe('$u');
  });
});

describe('parseImpex on the fixture', () => {
  const doc = parseImpex(fixture('essentialdata-warranties.impex'));
  const slice = (s: Span) => doc.text.slice(s.start, s.end);

  it('reads macros, comments and blocks', () => {
    expect(doc.macros.map((m) => m.name)).toEqual(['productCatalog', 'catalogVersion', 'lang', 'defaultYears']);
    expect(doc.macros[2]!.value).toBe('$config-shop.default.language');
    expect(doc.comments.map(slice)).toEqual(['# Warranties shipped with every installation.']);
    expect(doc.blocks.map((b) => `${b.header.mode} ${b.header.typeCode} ${b.rows.length}`)).toEqual([
      'INSERT_UPDATE Warranty 3',
      'UPDATE Product 1',
      'REMOVE Warranty 1',
    ]);
    expect(doc.errors).toEqual([]);
  });

  it('reads header columns with nested references and modifiers', () => {
    const header = doc.blocks[0]!.header;
    expect(header.columns.map((c) => shape(c.attribute))).toEqual([
      'code[unique=true]',
      'name[lang=$lang]',
      'type(code)',
      'years[default=$defaultYears]',
      'product(code,$catalogVersion{catalogVersion(catalog(id[default=$productCatalog]),version[default=Staged])[unique=true,default=$productCatalog:Staged]})',
    ]);
    expect(slice(header.typeSpan)).toBe('Warranty');
    expect(slice(header.columns[0]!.attribute!.span)).toBe('code');
  });

  it('reads data rows, quoted values with ; inside and values continued with \\', () => {
    const rows = doc.blocks[0]!.rows;
    expect(rows.map((r) => r.fields.map((f) => f.value))).toEqual([
      ['', 'basic', 'Basic warranty', 'STANDARD', '', 'P-1000'],
      ['', 'extended', 'Extended warranty; covers accidents', 'EXTENDED', '5', 'P-1000'],
      ['', 'long-text', 'A value that continues \\\non the next line', 'STANDARD', '3', 'P-1001'],
    ]);
    expect(rows[1]!.fields[2]!.quoted).toBe(true);
  });

  it('links macro usages to their definitions', () => {
    const usages = doc.macroUsages.filter((u) => u.where === 'header').map((u) => `${u.name}->${u.definition ? 'defined' : 'undefined'}`);
    expect(usages).toContain('lang->defined');
    expect(usages).toContain('catalogVersion->defined');
    expect(doc.macroUsages.find((u) => u.name === 'config-shop.default.language')?.where).toBe('macro');
  });
});

describe('parseImpex', () => {
  it('handles the user rights section, directives and type-qualified references', () => {
    const doc = parseImpex(fixture('sampledata-products.impex'));
    expect(doc.userRights).toHaveLength(1);
    expect(doc.directives).toHaveLength(1);
    expect(doc.blocks).toHaveLength(1);
    expect(doc.blocks[0]!.header.columns.map((c) => shape(c.attribute))[3]).toBe(
      '$supercategories[mode=append]{supercategories(code,$catalogVersion{catalogVersion(catalog(id[default=$productCatalog]),version[default=Staged])[unique=true,default=$productCatalog:Staged]})}',
    );
  });

  it('reports a user rights section that is never ended', () => {
    const doc = parseImpex('$START_USERRIGHTS;;;;\n;;;;Product;+\n\nINSERT_UPDATE Product;code[unique=true]\n;a\n');
    expect(doc.errors.map((e) => e.message)).toEqual([expect.stringMatching(/^\$START_USERRIGHTS has no \$END_USERRIGHTS/)]);
    expect(parseImpex('$START_USERRIGHTS;;;;\n;;;;Product;+\n$END_USERRIGHTS;;;;\n').errors).toEqual([]);
  });

  it('reads a header after a byte order mark', () => {
    const doc = parseImpex('\ufeffINSERT_UPDATE Product;code[unique=true]\n;a\n');
    expect(doc.blocks.map((b) => `${b.header.typeCode}@${b.header.typeSpan.start}`)).toEqual(['Product@15']);
    expect(doc.errors).toEqual([]);
  });

  it('reads the syntax seen in real projects', () => {
    const doc = parseImpex(
      [
        'insert_update Media[processor=a.B, batchmode=true];@media[translator=a.T];owner(User.uid)[allownull=true];page(uid,$cv)[unique=true][default=\'home\']',
        'INSERT_UPDATE X;item(Product.code,Product.catalogVersion(catalog(id),version));cmsComponents();name[default = "none"];map(key,value)[map-delimiter = |]',
        'UPDATE GenericItem[processor=de.hybris.Processor];pk[unique=true];\\',
        '  description',
      ].join('\n'),
    );
    expect(doc.blocks.map((b) => b.header.mode)).toEqual(['INSERT_UPDATE', 'INSERT_UPDATE', 'UPDATE']);
    expect(doc.blocks[0]!.header.typeModifiers.map((m) => `${m.key}=${m.value}`)).toEqual(['processor=a.B', 'batchmode=true']);
    expect(doc.blocks[0]!.header.columns.map((c) => shape(c.attribute))).toEqual([
      '@media[translator=a.T]',
      'User.owner(uid)[allownull=true]'.replace('User.owner(uid)', 'owner(User.uid)'),
      "page(uid,$cv)[unique=true,default=home]",
    ]);
    expect(doc.blocks[1]!.header.columns.map((c) => shape(c.attribute))).toEqual([
      'item(Product.code,Product.catalogVersion(catalog(id),version))',
      'cmsComponents()',
      'name[default=none]',
      'map(key,value)[map-delimiter=|]',
    ]);
    expect(doc.blocks[2]!.header.columns.map((c) => shape(c.attribute))).toEqual(['pk[unique=true]', 'description']);
    expect(doc.errors).toEqual([]);
  });

  it('reads quoted directives and values that span lines', () => {
    const doc = parseImpex(
      [
        '"#% beforeEach:',
        '// quotes inside are doubled, as in any quoted ImpEx value',
        'line.put(1, ""x"");',
        '"',
        'INSERT_UPDATE CMSParagraphComponent;uid[unique=true];content',
        ';intro;"<p>first line',
        '<a href=""x"">second; line</a></p>"',
        ';next;plain',
      ].join('\n'),
    );
    expect(doc.directives).toHaveLength(1);
    const rows = doc.blocks[0]!.rows;
    expect(rows.map((r) => r.fields.map((f) => f.value))).toEqual([
      ['', 'intro', '<p>first line\n<a href="x">second; line</a></p>'],
      ['', 'next', 'plain'],
    ]);
    expect(doc.errors).toEqual([]);
  });

  it('reads the language and the marker of script lines, as ImpEx does', () => {
    const text = [
      '#% impex.setLocale(Locale.GERMAN);',
      '#%groovy% afterEach: impex.lastImportedItem.code = "x"',
      '#%bsh% IF: 5==5',
      '#% if: "TST".equals(Config.getParameter("env"))',
      '#% endif:   ',
      '#%js% print(1)',
      // A language needs to follow #% directly: this is BeanShell code.
      '#% groovy% print(1)',
      '"#%groovy% beforeEach:',
      '   line.clear(); impex.info(""a;b"");',
      '";',
      '#% beforeEach:end',
    ].join('\n');
    const doc = parseImpex(text);
    const read = doc.directives.map((d) => [d.language, d.marker, text.slice(d.code.start, d.code.end).trim(), d.quoted]);
    expect(read).toEqual([
      ['beanshell', undefined, 'impex.setLocale(Locale.GERMAN)', false],
      ['groovy', 'afterEach', 'impex.lastImportedItem.code = "x"', false],
      ['beanshell', 'if', '5==5', false],
      ['beanshell', 'if', '"TST".equals(Config.getParameter("env"))', false],
      [undefined, 'endif', '', false],
      ['javascript', undefined, 'print(1)', false],
      ['beanshell', undefined, 'groovy% print(1)', false],
      ['groovy', 'beforeEach', 'line.clear(); impex.info(""a;b"");', true],
      [undefined, 'beforeEach:end', '', false],
    ]);
    const groovy = doc.directives[1]!;
    expect(text.slice(groovy.languageSpan!.start, groovy.languageSpan!.end)).toBe('groovy');
    expect(text.slice(groovy.markerSpan!.start, groovy.markerSpan!.end)).toBe('afterEach:');
    expect(doc.blocks).toEqual([]);
  });

  it('reports what is really broken and keeps going', () => {
    const doc = parseImpex(['INSERT_UPDATE Product;code[unique=true;name(', ';P1;x', '', ';P2;"open'].join('\n'));
    expect(doc.errors.map((e) => e.message)).toEqual(expect.arrayContaining(['Quote is never closed']));
    expect(doc.blocks[0]!.rows).toHaveLength(2);
  });

  it('reports rows above the first header, not a file of rows only', () => {
    expect(parseImpex(';orphan;row\nINSERT_UPDATE Product;code[unique=true]\n;a').errors.map((e) => e.message)).toEqual(['Data row without a header above it']);
    // The data of a header in another file (impex.includeExternalData).
    const data = parseImpex(';a;1\n;b;2\n');
    expect(data.errors).toEqual([]);
    expect(data.orphanRows).toHaveLength(2);
  });
});

describe('parseImpex variants found in real projects', () => {
  it('reads Type.$macro and modifiers before parentheses', () => {
    const doc = parseImpex(
      [
        '$cv=catalogVersion(catalog(id),version)',
        'INSERT_UPDATE AsPromotedItem;item(Product.code,Product.$cv)[unique=true];unit[unique = true](code,unitType[default = weight]);&ref',
        ';;a;b;c',
      ].join('\n'),
    );
    expect(doc.blocks[0]!.header.columns.map((c) => shape(c.attribute))).toEqual([
      'item(Product.code,Product.$cv{catalogVersion(catalog(id),version)})[unique=true]',
      'unit(code,unitType[default=weight])[unique=true]',
      '&ref',
    ]);
    expect(doc.errors).toEqual([]);
  });

  it('reads $countryProductCatalog as $country and text when only $country is defined, as ImpExReader replaces macros', () => {
    const text = ['$country=ch', '$productCatalogs=shop-$countryProductCatalog', 'INSERT_UPDATE Product;code[unique=true];$countryX;name[$countryLang]'].join('\n');
    const doc = parseImpex(text);
    expect(doc.macroUsages.map((u) => `${text.slice(u.span.start, u.span.end)}->${u.name}->${u.definition?.value ?? 'undefined'}`)).toEqual([
      '$country->country->ch',
      '$country->country->ch',
      '$country->country->ch',
    ]);
    const columns = doc.blocks[0]!.header.columns;
    expect(shape(columns[1]!.attribute)).toBe('$countryX{chX}');
    expect(columns[2]!.attribute!.modifiers.map((m) => `${m.key}=${m.value}<${m.fromMacro}`)).toEqual(['chLang=<country']);
  });

  it('takes the longest macro name defined above that a usage starts with', () => {
    const text = ['$catalog=c', '$catalogVersion=cv', '$a=$catalogVersionStaged $catalogId', 'INSERT Product;code;$catalogVersion;$late', '$late=l', '$catalogVersionX=no'].join('\n');
    const doc = parseImpex(text);
    expect(doc.macroUsages.map((u) => `${text.slice(u.span.start, u.span.end)}->${u.definition?.value ?? 'undefined'}`)).toEqual([
      '$catalogVersion->cv',
      '$catalog->c',
      '$catalogVersion->cv',
      '$late->undefined',
    ]);
  });

  it("reads a macro's own name in its value as the macro defined above it, as ImpExReader replaces before it defines", () => {
    const text = ['$a=x', '$a=$a-y', '$ab=$abc'].join('\n');
    const doc = parseImpex(text);
    expect(doc.macroUsages.map((u) => `${text.slice(u.span.start, u.span.end)}->${u.definition ? doc.macros.indexOf(u.definition) : 'undefined'}`)).toEqual([
      '$a->0',
      '$a->1',
    ]);
  });

  it('looks up $config- macros by their whole name', () => {
    const doc = parseImpex(['$config=x', '$lang=$config-shop.language'].join('\n'));
    expect(doc.macroUsages.map((u) => `${u.name}->${u.definition ? 'defined' : 'undefined'}`)).toEqual(['config-shop.language->undefined']);
  });

  it('ignores rows and macro padding from spreadsheet exports', () => {
    const doc = parseImpex(['$catalog-id=testCatalog;;;;;;', ';;;;;;', 'INSERT_UPDATE Language;isocode[unique=true];active;;;;;;', ';de;true;;;;;'].join('\n'));
    expect(doc.macros[0]!.value).toBe('testCatalog');
    expect(doc.blocks[0]!.header.columns).toHaveLength(2);
    expect(doc.blocks[0]!.rows).toHaveLength(1);
    expect(doc.errors).toEqual([]);
  });
});
