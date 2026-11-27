import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeJar } from './jarWriter';
import { classFolderListing, JarContents, jarListing } from './jarContents';

describe('jar contents', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'jar-contents-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const classes = path.join(dir, 'classes');
  for (const name of ['com/acme/Outer.class', 'com/acme/Outer$Inner.class', 'com/acme/package-info.class', 'META-INF/cockpit-spring.xml', 'META-INF/MANIFEST.MF', 'com/acme/notes.txt']) {
    mkdirSync(path.dirname(path.join(classes, name)), { recursive: true });
    writeFileSync(path.join(classes, name), 'x');
  }
  const jar = path.join(dir, 'acme.jar');
  writeJar(classes, jar);

  it('lists a jar\'s classes and XML files', () => {
    expect(jarListing(jar)).toEqual({ classes: ['com.acme.Outer', 'com.acme.Outer$Inner'], xml: ['META-INF/cockpit-spring.xml'] });
  });

  it('lists the classes of a class folder', () => {
    expect(classFolderListing(classes).classes.sort()).toEqual(['com.acme.Outer', 'com.acme.Outer$Inner']);
  });

  it('finds classes, nested ones written either way, XML files and classes by simple name', () => {
    const contents = new JarContents([[jar, jarListing(jar)]]);
    expect(contents.hasClass('com.acme.Outer')).toBe(true);
    expect(contents.hasClass('com.acme.Outer$Inner')).toBe(true);
    expect(contents.hasClass('com.acme.Outer.Inner')).toBe(true);
    expect(contents.hasClass('com.acme.Other')).toBe(false);
    expect(contents.hasClass('com.acme.outer.Inner')).toBe(false);
    expect(contents.xmlIn('/META-INF/cockpit-spring.xml')).toBe(jar);
    expect(contents.xmlIn('META-INF/other.xml')).toBeUndefined();
    expect(contents.classesNamed('Inner')).toEqual(['com.acme.Outer$Inner']);
    expect(contents.classCount).toBe(2);
  });
});
