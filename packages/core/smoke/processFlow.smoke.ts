// Lays out every process file of HYBRIS_SMOKE_PROJECT (or the shop fixture), the own extensions'
// and SAP's apart, and checks the picture: every node there, no two boxes overlapping, no edge
// through a box it doesn't join, no label on a box or another label, edges with the flow going
// down. Reports the sizes and the time of the largest, three passes each.
// PROCESS_FLOW_PICTURES=<folder> also writes each picture there as SVG, in custom/ and sap/ (never
// into the repository: pictures of a real project's processes stay on your machine).
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject, findLayoutsInFolder, flatten, isProcessDefinition, layoutProcess, overlaps, parseProcessXml, processPicture, readText, type FlowLayout } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const pictures = process.env.PROCESS_FLOW_PICTURES;

function xmlFiles(dir: string, found: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && !entry.name.startsWith('.')) xmlFiles(full, found);
    else if (entry.isFile() && entry.name.endsWith('.xml')) found.push(full);
  }
  return found;
}

/** What's wrong with a picture, as short descriptions. */
export function pictureProblems(layout: FlowLayout): string[] {
  const problems: string[] = [];
  const { nodes, edges } = layout;
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) if (overlaps(nodes[i]!, nodes[j]!)) problems.push(`boxes overlap: ${nodes[i]!.id} and ${nodes[j]!.id}`);
  }
  for (const edge of edges) {
    const flat = flatten(edge.points);
    for (const node of nodes) {
      if (node.index === edge.from || node.index === edge.to) continue;
      const inside = flat.some((p) => Math.abs(p.x - node.x) < node.width / 2 - 2 && Math.abs(p.y - node.y) < node.height / 2 - 2);
      if (inside) problems.push(`edge ${nodes[edge.from]!.id} → ${nodes[edge.to]!.id} runs through ${node.id}`);
    }
    if (!edge.back && edge.from !== edge.to && nodes[edge.to]!.y <= nodes[edge.from]!.y) problems.push(`edge ${nodes[edge.from]!.id} → ${nodes[edge.to]!.id} goes up`);
  }
  const labels = edges.flatMap((e) => (e.labelBox ? [e.labelBox] : []));
  for (let i = 0; i < labels.length; i++) {
    if (nodes.some((n) => overlaps(labels[i]!, n))) problems.push(`a label covers a box`);
    for (let j = i + 1; j < labels.length; j++) if (overlaps(labels[i]!, labels[j]!)) problems.push(`two labels overlap`);
  }
  return problems;
}

const range = (values: number[]) => (values.length ? `${Math.min(...values).toFixed(2)}–${Math.max(...values).toFixed(2)}` : '–');

describe(`Process flow pictures on ${project}`, () => {
  it('lays out every process file', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const lines = ['', `Process flow pictures on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (e.area === 'custom' || e.area === 'other') === (area === 'custom'));
        const found: { file: string; text: string; layout: FlowLayout; problems: string[] }[] = [];
        for (const extension of extensions) {
          for (const file of xmlFiles(path.join(extension.dir, 'resources'))) {
            const text = readText(file);
            if (!isProcessDefinition(text)) continue;
            const definition = parseProcessXml(text);
            if (!definition) continue;
            const flow = layoutProcess(definition);
            // Every node of the file is in the picture.
            const drawn = new Set(flow.nodes.filter((n) => n.kind !== 'missing' && n.kind !== 'error').map((n) => n.id));
            expect(definition.nodes.every((n) => drawn.has(n.id.value)), file).toBe(true);
            found.push({ file, text, layout: flow, problems: pictureProblems(flow) });
          }
        }
        if (!found.length) {
          lines.push(`  ${area}: no process files`);
          continue;
        }
        const largest = [...found].sort((a, b) => b.layout.nodes.length - a.layout.nodes.length || b.layout.edges.length - a.layout.edges.length)[0]!;
        const times: number[] = [];
        for (let pass = 0; pass < 3; pass++) {
          const started = performance.now();
          const picture = processPicture(largest.text);
          times.push(performance.now() - started);
          expect(picture.state).toBe('flow');
        }
        const allStarted = performance.now();
        for (const f of found) processPicture(f.text);
        const allMs = performance.now() - allStarted;
        const withProblems = found.filter((f) => f.problems.length);
        const sizes = found.map((f) => f.layout);
        lines.push(
          `  ${area}: ${found.length} files, ${sizes.reduce((s, l) => s + l.nodes.length, 0)} boxes, ${sizes.reduce((s, l) => s + l.edges.length, 0)} edges; all laid out and drawn in ${allMs.toFixed(0)} ms`,
          `    largest: ${largest.layout.nodes.length} boxes, ${largest.layout.edges.length} edges, ${largest.layout.layers} layers, ${largest.layout.width} × ${largest.layout.height} px, ${(processPicture(largest.text) as { svg: string }).svg.length} characters of SVG; laid out and drawn in ${range(times)} ms (3 passes)`,
          `    widest: ${Math.max(...sizes.map((l) => l.width))} px; tallest: ${Math.max(...sizes.map((l) => l.height))} px; wider than tall: ${sizes.filter((l) => l.width > l.height).length}`,
          `    pictures with problems: ${withProblems.length}`,
        );
        for (const f of withProblems.slice(0, 10)) lines.push(`      ${path.relative(layout.hybrisDir, f.file)}: ${f.problems.slice(0, 4).join('; ')}${f.problems.length > 4 ? ` (+${f.problems.length - 4})` : ''}`);
        if (pictures) {
          mkdirSync(path.join(pictures, area), { recursive: true });
          for (const f of found) {
            const picture = processPicture(f.text, { standalone: true });
            if (picture.state !== 'flow') continue;
            const name = path.relative(layout.hybrisDir, f.file).replace(/[\\/]/g, '__').replace(/\.xml$/, '.svg');
            writeFileSync(path.join(pictures, area, name), picture.svg);
          }
          lines.push(`    pictures written to ${path.join(pictures, area)}`);
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
