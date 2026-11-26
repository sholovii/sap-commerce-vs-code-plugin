// Runs the business process checks on HYBRIS_SMOKE_PROJECT (or the shop fixture): every process
// file in the resources of a loaded extension, custom and SAP's apart (SAP's as a false-positive
// check). Action beans resolve in the core context. SAMPLES=n samples per kind.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { buildSpringIndex, checkProcess, discoverProject, findLayoutsInFolder, isProcessDefinition, LineIndex, parseProcessXml, processLoading, readText } from '../src';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));
const SAMPLES = Number(process.env.SAMPLES ?? 3);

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

describe(`Business process checks on ${project}`, () => {
  it('summarizes the problems', () => {
    for (const layout of findLayoutsInFolder(project)) {
      const model = discoverProject(layout);
      const spring = buildSpringIndex(model);
      const beanExists = layout.platformDir ? (name: string) => Boolean(spring.resolve('core', name)) : undefined;
      const lines = ['', `Business process checks on ${layout.hybrisDir}`];
      for (const area of ['custom', 'sap'] as const) {
        const extensions = model.extensions.filter((e) => (e.area === 'custom' || e.area === 'other') === (area === 'custom'));
        const started = performance.now();
        let files = 0;
        let nodes = 0;
        const byCode = new Map<string, string[]>();
        for (const extension of extensions) {
          for (const file of xmlFiles(path.join(extension.dir, 'resources'))) {
            const text = readText(file);
            if (!isProcessDefinition(text)) continue;
            const definition = parseProcessXml(text);
            if (!definition) continue;
            files++;
            nodes += definition.nodes.length;
            const lineIndex = new LineIndex(text);
            const loaded = layout.platformDir ? processLoading(model, spring, file) : undefined;
            for (const p of checkProcess(definition, { ...(beanExists ? { beanExists } : {}), ...(loaded ? { loaded } : {}) })) {
              const key = `${p.severity} ${p.code}`;
              const at = `${path.relative(layout.hybrisDir, file)}:${lineIndex.positionAt(p.start).line + 1}: ${p.message}`;
              byCode.set(key, [...(byCode.get(key) ?? []), at]);
            }
          }
        }
        const total = [...byCode.values()].reduce((n, l) => n + l.length, 0);
        lines.push(`  ${area}: ${files} files, ${nodes} nodes, ${total} problems in ${Math.round(performance.now() - started)} ms`);
        for (const [key, list] of [...byCode].sort((a, b) => b[1].length - a[1].length)) {
          lines.push(`    ${list.length} × ${key}`, ...list.slice(0, SAMPLES).map((s) => `        ${s}`));
        }
      }
      console.log(lines.join('\n') + '\n');
    }
  });
});
