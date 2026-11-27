import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readJarEntries } from './classFile';
import { copyJarWithout, jarIsCurrent, writeJar } from './jarWriter';

describe('writeJar', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('writes a jar that unzip reads, with the same files', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-jar-'));
    const classes = path.join(dir, 'classes');
    mkdirSync(path.join(classes, 'com/example'), { recursive: true });
    writeFileSync(path.join(classes, 'com/example/A.class'), Buffer.from([0xca, 0xfe, 0xba, 0xbe, 1, 2, 3]));
    writeFileSync(path.join(classes, 'com/example/B.class'), 'second file');
    writeFileSync(path.join(classes, 'top.properties'), 'x=1\n');
    const jar = path.join(dir, 'out', 'example.jar');
    expect(writeJar(classes, jar)).toBe(3);
    // `unzip -t` checks every entry's CRC.
    expect(execFileSync('unzip', ['-t', jar], { encoding: 'utf8' })).toMatch(/No errors detected/);
    expect(execFileSync('unzip', ['-p', jar, 'com/example/B.class'], { encoding: 'utf8' })).toBe('second file');
    expect(jarIsCurrent(classes, jar)).toBe(true);
    const later = new Date(Date.now() + 60_000);
    utimesSync(path.join(classes, 'top.properties'), later, later);
    expect(jarIsCurrent(classes, jar)).toBe(false);
  });

  it('copies a jar without some entries and its signatures, keeping the compressed data', () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-jar-'));
    // Built by the JDK's jar tool: deflated entries.
    const source = path.resolve(import.meta.dirname, '../../../../fixtures/shop/hybris/bin/modules/commerce-services/commercefacades/bin/commercefacadesserver.jar');
    const classes = readJarEntries(source).filter((e) => e.name.endsWith('.class'));
    expect(classes.some((e) => e.method === 8)).toBe(true);
    const [dropped, kept] = [classes[0]!.name, classes[1]!.name];
    const copy = path.join(dir, 'copy.jar');
    expect(copyJarWithout(source, copy, (name) => name === dropped)).toBe(readJarEntries(source).length - 1);
    expect(execFileSync('unzip', ['-t', copy], { encoding: 'utf8' })).toMatch(/No errors detected/);
    expect(execFileSync('unzip', ['-p', copy, kept])).toEqual(execFileSync('unzip', ['-p', source, kept]));
    expect(readJarEntries(copy).map((e) => e.name)).not.toContain(dropped);

    const signed = path.join(dir, 'signed');
    mkdirSync(path.join(signed, 'META-INF'), { recursive: true });
    writeFileSync(path.join(signed, 'META-INF/SIGNER.SF'), 'signature');
    writeFileSync(path.join(signed, 'A.class'), 'a');
    writeJar(signed, path.join(dir, 'signed.jar'));
    copyJarWithout(path.join(dir, 'signed.jar'), path.join(dir, 'unsigned.jar'), () => false);
    expect(readJarEntries(path.join(dir, 'unsigned.jar')).map((e) => e.name)).toEqual(['A.class']);
  });
});
