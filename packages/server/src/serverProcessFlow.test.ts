// The process flow picture over the protocol: from the text as edited, from disk when the file
// isn't open, while the XML doesn't parse, and for a file that's no process.
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { PROCESS_FLOW_REQUEST, type ProcessFlowAnswer } from './protocol';
import { HYBRIS_DIR, startServer, type TestServer } from './serverHarness';

const processes = 'bin/custom/shop/shopcore/resources/shopcore/processes';

let server: TestServer;

beforeAll(async () => {
  server = await startServer();
  await server.settled();
});

afterAll(() => server.stop());

const flow = (uri: string) => server.client.sendRequest(PROCESS_FLOW_REQUEST, { textDocument: { uri } });
const pictured = (answer: ProcessFlowAnswer) => {
  expect(answer.state).toBe('flow');
  return answer as ProcessFlowAnswer & { state: 'flow' };
};

describe('process flow over the protocol', () => {
  it('draws an open file, with where each box goes in the file', async () => {
    const document = await server.open(`${processes}/warranty-claim-process.xml`);
    const answer = pictured(await flow(document.uri));
    expect(answer.name).toBe('warranty-claim-process');
    expect(answer.svg).toMatch(/^<svg [^>]*width="\d+" height="\d+"/);
    expect(answer.width).toBeGreaterThan(200);
    expect(answer.nodes.map((n) => n.id)).toEqual([
      'checkClaim',
      'waitForDocuments',
      'splitChecks',
      'checkStock',
      'notifyService',
      'joinChecks',
      'approveClaim',
      'archiveClaim',
      'approved',
      'rejected',
      'failed',
      // The onError entry goes to the process's onError value.
      'failed',
    ]);
    expect(answer.nodes[1]!.range).toEqual({ start: document.at('id="waitForDocuments"', 0, 4), end: document.at('id="waitForDocuments"', 0, 4 + 'waitForDocuments'.length) });
    expect(answer.nodes[11]!.range.start).toEqual(document.at('onError="failed"', 0, 9));
    // Each box carries its index, which a click sends back.
    for (let i = 0; i < answer.nodes.length; i++) expect(answer.svg).toContain(`data-node="${i}"`);
    await document.close();
  });

  it('follows edits, keeps to the text as edited while the XML is broken, and reads a closed file from disk', async () => {
    const document = await server.open(`${processes}/warranty-process.xml`);
    await document.change(document.text.replace('id="sendReminder"', 'id="remind"').replace('then="sendReminder"', 'then="remind"'));
    expect(pictured(await flow(document.uri)).nodes.map((n) => n.id)).toContain('remind');
    await document.change(document.text.replace('<end id="success"', '<end id="success'));
    expect(await flow(document.uri)).toEqual({ state: 'broken', message: 'A start tag is cut short, or an attribute has no quotes', line: 20 });
    await document.close();
    expect(pictured(await flow(document.uri)).nodes.map((n) => n.id)).toContain('sendReminder');
  });

  it('says when a file is no process or not there', async () => {
    const spring = URI.file(path.join(HYBRIS_DIR, 'bin/custom/shop/shopcore/resources/shopcore-spring.xml')).toString();
    expect(await flow(spring)).toMatchObject({ state: 'none' });
    expect(await flow(URI.file(path.join(HYBRIS_DIR, 'nowhere.xml')).toString())).toEqual({ state: 'none', message: "The file can't be read." });
  });

  it('escapes what the file says, and a missing node goes to its name', async () => {
    const text = `<process xmlns="http://www.hybris.de/xsd/processdefinition" name="&lt;script&gt;" start="a">
  <action id="a" bean="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"><transition name="OK" to="gone"/></action>
</process>`;
    const document = await server.open(`${processes}/evil-process.xml`, { text, languageId: 'hybris-process-xml' });
    const answer = pictured(await flow(document.uri));
    expect(answer.svg).not.toContain('<script');
    expect(answer.svg).toContain('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(answer.nodes[1]).toEqual({ id: 'gone', range: { start: document.at('"gone"', 0, 1), end: document.at('"gone"', 0, 5) } });
    await document.close();
  });
});
