import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildTypeIndex } from '../typeSystem/typeIndex';
import { validateImpex, type ValidationContext } from './analysis';
import { impexTargetAt } from './navigation';
import { parseImpex } from './parser';
import { impexClassReferences, impexValueReferences } from './references';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const types = buildTypeIndex(discoverProject(findLayoutsInFolder(shop)[0]!));

const classes = (text: string) => impexClassReferences(parseImpex(text)).map((r) => `${r.modifier} ${r.className} "${text.slice(r.span.start, r.span.end)}"${r.viaMacro ? ' (macro)' : ''}`);
const values = (text: string) =>
  impexValueReferences(parseImpex(text), types).map((r) => `${r.kind} ${r.value} "${text.slice(r.span.start, r.span.end)}"${r.viaMacro ? ' (macro)' : ''}${r.unusedDefault ? ' (unused)' : ''}`);

describe('impexClassReferences', () => {
  it('reads the classes of translators, cell decorators and processors', () => {
    expect(
      classes(
        [
          '$translator=com.example.YearsTranslator',
          'INSERT_UPDATE Warranty[processor=com.example.WarrantyProcessor];code[unique=true];years[translator=$translator];name[cellDecorator=com.example.NameDecorator];@media[translator=com.example.MediaTranslator]',
          'INSERT_UPDATE Product;code[unique=true];warranties(code[translator=com.example.Inner])',
          // Not a class name: a translator's own words aren't checked.
          'INSERT_UPDATE Product;code[unique=true,translator=plain]',
        ].join('\n'),
      ),
    ).toEqual([
      'processor com.example.WarrantyProcessor "com.example.WarrantyProcessor"',
      'translator com.example.YearsTranslator "$translator" (macro)',
      'cellDecorator com.example.NameDecorator "com.example.NameDecorator"',
      'translator com.example.MediaTranslator "com.example.MediaTranslator"',
      'translator com.example.Inner "com.example.Inner"',
    ]);
  });

  it('reads a class given by a macro standing for modifiers, at its reference', () => {
    expect(classes('$t=translator=com.example.T\nINSERT_UPDATE Warranty;code[unique=true];years[$t]\n')).toEqual(['translator com.example.T "$t" (macro)']);
  });
});

describe('impexValueReferences', () => {
  it("reads the springId of ServicelayerJob headers, from rows, macros and the column's default", () => {
    expect(
      values(
        [
          '$job=macroJob',
          'INSERT_UPDATE ServicelayerJob;code[unique=true];springId[default=defaultJob]',
          ';a;rowJob',
          ';b;',
          ';c;$job',
          ';d;"quotedJob"',
          ';e;<ignore>',
          // Not a job: springId of another type isn't read.
          'INSERT_UPDATE Product;code[unique=true];springId',
          ';p;notAJob',
          '',
        ].join('\n'),
      ),
    ).toEqual(['bean rowJob "rowJob"', 'bean macroJob "$job" (macro)', 'bean quotedJob "quotedJob"', 'bean defaultJob "defaultJob"']);
    // A default that every row overrides is still a name (not checked).
    expect(values('INSERT_UPDATE ServicelayerJob;code[unique=true];springId[default=defaultJob]\n;a;rowJob\n')).toEqual(['bean rowJob "rowJob"', 'bean defaultJob "defaultJob" (unused)']);
  });

  it('reads the cron expressions of Trigger headers, and a header whose type is unknown by the column', () => {
    expect(values('INSERT_UPDATE Trigger;cronJob(code)[unique=true];cronExpression\n;job;0 0 2 * * ?\n')).toEqual(['cron 0 0 2 * * ? "0 0 2 * * ?"']);
    expect(values('INSERT_UPDATE MyOwnJob;code[unique=true];springId\n;a;someJob\n')).toEqual(['bean someJob "someJob"']);
  });
});

describe('the class and bean checks', () => {
  const context: ValidationContext = {
    types,
    platformInstalled: true,
    classExists: (name) => name === 'com.example.Known',
    classesNamed: (simple) => (simple === 'Moved' ? ['com.example.later.Moved'] : []),
    beanExists: (name) => name === 'knownJob',
  };
  const problems = (text: string, ctx = context) =>
    validateImpex(parseImpex(text), ctx)
      .filter((p) => p.code === 'unknown-class' || p.code === 'unknown-bean')
      .map((p) => `${p.severity} ${p.code} ${text.slice(p.span.start, p.span.end)}${p.data ? ` ${JSON.stringify(p.data)}` : ''}`);

  it('report a class that exists nowhere, with the classes of the same simple name', () => {
    expect(problems('INSERT_UPDATE Warranty;code[unique=true];years[translator=com.example.Known];name[translator=com.example.Moved]\n')).toEqual([
      'error unknown-class com.example.Moved {"replacements":["com.example.later.Moved"]}',
    ]);
  });

  it("report a job's bean the core context doesn't have, also a default", () => {
    expect(problems('INSERT_UPDATE ServicelayerJob;code[unique=true];springId[default=missingDefault]\n;a;knownJob\n;b;missingJob\n;c;\n')).toEqual([
      'error unknown-bean missingJob {"context":"core"}',
      'error unknown-bean missingDefault {"context":"core"}',
    ]);
    expect(problems('INSERT_UPDATE ServicelayerJob;code[unique=true];springId[default=missingDefault]\n;a;knownJob\n')).toEqual([]);
    // Removing a job whose bean is gone already.
    expect(problems('REMOVE ServicelayerJob;code[unique=true];springId\n;a;goneJob\n')).toEqual([]);
  });

  it('check nothing without what they need (the platform, the jars)', () => {
    const text = 'INSERT_UPDATE ServicelayerJob[processor=com.example.Missing];code[unique=true];springId\n;b;missingJob\n';
    expect(problems(text)).toHaveLength(2);
    expect(problems(text, { types, platformInstalled: false })).toEqual([]);
  });
});

describe('targets of classes, beans and cron expressions', () => {
  const at = (text: string, needle: string, inside = 1) => impexTargetAt(parseImpex(text), types, text.indexOf(needle) + inside);
  it('are found on the values', () => {
    const text = '$t=com.example.ViaMacro\nINSERT_UPDATE ServicelayerJob[processor=com.example.P];code[unique=true];springId[default=defaultJob];years[translator=$t]\n;a;rowJob\nINSERT_UPDATE Trigger;cronJob(code)[unique=true];cronExpression\n;a;"0 0 2 * * ?"\n';
    expect(at(text, 'com.example.P')).toEqual({ kind: 'class', className: 'com.example.P', span: expect.anything() });
    expect(at(text, 'defaultJob')).toMatchObject({ kind: 'bean', name: 'defaultJob' });
    expect(at(text, 'rowJob')).toMatchObject({ kind: 'bean', name: 'rowJob' });
    expect(at(text, '0 0 2')).toMatchObject({ kind: 'cron', expression: '0 0 2 * * ?' });
    // A class given by a macro: the macro is the target there.
    expect(at(text, '$t]')).toMatchObject({ kind: 'macro', name: 't' });
  });
});
