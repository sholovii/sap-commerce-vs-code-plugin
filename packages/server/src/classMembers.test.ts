import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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

  it('find a class\'s source where JavaFiles.find does, from the source class index', () => {
    const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
    project.load();
    const { names, rootOf } = project.sourceClassIndex();
    expect(rootOf.size).toBe(names.size);
    for (const name of names) expect(project.sourceFileOf(name), name).toBe(project.java.find(name));
    // A file that comes or goes: which folder has the class first is left to find again.
    const mapper = path.join(fixture, 'hybris/bin/custom/shop/shopocc/web/src/com/example/shop/occ/mapping/WarrantyMapper.java');
    project.javaFileChanged(mapper, 'created');
    expect(project.sourceFileOf('com.example.shop.occ.mapping.WarrantyMapper')).toBeUndefined();
  });

  it('leave a class\'s source to JavaFiles.find after a folder with a dot or a symbolic link', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-source-classes-'));
    try {
      cpSync(fixture, root, { recursive: true });
      const src = path.join(root, 'hybris/bin/custom/shop/shopcore/src');
      // A folder with a dot in its name: its class name isn't its path.
      mkdirSync(path.join(src, 'com/example/odd.name'), { recursive: true });
      writeFileSync(path.join(src, 'com/example/odd.name/Dotted.java'), 'package com.example;\npublic class Dotted {}\n');
      // A link to a folder, which find follows and a listing doesn't.
      symlinkSync(path.join(src, 'com/example/shop'), path.join(src, 'com/example/linked'));
      const project = new Workspace(findLayoutsInFolder(root), undefined, 'test', () => undefined).projects[0]!;
      project.load();
      const { names, rootOf, exact } = project.sourceClassIndex();
      expect(exact).toBe(false);
      expect(names.has('com.example.odd.name.Dotted')).toBe(true);
      expect(rootOf.has('com.example.odd.name.Dotted')).toBe(false);
      expect(rootOf.size).toBeGreaterThan(0);
      expect(rootOf.size).toBeLessThan(names.size);
      for (const name of rootOf.keys()) expect(project.sourceFileOf(name), name).toBe(project.java.find(name));
      for (const name of names) if (!rootOf.has(name)) expect(project.sourceFileOf(name)).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
