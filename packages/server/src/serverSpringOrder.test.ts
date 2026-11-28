// The Spring check of definitions whose winner the load order decides, over the protocol: the
// fixture's shopextras replaces a bean of commercefacades, which it doesn't require.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CodeActionRequest, DidChangeConfigurationNotification, type CodeAction, type Diagnostic, type Range } from 'vscode-languageserver';
import { startServer, type TestServer } from './serverHarness';

const covered = (text: string, range: Range) => text.split('\n')[range.start.line]!.slice(range.start.character, range.end.character);
const ofOrder = (diagnostics: Diagnostic[]) => diagnostics.filter((d) => d.code === 'missing-dependency');

let server: TestServer;

describe('Spring definitions the load order decides', () => {
  beforeAll(async () => {
    server = await startServer();
    await server.settled();
  });
  afterAll(() => server.stop());

  const setting = async (value: string) => {
    await server.client.sendNotification(DidChangeConfigurationNotification.type, { settings: { hybris: { checks: { springXml: { missingDependency: value } } } } });
  };

  it('warns on the bean, follows edits and its setting', async () => {
    const spring = await server.open('bin/custom/autoloaded/shopextras/resources/shopextras-spring.xml');
    const original = spring.text;
    const problems = ofOrder(await server.diagnostics(spring.uri, (d) => ofOrder(d).length === 1));
    expect(problems.map((d) => `${d.severity} ${covered(original, d.range)} ${d.message}`)).toEqual([
      '2 productReviewPopulator This "productReviewPopulator" replaces the one in commercefacades only because shopextras happens to load later: shopextras doesn\'t require it (add it to extensioninfo.xml)',
    ]);
    const actions = (await server.client.sendRequest(CodeActionRequest.type, { textDocument: spring.textDocument, range: problems[0]!.range, context: { diagnostics: [problems[0]!] } })) as CodeAction[];
    expect(actions.map((a) => a.title)).toEqual(['Turn off this check (hybris.checks.springXml.missingDependency)', "Change this check's severity…"]);

    // Another name: nothing to replace.
    await spring.change(original.replace('id="productReviewPopulator"', 'id="extrasReviewPopulator"'));
    expect(ofOrder(await server.diagnostics(spring.uri, (d) => ofOrder(d).length === 0))).toEqual([]);
    await spring.change(original);
    expect(ofOrder(await server.diagnostics(spring.uri, (d) => ofOrder(d).length === 1))).toHaveLength(1);

    await setting('off');
    expect(ofOrder(await server.diagnostics(spring.uri, (d) => ofOrder(d).length === 0))).toEqual([]);
    await setting('default');
    expect(ofOrder(await server.diagnostics(spring.uri, (d) => ofOrder(d).length === 1))).toHaveLength(1);
    await spring.close();
  });
});
