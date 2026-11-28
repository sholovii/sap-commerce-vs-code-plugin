// The hints on values where a ?parameter could stand, over the protocol: a value joined into a
// query in a Java and a Groovy string (on by default), a literal compared with an attribute in
// Java (off by default, on through its setting; never in Groovy), and nothing in a query file.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CodeActionRequest, DidChangeConfigurationNotification, type CodeAction, type Diagnostic, type Range } from 'vscode-languageserver';
import { startServer, type TestServer } from './serverHarness';

const covered = (text: string, range: Range) => text.split('\n')[range.start.line]!.slice(range.start.character, range.end.character);
const shown = (text: string, diagnostics: Diagnostic[]) => diagnostics.map((d) => `${d.code} ${covered(text, d.range)}`);

const javaText = [
  'package com.example.shop.core.warranty.impl;',
  '',
  'class WarrantyValues {',
  '  String byCode(String code) { return "SELECT {pk} FROM {Warranty} WHERE {code} = \'" + code + "\'"; }',
  '  String byYears(int years) { return "SELECT {pk} FROM {Warranty} WHERE {years} > " + years + " ORDER BY {code}"; }',
  '  String fixed() { return "SELECT {pk} FROM {Warranty} WHERE {code} = \'W-1\' AND {years} > 2 AND {code} LIKE \'W-%\'"; }',
  '  String byParam() { return "SELECT {pk} FROM {Warranty} WHERE {code} = ?code"; }',
  '}',
  '',
].join('\n');

const groovyText = ['def code = "W-1"', 'def q = "SELECT {pk} FROM {Warranty} WHERE {code} = \'${code}\' AND {code} <> \'W-2\'"', ''].join('\n');

let server: TestServer;

describe('values where a ?parameter could stand', () => {
  beforeAll(async () => {
    server = await startServer();
    await server.settled();
  });
  afterAll(() => server.stop());

  const literalValue = async (value: string) => {
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { flexibleSearch: { literalValue: value } } } } });
  };

  it('hints a value joined into a Java query, and a literal only with its setting on', async () => {
    const java = await server.open('bin/custom/shop/shopcore/src/com/example/shop/core/warranty/impl/WarrantyValues.java', { text: javaText });
    const problems = await server.diagnostics(java.uri, (d) => d.length === 2);
    expect(shown(javaText, problems)).toEqual(['joined-value code', 'joined-value years']);
    expect(problems[0]!.message).toMatch(/^"code" is joined into the query text: .*a value from outside can change the query/);
    expect(problems.every((p) => p.severity === 4)).toBe(true);
    // The check's own fixes: turn it off, change its severity.
    const actions = (await server.client.sendRequest(CodeActionRequest.type, { textDocument: java.textDocument, range: problems[0]!.range, context: { diagnostics: [problems[0]!] } })) as CodeAction[];
    expect(actions.map((a) => a.title)).toEqual(['Turn off this check (hybris.checks.flexibleSearch.joinedValue)', "Change this check's severity…"]);

    await literalValue('hint');
    const withLiterals = await server.diagnostics(java.uri, (d) => d.length === 3);
    // Not the number, not the LIKE pattern.
    expect(shown(javaText, withLiterals)).toEqual(['joined-value code', 'joined-value years', "literal-value 'W-1'"]);
    await literalValue('default');
    expect(shown(javaText, await server.diagnostics(java.uri, (d) => d.length === 2))).toEqual(['joined-value code', 'joined-value years']);
    await java.close();
  });

  it('hints a value joined into a Groovy query, never a literal', async () => {
    await literalValue('hint');
    const groovy = await server.open('bin/custom/shop/shopcore/resources/scripts/values.groovy', { text: groovyText });
    const problems = await server.diagnostics(groovy.uri, (d) => d.length > 0);
    expect(shown(groovyText, problems)).toEqual(['joined-value ${code}']);
    await groovy.close();
    await literalValue('default');
  });

  it('reports nothing of the sort in a query file', async () => {
    await literalValue('hint');
    const fxs = await server.open('bin/custom/shop/shopcore/resources/queries/values.fxs', { text: "SELECT {pk} FROM {Warranty} WHERE {code} = 'W-1' AND {years} > 2\n" });
    await server.settled();
    expect(await server.diagnostics(fxs.uri, (d) => d.length === 0)).toEqual([]);
    await fxs.close();
    await literalValue('default');
  });
});
