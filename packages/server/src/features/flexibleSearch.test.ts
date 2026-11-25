import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, fxsCompletionAt, fxsTargetAt, parseFlexibleSearch } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { toUri } from '../lsp';
import { Workspace } from '../workspace';
import { fxsCompletions, fxsDefinition, fxsDiagnostics, fxsFormatting, fxsHover, fxsReferences, placeIn, projectLanguages } from './flexibleSearch';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const [project] = new Workspace(findLayoutsInFolder(shop), undefined, 'test', () => undefined).projects;
project!.load();

const queries = path.join(hybris, 'bin/custom/shop/shopcore/resources/queries');
const fxs = path.join(queries, 'warranties-by-type.fxs');
const pgq = path.join(queries, 'warranty-by-code.pgq');
const where = (l: { uri: string; range: { start: { line: number; character: number } } }) =>
  `${path.relative(hybris, URI.parse(l.uri).fsPath)}:${l.range.start.line + 1}:${l.range.start.character + 1}`;

function open(file: string, needle: string, nth = 0) {
  const text = readFileSync(file, 'utf8');
  let offset = -1;
  for (let i = 0; i <= nth; i++) offset = text.indexOf(needle, offset + 1);
  if (offset < 0) throw new Error(`${needle} not in ${file}`);
  const doc = parseFlexibleSearch(text);
  return { doc, target: fxsTargetAt(doc, project!.types, offset + 1), uri: toUri(file) };
}

describe('FlexibleSearch in the server', () => {
  it('validates the fixture files', () => {
    expect(fxsDiagnostics(project!, parseFlexibleSearch(readFileSync(fxs, 'utf8')), 'flexibleSearch')).toEqual([]);
    expect(fxsDiagnostics(project!, parseFlexibleSearch(readFileSync(pgq, 'utf8')), 'polyglot')).toEqual([]);
  });

  it('reads the languages from lang.packs', () => {
    expect([...(projectLanguages(project!) ?? [])]).toEqual(['en', 'de']);
    const [diagnostic] = fxsDiagnostics(project!, parseFlexibleSearch('SELECT {name[fr]} FROM {Product}'), 'flexibleSearch');
    expect(diagnostic).toMatchObject({ code: 'unknown-language', severity: 2 });
  });

  it('goes to types, aliases and attributes', () => {
    const type = open(fxs, 'Warranty AS');
    expect(fxsDefinition(project!, type.target!, placeIn(type.doc, type.uri)).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:32:20']);
    const alias = open(fxs, 'w:code');
    expect(fxsDefinition(project!, alias.target!, placeIn(alias.doc, alias.uri)).map(where)).toEqual(['bin/custom/shop/shopcore/resources/queries/warranties-by-type.fxs:2:19']);
    const attribute = open(fxs, 'type}');
    expect(fxsDefinition(project!, attribute.target!, placeIn(attribute.doc, attribute.uri)).map(where)).toEqual(['bin/custom/shop/shopcore/resources/shopcore-items.xml:42:28']);
    const inherited = open(fxs, 'pk}');
    expect(fxsDefinition(project!, inherited.target!, placeIn(inherited.doc, inherited.uri)).map(where)).toEqual(['bin/platform/ext/core/resources/core-items.xml:37:27']);
  });

  it('finds the usages of an alias and of an attribute, ImpEx files included', () => {
    const alias = open(fxs, 'AS w');
    const aliasTarget = fxsTargetAt(alias.doc, project!.types, alias.doc.text.indexOf('AS w') + 3)!;
    expect(fxsReferences(project!, alias.doc, aliasTarget, placeIn(alias.doc, alias.uri), true).length).toBe(6);
    const code = open(fxs, 'p:code');
    const codeTarget = fxsTargetAt(code.doc, project!.types, code.doc.text.indexOf('p:code') + 3)!;
    expect(fxsReferences(project!, code.doc, codeTarget, placeIn(code.doc, code.uri), false).map(where)).toEqual(
      expect.arrayContaining(['bin/custom/shop/shopcore/resources/shopcore/import/sampledata-products.impex:7:27']),
    );
  });

  it('shows hovers for aliases and parameters', () => {
    const text = (needle: string) => {
      const at = open(fxs, needle);
      const contents = fxsHover(project!, at.target!)?.contents;
      return typeof contents === 'object' && 'value' in contents ? contents.value : '';
    };
    expect(text('w:code')).toMatch(/^\*\*w\*\*: alias of `Warranty`/);
    expect(text('?type')).toBe('**?type**: query parameter');
  });

  it('completes aliases with the separator the file uses, then their attributes', () => {
    const complete = (marked: string) => {
      const offset = marked.indexOf('|');
      const doc = parseFlexibleSearch(marked.replace('|', ''));
      return fxsCompletions(project!, doc, fxsCompletionAt(doc, project!.types, offset)!);
    };
    const aliases = complete('SELECT {w:code}, {|} FROM {Warranty AS w JOIN Product AS p ON {w:product} = {p:pk}}');
    expect(aliases.slice(0, 2).map((i) => [i.label, i.textEdit && 'newText' in i.textEdit ? i.textEdit.newText : ''])).toEqual([
      ['w', 'w:'],
      ['p', 'p:'],
    ]);
    expect(complete('SELECT {w.|} FROM {Warranty AS w}').map((i) => i.label)).toEqual(expect.arrayContaining(['code', 'years', 'product', 'pk']));
    expect(complete('SELECT {pk} FROM {Warranty AS w} WHERE {w.name[|]}').map((i) => i.label)).toEqual(['en', 'de']);
  });

  it('formats a whole file in one edit, and not at all when nothing changes', () => {
    const doc = parseFlexibleSearch('select {pk} from {Product}\n');
    expect(fxsFormatting(doc).map((e) => e.newText)).toEqual(['SELECT {pk}\nFROM {Product}\n']);
    expect(fxsFormatting(parseFlexibleSearch('SELECT {pk}\nFROM {Product}\n'))).toEqual([]);
  });
});
