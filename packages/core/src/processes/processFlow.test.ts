import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { xmlSyntaxError } from '../xml';
import { flatten, layoutProcess, overlaps, type FlowLayout } from './processFlow';
import { escapeXml, processPicture, renderProcessSvg } from './processFlowSvg';
import { parseProcessXml } from './processXml';

const FIXTURE = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/custom/shop/shopcore/resources/shopcore/processes');
const CLAIM = readFileSync(path.join(FIXTURE, 'warranty-claim-process.xml'), 'utf8');
const WARRANTY = readFileSync(path.join(FIXTURE, 'warranty-process.xml'), 'utf8');

const process = (body: string, attributes = 'start="a"') =>
  `<?xml version="1.0"?>\n<process xmlns="http://www.hybris.de/xsd/processdefinition" name="p" ${attributes}>\n${body}\n</process>\n`;

const layout = (text: string) => layoutProcess(parseProcessXml(text)!);
const node = (l: FlowLayout, id: string) => l.nodes.find((n) => n.id === id)!;

/** The invariants every picture keeps. */
function expectSound(l: FlowLayout): void {
  for (const n of l.nodes) {
    expect(n.width, n.id).toBeGreaterThan(0);
    expect(n.x - n.width / 2, n.id).toBeGreaterThanOrEqual(0);
    expect(n.y - n.height / 2, n.id).toBeGreaterThanOrEqual(0);
    expect(n.x + n.width / 2, n.id).toBeLessThanOrEqual(l.width);
    expect(n.y + n.height / 2, n.id).toBeLessThanOrEqual(l.height);
  }
  for (let i = 0; i < l.nodes.length; i++) {
    for (let j = i + 1; j < l.nodes.length; j++) expect(overlaps(l.nodes[i]!, l.nodes[j]!), `${l.nodes[i]!.id} / ${l.nodes[j]!.id}`).toBe(false);
  }
  for (const e of l.edges) {
    const from = l.nodes[e.from]!;
    const to = l.nodes[e.to]!;
    expect(e.points.length, `${from.id} → ${to.id}`).toBeGreaterThanOrEqual(2);
    // With the flow means downwards; only broken cycles (and edges from the unreachable rows) go up.
    if (!e.back) expect(to.y, `${from.id} → ${to.id}`).toBeGreaterThan(from.y);
    else if (e.from !== e.to) expect(to.y <= from.y || !from.reached, `${from.id} → ${to.id}`).toBe(true);
    // No edge runs through a box it doesn't join.
    for (const other of l.nodes) {
      if (other.index === e.from || other.index === e.to) continue;
      const inside = flatten(e.points).some((p) => Math.abs(p.x - other.x) < other.width / 2 - 2 && Math.abs(p.y - other.y) < other.height / 2 - 2);
      expect(inside, `${from.id} → ${to.id} through ${other.id}`).toBe(false);
    }
  }
  const labels = l.edges.flatMap((e) => (e.labelBox ? [e.labelBox] : []));
  for (const [i, label] of labels.entries()) {
    expect(label.x - label.width / 2).toBeGreaterThanOrEqual(0);
    expect(label.x + label.width / 2).toBeLessThanOrEqual(l.width);
    expect(l.nodes.some((n) => overlaps(label, n))).toBe(false);
    for (const other of labels.slice(i + 1)) expect(overlaps(label, other)).toBe(false);
  }
}

describe('process flow layout', () => {
  it('places every node of the fixture, each kind, with what it shows', () => {
    const l = layout(CLAIM);
    expectSound(l);
    expect(l.nodes.map((n) => `${n.kind}:${n.id}${n.detail ? ` (${n.detail})` : ''}`)).toEqual([
      'action:checkClaim (checkWarrantyAction)',
      'wait:waitForDocuments (case: claimDocuments)',
      'split:splitChecks',
      'action:checkStock (sendWarrantyReminderAction)',
      'notify:notifyService (customerservicegroup)',
      'join:joinChecks',
      'scriptAction:approveClaim (javascript)',
      'action:archiveClaim (sendWarrantyReminderAction)',
      'end:approved (SUCCEEDED)',
      'end:rejected (FAILED)',
      'end:failed (ERROR)',
      'error:a node fails',
    ]);
    expect(l.nodes.filter((n) => n.start).map((n) => n.id)).toEqual(['checkClaim']);
    expect(l.edges.map((e) => `${l.nodes[e.from]!.id} -${e.label ?? e.kind}-> ${l.nodes[e.to]!.id}`)).toEqual([
      'checkClaim -OK-> splitChecks',
      'checkClaim -NOK-> rejected',
      'checkClaim -WAIT-> waitForDocuments',
      'waitForDocuments -received-> checkClaim',
      'waitForDocuments -withdrawn-> rejected',
      'waitForDocuments -timeout P14D-> rejected',
      'splitChecks -targetNode-> checkStock',
      'splitChecks -targetNode-> notifyService',
      'checkStock -OK-> joinChecks',
      'notifyService -then-> joinChecks',
      'joinChecks -then-> approveClaim',
      'approveClaim -OK-> approved',
      'archiveClaim -OK-> approved',
      'a node fails -error-> failed',
    ]);
    expect(node(l, 'rejected').notes).toEqual(['Claim rejected.']);
  });

  it('breaks the loop back: the wait goes back up to the action', () => {
    const l = layout(CLAIM);
    const loop = l.edges.find((e) => e.label === 'received')!;
    expect(loop.back).toBe(true);
    expect(node(l, 'checkClaim').y).toBeLessThan(node(l, 'waitForDocuments').y);
    expect(l.edges.filter((e) => e.back).map((e) => e.label)).toEqual(['received', 'OK']);
  });

  it('puts a split above its branches and the join under them', () => {
    const l = layout(CLAIM);
    expect(node(l, 'checkStock').y).toBe(node(l, 'notifyService').y);
    expect(node(l, 'splitChecks').y).toBeLessThan(node(l, 'checkStock').y);
    expect(node(l, 'joinChecks').y).toBeGreaterThan(node(l, 'checkStock').y);
  });

  it('greys what nothing leads to, in rows of its own at the bottom, and keeps the onError node reached', () => {
    const l = layout(CLAIM);
    expect(l.nodes.filter((n) => !n.reached).map((n) => n.id)).toEqual(['archiveClaim']);
    expect(l.unreachedCaption).toBeDefined();
    const lowest = Math.max(...l.nodes.filter((n) => n.reached).map((n) => n.y + n.height / 2));
    expect(node(l, 'archiveClaim').y - node(l, 'archiveClaim').height / 2).toBeGreaterThan(lowest);
    // The onError entry stands right above its node.
    expect(node(l, 'a node fails').y).toBeLessThan(node(l, 'failed').y);
    expect(node(l, 'failed').reached).toBe(true);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(layout(CLAIM))).toBe(JSON.stringify(layout(CLAIM)));
    expect(processPicture(CLAIM)).toEqual(processPicture(CLAIM));
  });

  it('draws what it can without a start node, and an unknown name as a box of its own', () => {
    const noStart = layout(process('<action id="a" bean="x"><transition name="OK" to="b"/></action><end id="b"/>', ''));
    expectSound(noStart);
    expect(noStart.nodes.map((n) => [n.id, n.start, n.reached])).toEqual([
      ['a', false, true],
      ['b', false, true],
    ]);
    const unknown = layout(process('<action id="a" bean="x"><transition name="OK" to="gone"/><transition name="NOK" to="gone"/></action>', 'start="nowhere"'));
    expectSound(unknown);
    expect(unknown.nodes.map((n) => `${n.kind}:${n.id}:${n.reached}`)).toEqual(['action:a:false', 'missing:nowhere:true', 'missing:gone:false']);
    // A click on a missing node goes to the first name of it.
    const text = process('<action id="a" bean="x"><transition name="OK" to="gone"/></action>');
    const missing = node(layout(text), 'gone');
    expect(text.slice(missing.span.start, missing.span.end)).toBe('gone');
  });

  it('copes with a self loop, an empty process and a cycle with no way in', () => {
    const self = layout(process('<wait id="a" then="a"><event>e</event></wait>'));
    expectSound(self);
    expect(self.edges[0]!.points).toHaveLength(4);
    expectSound(layout(process('')));
    const ring = layout(process('<action id="a" bean="x"><transition name="OK" to="b"/></action><action id="b" bean="x"><transition name="OK" to="c"/></action><action id="c" bean="x"><transition name="OK" to="b"/></action>', 'start="a"'));
    expectSound(ring);
    expect(ring.edges.filter((e) => e.back)).toHaveLength(1);
  });

  it('keeps a long main path in one column and the ends beside it', () => {
    const steps = Array.from({ length: 12 }, (_, i) => `<action id="s${i}" bean="b${i}"><transition name="OK" to="${i === 11 ? 'done' : `s${i + 1}`}"/><transition name="NOK" to="s${i}-failed"/></action><end id="s${i}-failed" state="ERROR"/>`);
    const l = layout(process(`${steps.join('')}<end id="done" state="SUCCEEDED"/>`, 'start="s0"'));
    expectSound(l);
    const xs = Array.from({ length: 12 }, (_, i) => node(l, `s${i}`).x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(60);
    expect(l.height).toBeGreaterThan(l.width * 2);
  });

  it('lays out a process of 200 nodes', () => {
    const body = Array.from({ length: 200 }, (_, i) => `<action id="n${i}" bean="b"><transition name="OK" to="n${(i + 1) % 200}"/><transition name="NOK" to="n${(i * 7 + 3) % 200}"/></action>`).join('');
    const started = performance.now();
    const l = layout(process(body, 'start="n0"'));
    expect(performance.now() - started).toBeLessThan(5000);
    for (let i = 0; i < l.nodes.length; i++) for (let j = i + 1; j < l.nodes.length; j++) expect(overlaps(l.nodes[i]!, l.nodes[j]!)).toBe(false);
  });
});

describe('process flow picture', () => {
  it('escapes every text of the file', () => {
    const evil = `&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;`;
    const text = process(`<action id="${evil}" bean="&lt;img src=x onerror=alert(2)&gt;"><transition name="&lt;/text&gt;&lt;script&gt;" to="${evil}"/></action><end id="e">&lt;b&gt;bye&lt;/b&gt;</end>`, `start="${evil}"`);
    const picture = processPicture(text);
    expect(picture.state).toBe('flow');
    const svg = (picture as { svg: string }).svg;
    expect(svg).not.toMatch(/<script|<img|<b>|<\/text><script/);
    expect(svg).toContain('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(svg).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(svg).toContain('&lt;b&gt;bye&lt;/b&gt;');
    // Only our own elements and attributes: no event handlers, no style attributes, no links out.
    // Every < left is one of ours (texts are escaped), with only our attributes: no event
    // handlers, no style attributes, no links out.
    const allowed = new Set(['xmlns', 'class', 'width', 'height', 'viewBox', 'id', 'refX', 'refY', 'markerWidth', 'markerHeight', 'orient', 'd', 'marker-end', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'points', 'data-node', 'tabindex', 'role', 'aria-label']);
    const tags = svg.match(/<[^>]*>/g)!;
    expect(new Set(tags.map((t) => /^<\/?([\w-]+)/.exec(t)![1]))).toEqual(new Set(['svg', 'defs', 'marker', 'path', 'line', 'text', 'circle', 'g', 'rect', 'title']));
    for (const tag of tags) for (const [, name] of tag.matchAll(/\s([\w:-]+)="[^"]*"/g)) expect(allowed.has(name!), name).toBe(true);
    expect(svg).not.toMatch(/url\((?!#pf-arrow)/);
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });

  it('tells node kinds apart by a label and a shape, not by colour alone', () => {
    const svg = renderProcessSvg(layout(CLAIM));
    for (const label of ['START · ACTION', 'WAIT', 'SPLIT', 'JOIN', 'NOTIFY', 'SCRIPT ACTION', 'END', 'ON ERROR']) expect(svg).toContain(`>${label}<`);
    expect(svg).toContain('<polygon class="pf-box"');
    expect(svg).toContain('class="pf-bar"');
    expect(svg).toMatch(/class="pf-edge pf-edge-error pf-dashed"/);
    expect(svg).toMatch(/class="pf-node pf-action pf-unreached" data-node="7"/);
    expect(svg).toContain('Nothing leads here from the start node');
    expect(svg).toContain('class="pf-start-mark"');
    expect(svg).not.toContain('<style>');
    expect(renderProcessSvg(layout(WARRANTY), { standalone: true })).toContain('<style>');
  });

  it("isn't drawn while the XML doesn't parse, nor for a file that's no process", () => {
    const broken = processPicture(WARRANTY.replace('<transition name="OK" to="success"/>', '<transition name="OK" to="success"'));
    expect(broken).toMatchObject({ state: 'broken', message: 'A start tag is cut short, or an attribute has no quotes' });
    expect(processPicture('<beans/>')).toMatchObject({ state: 'none' });
  });
});

describe('XML syntax errors', () => {
  it('are found where the text stops being well-formed', () => {
    expect(xmlSyntaxError(WARRANTY)).toBeUndefined();
    expect(xmlSyntaxError(CLAIM)).toBeUndefined();
    expect(xmlSyntaxError('<a><b></a>')).toEqual({ message: '</a> closes <b>', offset: 6 });
    expect(xmlSyntaxError('<a x=1/>')?.message).toBe('A start tag is cut short, or an attribute has no quotes');
    expect(xmlSyntaxError('<a>')).toEqual({ message: "<a> isn't closed", offset: 0 });
    expect(xmlSyntaxError('<a/><b/>')?.message).toBe('A second root element');
    expect(xmlSyntaxError('<a><!-- x </a>')?.message).toBe("A comment isn't closed");
    expect(xmlSyntaxError('<a x="1 > 2"><![CDATA[ <b> ]]><?pi x?></a>')).toBeUndefined();
    expect(xmlSyntaxError('')?.message).toBe('No root element');
  });
});
