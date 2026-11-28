import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { propertiesDiagnosticsByFile } from './features/properties';
import { Workspace, type ProjectState } from './workspace';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

function loaded(): ProjectState {
  const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
  project.load();
  return project;
}

describe('where properties are read', () => {
  it('gives the check the same uses and problems from its own files alone as from every file read', async () => {
    const whole = loaded();
    await whole.propertyUses.warmInBackground();
    const own = new Set(whole.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
    const filtered = whole.propertyUses
      .all()
      .filter(({ file }) => file.kind !== 'impex' && !file.inTests && file.extension !== undefined && own.has(file.extension))
      .flatMap(({ uses }) => uses);
    expect(new Set(filtered.map((u) => u.kind))).toEqual(new Set(['java', 'springXml']));
    expect(whole.propertyUses.checkedUses()).toEqual(filtered);

    // The command line reads only those files: the check runs once they're read, the rest isn't.
    const checked = loaded();
    expect(checked.propertyUses.checkedRead).toBe(false);
    await checked.propertyUses.warmCheckedInBackground();
    expect(checked.propertyUses.checkedRead).toBe(true);
    expect(checked.propertyUses.warmed).toBe(false);
    expect(checked.propertyUses.checkedUses()).toEqual(filtered);
    expect(propertiesDiagnosticsByFile(checked)).toEqual(propertiesDiagnosticsByFile(whole));
  });
});
