import { describe, expect, it, vi } from 'vitest';

vi.mock('vscode', () => ({}));
const { isPageMessage, pageHtml, PAGE_SCRIPT_FOR_TESTS } = await import('./processFlow');

describe('the process flow page', () => {
  const html = pageHtml('bm9uY2U=');

  it('allows nothing but its own style sheet and script, by nonce', () => {
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)![1];
    expect(csp).toBe("default-src 'none'; style-src 'nonce-bm9uY2U='; script-src 'nonce-bm9uY2U='");
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script nonce="bm9uY2U=">']);
    expect(html.match(/<style\b[^>]*>/g)).toEqual(['<style nonce="bm9uY2U=">']);
    // Nothing from anywhere: no links, no sources, no inline style attributes or handlers.
    expect(html).not.toMatch(/\b(src|href)=|https?:\/\/(?!www\.w3\.org)|\sstyle=|\son\w+=/);
  });

  it('has a script that compiles and sends only what the extension takes', () => {
    expect(() => new Function(PAGE_SCRIPT_FOR_TESTS)).not.toThrow();
    const sent = [...PAGE_SCRIPT_FOR_TESTS.matchAll(/postMessage\((\{[^)]*\})\)/g)].map((m) => m[1]);
    expect(sent).toEqual(["{ type: 'reveal', node: index }", "{ type: 'ready' }"]);
    // Zoom by the wheel, pan by dragging, a button to fit.
    expect(PAGE_SCRIPT_FOR_TESTS).toContain("addEventListener('wheel'");
    expect(PAGE_SCRIPT_FOR_TESTS).toContain("addEventListener('pointermove'");
    expect(html).toContain('<button id="fit"');
  });

  it('takes only the messages the page sends', () => {
    expect(isPageMessage({ type: 'ready' })).toBe(true);
    expect(isPageMessage({ type: 'reveal', node: 3 })).toBe(true);
    for (const message of [null, 'reveal', { type: 'reveal', node: '3' }, { type: 'reveal', node: -1 }, { type: 'reveal', node: 1.5 }, { type: 'open', uri: 'file:///etc/passwd' }]) {
      expect(isPageMessage(message), JSON.stringify(message)).toBe(false);
    }
  });
});
