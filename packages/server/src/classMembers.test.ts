import path from 'node:path';
import { findLayoutsInFolder } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { Workspace } from './workspace';

const fixture = path.resolve(import.meta.dirname, '../../../fixtures/shop');

describe('class members', () => {
  it('tell whether a class or its supertypes have a setter, from sources and class files', async () => {
    const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
    project.load();
    await project.readCompiledInBackground();
    await project.readJarsInBackground();
    const members = project.classMembers;
    // A source file.
    expect(members.hasSetter('com.example.shop.facades.warranty.impl.DefaultWarrantyFacade', 'warrantyService')).toBe(true);
    // Its interface's source is known too, so a missing setter is known to be missing.
    expect(members.hasSetter('com.example.shop.facades.warranty.impl.DefaultWarrantyFacade', 'warrantyServise')).toBe(false);
    // A class file in a jar, with the setter in its superclass.
    expect(members.hasSetter('de.hybris.platform.commercefacades.sample.SampleWarrantyHelper', 'priority')).toBe(true);
    expect(members.hasSetter('de.hybris.platform.commercefacades.sample.SampleWarrantyHelper', 'range')).toBe(false);
    // Nowhere: can't be told.
    expect(members.hasSetter('com.example.Nowhere', 'x')).toBeUndefined();
  });
});
