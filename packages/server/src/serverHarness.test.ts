// The harness itself: stopping the server while something is still under way must leave nothing
// behind. An unhandled rejection after a test's server has stopped fails the whole test run.
import { describe, expect, it } from 'vitest';
import { startServer } from './serverHarness';

const spring = 'bin/custom/shop/shopcore/resources/shopcore-spring.xml';

/** Runs `work` and gives the unhandled rejections of the process meanwhile and shortly after. */
async function unhandledDuring(work: () => Promise<void>): Promise<string[]> {
  const unhandled: string[] = [];
  const listener = (reason: unknown) => void unhandled.push(String(reason));
  process.on('unhandledRejection', listener);
  try {
    await work();
    // A rejection is reported once the event loop has turned.
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    process.off('unhandledRejection', listener);
  }
  return unhandled;
}

describe('stopping the server', () => {
  it('with requests still arriving: their answers are dropped, nothing is left unhandled', async () => {
    const unhandled = await unhandledDuring(async () => {
      for (let i = 0; i < 5; i++) {
        const server = await startServer();
        // A request every turn of the event loop while stop() runs: some are in the server's hands
        // when the streams close.
        let sending = true;
        const send = () => {
          if (!sending) return;
          try {
            void server.client.sendRequest('harness/flush').then(
              () => {},
              () => {},
            );
          } catch {
            sending = false; // The client's end is closed.
          }
          setImmediate(send);
        };
        send();
        await server.stop();
        sending = false;
      }
    });
    expect(unhandled).toEqual([]);
  });

  it('cancels every timer of an edit, so a settled() still running ends with it', async () => {
    const server = await startServer();
    const document = await server.open(spring);
    // The edit starts timers (the index, the properties the file reads); the server isn't idle until they are done.
    await document.change(`${document.text}\n`);
    await server.client.sendRequest('harness/flush').catch(() => {});
    let done = false;
    void server.settled().then(() => (done = true));
    const unhandled = await unhandledDuring(() => server.stop());
    expect(done).toBe(true);
    expect(unhandled).toEqual([]);
  });
});
