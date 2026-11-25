// Smoke report for a real project: `npm run smoke`.
// Uses HYBRIS_SMOKE_PROJECT, or the shop fixture when it isn't set.
// Chunk 0.3 replaces the file counting below with real extension discovery.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLayouts, type HybrisLayout } from '../src';

const FIXTURE = path.resolve(import.meta.dirname, '../../../fixtures/shop');
const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? FIXTURE);

const HYBRIS_DIR_CANDIDATES = ['hybris', path.join('core-customize', 'hybris'), '.'];
const MARKERS = [path.join('bin', 'platform', 'project.properties'), path.join('config', 'localextensions.xml')];
const SKIPPED_DIRS = new Set(['node_modules', '.git', '.idea', '.gradle', 'classes', 'testclasses', 'eclipsebin', 'apache-ant', 'tomcat']);
const AREAS = ['platform', 'modules', 'custom', 'other'] as const;
type Area = (typeof AREAS)[number];

interface Inventory {
  extensions: Record<Area, number>;
  itemsXml: number;
  beansXml: number;
  springXml: number;
  impex: number;
  customJava: number;
  ms: number;
}

describe(`smoke report for ${project}`, () => {
  it('finds the installation and counts its extensions and files', () => {
    const layouts = detectLayouts(findMarkers(project));
    expect(layouts.length, 'no SAP Commerce installation found').toBeGreaterThan(0);

    for (const layout of layouts) {
      const inventory = takeInventory(layout);
      console.log(report(layout, inventory));
      expect(total(inventory.extensions), 'no extensioninfo.xml found').toBeGreaterThan(0);

      if (project === FIXTURE) {
        expect(inventory.extensions).toEqual({ platform: 2, modules: 3, custom: 4, other: 0 });
        expect([inventory.itemsXml, inventory.beansXml, inventory.springXml, inventory.impex]).toEqual([6, 2, 8, 2]);
      }
    }
  });
});

function findMarkers(root: string): string[] {
  return HYBRIS_DIR_CANDIDATES.flatMap((dir) => MARKERS.map((marker) => path.join(root, dir, marker))).filter((file) =>
    existsSync(file),
  );
}

function takeInventory(layout: HybrisLayout): Inventory {
  const started = performance.now();
  const inventory: Inventory = {
    extensions: { platform: 0, modules: 0, custom: 0, other: 0 },
    itemsXml: 0,
    beansXml: 0,
    springXml: 0,
    impex: 0,
    customJava: 0,
    ms: 0,
  };
  walk(layout.binDir, (file) => {
    const name = path.basename(file);
    if (name === 'extensioninfo.xml') inventory.extensions[areaOf(layout, file)]++;
    else if (name.endsWith('-items.xml')) inventory.itemsXml++;
    else if (name.endsWith('-beans.xml')) inventory.beansXml++;
    else if (name.endsWith('-spring.xml') || name.endsWith('-web-app-config.xml')) inventory.springXml++;
    else if (name.endsWith('.impex')) inventory.impex++;
    else if (name.endsWith('.java') && file.startsWith(layout.customDir + path.sep)) inventory.customJava++;
  });
  inventory.ms = Math.round(performance.now() - started);
  return inventory;
}

function areaOf(layout: HybrisLayout, file: string): Area {
  const relative = path.relative(layout.binDir, file).split(path.sep);
  if (relative[0] === 'platform' && relative[1] === 'ext') return 'platform';
  if (relative[0] === 'modules') return 'modules';
  if (relative[0] === 'custom') return 'custom';
  return 'other';
}

function walk(dir: string, visit: (file: string) => void): void {
  const pending = [dir];
  for (let current = pending.pop(); current !== undefined; current = pending.pop()) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name)) pending.push(full);
      } else if (entry.isFile()) {
        visit(full);
      }
    }
  }
}

function total(counts: Record<Area, number>): number {
  return AREAS.reduce((sum, area) => sum + counts[area], 0);
}

function report(layout: HybrisLayout, inventory: Inventory): string {
  const e = inventory.extensions;
  return [
    '',
    `SAP Commerce at ${layout.hybrisDir}`,
    `  platform:          ${layout.platformDir ? 'installed' : 'not installed'}`,
    `  localextensions:   ${layout.localExtensionsFile ? 'found' : 'missing'}`,
    `  extensions:        ${total(e)} (platform ${e.platform}, modules ${e.modules}, custom ${e.custom}, other ${e.other})`,
    `  *-items.xml:       ${inventory.itemsXml}`,
    `  *-beans.xml:       ${inventory.beansXml}`,
    `  Spring XML:        ${inventory.springXml}`,
    `  ImpEx:             ${inventory.impex}`,
    `  Java in custom:    ${inventory.customJava}`,
    `  scan took:         ${inventory.ms} ms`,
    '',
  ].join('\n');
}
