// The Java setup's steps with the work injected: one unit of work per turn, so other requests
// are answered between two of them.
import os from 'node:os';
import path from 'node:path';
import type { JarEntry, JavaClasspath, ProjectModel } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { bundlesInSteps, classpathCurrent, javaSteps, packClasspath, type JavaSteps } from './javaSetup';

const entry = (name: string): JarEntry => ({ name, method: 0, compressedSize: 0, offset: 0, size: 0, crc: 0, time: 0, date: 0 });

/** Steps that log what they do, with a turn that is logged and then really taken. */
function logged(log: string[], overrides: Partial<JavaSteps> = {}): JavaSteps {
  return {
    ...javaSteps,
    turn: async () => {
      log.push('turn');
      await javaSteps.turn();
    },
    readJarEntries: (jar) => {
      log.push(`read ${path.basename(jar)}`);
      return [];
    },
    writeJar: (dir) => log.push(`pack ${path.basename(path.dirname(dir))}`),
    copyJarWithout: (jar) => log.push(`copy ${path.basename(jar)}`),
    jarIsCurrent: (dir) => {
      log.push(`check ${path.basename(path.dirname(dir))}`);
      return false;
    },
    ...overrides,
  };
}

const classpath = (folders: string[], jars: string[] = []): JavaClasspath => ({
  sourceFolders: [],
  sapSourceFolders: [],
  jars,
  classFolders: folders.map((name) => ({ extension: name, dir: `/sap/${name}/classes` })),
  sources: {},
  ownJars: [],
  resourceFolders: [],
});

describe('the Java setup in steps', () => {
  it('packs one class folder per turn, and lets other work run between two of them', async () => {
    const log: string[] = [];
    // What a request arriving meanwhile would be: work queued for the next turn, again and again.
    let other = true;
    const elsewhere = () => {
      if (!other) return;
      log.push('other');
      setImmediate(elsewhere);
    };
    setImmediate(elsewhere);
    const result = await packClasspath(classpath(['a', 'b', 'c']), os.tmpdir(), {
      ...logged(log),
      progress: (done, total) => log.push(`${done} of ${total}`),
    });
    other = false;
    expect(result.written).toBe(3);
    const steps = log.filter((l) => l !== 'other');
    expect(steps).toEqual(['turn', 'turn', 'check a', 'pack a', '1 of 3', 'turn', 'check b', 'pack b', '2 of 3', 'turn', 'check c', 'pack c', '3 of 3']);
    // Between packing a and b, and between b and c, the other work had a turn.
    const between = (from: string, to: string) => log.slice(log.indexOf(from), log.indexOf(to)).includes('other');
    expect(between('pack a', 'pack b')).toBe(true);
    expect(between('pack b', 'pack c')).toBe(true);
  });

  it('reads the jars of the bundles check twenty per turn', async () => {
    const log: string[] = [];
    const jars = Array.from({ length: 45 }, (_, i) => `/sap/lib/j${i}.jar`);
    expect(await bundlesInSteps(jars, logged(log))).toEqual([]);
    expect(log.filter((l) => l === 'turn')).toHaveLength(4);
    expect(log.indexOf('read j20.jar') - log.indexOf('read j19.jar')).toBe(2);
  });

  it('finds the same bundles as reading every jar at once', async () => {
    // b.jar repeats all of a.jar's classes and has 10 of its own.
    const a = Array.from({ length: 5 }, (_, i) => entry(`lib/A${i}.class`));
    const b = [...a, ...Array.from({ length: 10 }, (_, i) => entry(`own/B${i}.class`)), entry('META-INF/MANIFEST.MF')];
    const found = await bundlesInSteps(['/a.jar', '/b.jar'], { ...logged([]), readJarEntries: (jar) => (jar === '/a.jar' ? a : b) });
    expect(found).toEqual([{ jar: '/b.jar', hides: ['/a.jar'], repeated: a.map((e) => e.name) }]);
  });

  it('copies one bundle per turn, and a bundle that fails to copy stays as it is', async () => {
    const log: string[] = [];
    const a = Array.from({ length: 5 }, (_, i) => entry(`lib/A${i}.class`));
    const b = [...a, ...Array.from({ length: 10 }, (_, i) => entry(`own/B${i}.class`))];
    // Nothing is written there: the copies are injected.
    const jarDir = os.tmpdir();
    const result = await packClasspath(classpath([], ['/x/a.jar', '/x/b.jar']), jarDir, {
      ...logged(log),
      readJarEntries: (jar) => (jar.endsWith('a.jar') ? a : b),
      copyJarWithout: () => {
        throw new Error('disk full');
      },
    });
    expect(result).toEqual({ packed: [], written: 0, replaced: {} });
    const copied = await packClasspath(classpath([], ['/x/a.jar', '/x/b.jar']), jarDir, { ...logged(log), readJarEntries: (jar) => (jar.endsWith('a.jar') ? a : b) });
    expect(copied.replaced).toEqual({ '/x/b.jar': path.join(jarDir, 'bundles', 'b.jar') });
    expect(log.slice(-2)).toEqual(['turn', 'copy b.jar']);
  });

  it('with no class folders, only the copies count', async () => {
    const log: string[] = [];
    const model = { layout: { platformDir: undefined }, extensions: [] } as unknown as ProjectModel;
    expect(await classpathCurrent(model, '/storage', [], logged(log))).toMatchObject({ jarsCurrent: true });
    expect(await classpathCurrent(model, '/storage', [['/gone.jar', '/gone-copy.jar']], logged(log))).toMatchObject({ jarsCurrent: false });
  });
});
