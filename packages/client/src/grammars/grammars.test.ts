import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { scopesOf, tokenize } from './tokenize';

const shopcore = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop/shopcore/resources');
const read = (file: string) => readFileSync(path.join(shopcore, file), 'utf8');
const last = (scopes: string[] | undefined) => scopes?.at(-1);

describe('ImpEx grammar', async () => {
  const essential = await tokenize('source.impex', read('shopcore/import/essentialdata-warranties.impex'));
  const sample = await tokenize('source.impex', read('shopcore/import/sampledata-products.impex'));

  it('highlights comments and BeanShell lines', () => {
    expect(last(scopesOf(essential, '# Warranties shipped with every installation.'))).toBe('comment.line.number-sign.impex');
    expect(last(scopesOf(sample, '#%'))).toBe('punctuation.definition.directive.impex');
    expect(last(scopesOf(sample, 'impex.setLocale(Locale.ENGLISH);'))).toBe('meta.embedded.line.script.impex');
  });

  it('highlights macro definitions and uses', () => {
    expect(last(scopesOf(essential, '$productCatalog'))).toBe('variable.other.definition.macro.impex');
    expect(last(scopesOf(essential, '$config-shop.default.language'))).toBe('support.variable.config.impex');
    expect(last(scopesOf(essential, '$catalogVersion', 1))).toBe('variable.other.macro.impex');
  });

  it('highlights headers: mode, type, attributes and modifiers', () => {
    expect(last(scopesOf(essential, 'INSERT_UPDATE'))).toBe('keyword.other.mode.impex');
    expect(last(scopesOf(essential, 'Warranty'))).toBe('entity.name.type.impex');
    expect(last(scopesOf(essential, 'code'))).toBe('variable.other.property.impex');
    expect(last(scopesOf(essential, 'unique'))).toBe('entity.other.attribute-name.modifier.impex');
    expect(last(scopesOf(essential, 'true'))).toBe('constant.language.boolean.impex');
    expect(last(scopesOf(essential, 'REMOVE'))).toBe('keyword.other.mode.impex');
    expect(last(scopesOf(sample, 'append'))).toBe('string.unquoted.modifier-value.impex');
  });

  it('keeps quoted values together, including across lines', () => {
    const quoted = essential.filter((t) => t.scopes.includes('string.quoted.double.impex')).map((t) => t.text);
    expect(quoted.join('')).toContain('Extended warranty; covers accidents');
    expect(quoted.join('')).toContain('on the next line');
  });

  it('highlights the user rights section', () => {
    expect(last(scopesOf(sample, '$START_USERRIGHTS'))).toBe('keyword.control.userrights.begin.impex');
    expect(last(scopesOf(sample, '$END_USERRIGHTS'))).toBe('keyword.control.userrights.end.impex');
    expect(last(scopesOf(sample, '+'))).toBe('constant.language.permission.impex');
  });
});

describe('FlexibleSearch grammar', async () => {
  const tokens = await tokenize('source.flexiblesearch', read('queries/warranties-by-type.fxs'));

  it('highlights keywords, types, aliases and attributes', () => {
    expect(last(scopesOf(tokens, 'SELECT'))).toBe('keyword.other.flexiblesearch');
    expect(last(scopesOf(tokens, 'JOIN'))).toBe('keyword.other.flexiblesearch');
    expect(last(scopesOf(tokens, 'Warranty'))).toBe('entity.name.type.flexiblesearch');
    expect(last(scopesOf(tokens, 'w'))).toBe('variable.other.alias.flexiblesearch');
    expect(last(scopesOf(tokens, 'code'))).toBe('variable.other.property.flexiblesearch');
    expect(last(scopesOf(tokens, 'en'))).toBe('constant.language.locale.flexiblesearch');
    expect(last(scopesOf(tokens, '?type'))).toBe('variable.parameter.flexiblesearch');
  });

  it('closes braces correctly around nested attribute references', async () => {
    const nested = await tokenize('source.flexiblesearch', "SELECT {p:pk} FROM {Product AS p} WHERE {p:code} IN ({{ SELECT {code} FROM {X} }}) AND {p:name} = 'it''s'");
    expect(last(scopesOf(nested, 'AND'))).toBe('keyword.other.flexiblesearch');
    expect(nested.find((t) => t.text === 'it')?.scopes).toContain('string.quoted.single.flexiblesearch');
    expect(last(scopesOf(nested, "''"))).toBe('constant.character.escape.flexiblesearch');
  });
});

describe('Polyglot Query grammar', async () => {
  const tokens = await tokenize('source.polyglotquery', read('queries/warranty-by-code.pgq'));

  it('highlights GET and its type, attributes, languages, parameters and keywords', () => {
    expect(last(scopesOf(tokens, 'GET'))).toBe('keyword.other.polyglotquery');
    expect(last(scopesOf(tokens, 'Warranty'))).toBe('entity.name.type.polyglotquery');
    expect(last(scopesOf(tokens, 'code'))).toBe('variable.other.property.polyglotquery');
    expect(last(scopesOf(tokens, 'en'))).toBe('constant.language.locale.polyglotquery');
    expect(last(scopesOf(tokens, '?code'))).toBe('variable.parameter.polyglotquery');
    expect(last(scopesOf(tokens, 'ORDER'))).toBe('keyword.other.polyglotquery');
  });
});
