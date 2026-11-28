import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { projectCheckFiles } from './projectChecks';
import { Workspace } from './workspace';

describe('the files the project-wide checks look at', () => {
  it('are the ImpEx, query, loaded process and Groovy files of the own extensions', () => {
    const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');
    const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
    project.load();
    expect(projectCheckFiles(project).map((f) => path.basename(f)).sort()).toEqual([
      'essentialdata-jobs.impex',
      'essentialdata-warranties.impex',
      'sampledata-products.impex',
      'sampledata-scripts.impex',
      'warranties-by-type.fxs',
      'warranty-by-code.pgq',
      'warranty-claim-process.xml',
      'warranty-process.xml',
      'warrantyCleanup.groovy',
    ]);
  });
});
