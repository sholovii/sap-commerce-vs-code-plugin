// What Set Up Java Navigation and Download Library Sources need from the project, worked out on
// the server, which has the model: the classpath, the jars that bundle other libraries, whether
// the packed jars are current, and the packing. The client asks the user and writes the settings.
// A check or a pack goes a jar, a class folder or a bundle at a time, one per turn of the event
// loop, so hovers and completions are answered in between.
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  bundledJars,
  classpathFingerprint,
  copyJarWithout,
  jarIsCurrent,
  javaClasspath,
  readJarEntries,
  writeJar,
  type BundledJar,
  type JarEntry,
  type JavaClasspath,
  type ProjectModel,
} from '@vscode-hybris/core';
import type { JavaClasspathAnswer, JavaClasspathCurrentAnswer, JavaPackAnswer } from './protocol';

/** The work the steps do and where they wait: the real thing by default, counted or replaced in tests. */
export interface JavaSteps {
  /** Waits for the next turn of the event loop. */
  turn(): Promise<void>;
  readJarEntries(jar: string): JarEntry[];
  writeJar(dir: string, jar: string): unknown;
  copyJarWithout(source: string, target: string, leaveOut: (name: string) => boolean): unknown;
  jarIsCurrent(dir: string, jar: string): boolean;
  /** Told after each class folder of a pack, as "n of m". */
  progress?(done: number, total: number): void;
}

export const javaSteps: JavaSteps = {
  turn: () => new Promise<void>((resolve) => setImmediate(resolve)),
  readJarEntries,
  writeJar,
  copyJarWithout,
  jarIsCurrent,
};

/** Jars whose central directories are read per turn: 20 take a few ms. */
const JARS_PER_TURN = 20;

/** The packed jar of a class folder: named after its extension, in the setup's folder. */
export function packedJar(jarDir: string, extension: string): string {
  return path.join(jarDir, `${extension}.jar`);
}

/** Where a bundle's copy goes. */
export function bundleCopy(jarDir: string, bundle: string): string {
  return path.join(jarDir, 'bundles', path.basename(bundle));
}

/** bundledJars, with the jars' central directories read a few per turn. */
export async function bundlesInSteps(jars: readonly string[], steps: JavaSteps = javaSteps): Promise<BundledJar[]> {
  // Only the classes count (classpathBundles.ts): the rest isn't kept meanwhile.
  const entries = new Map<string, JarEntry[]>();
  for (let i = 0; i < jars.length; i++) {
    if (i % JARS_PER_TURN === 0) await steps.turn();
    entries.set(jars[i]!, steps.readJarEntries(jars[i]!).filter((e) => e.name.endsWith('.class')));
  }
  await steps.turn();
  return bundledJars(jars, (jar) => entries.get(jar) ?? []);
}

/** The classpath of a model, with its fingerprint and the jars that bundle others. */
export async function classpathOf(model: ProjectModel, steps: JavaSteps = javaSteps): Promise<JavaClasspathAnswer> {
  const classpath = javaClasspath(model);
  const bundles = await bundlesInSteps(classpath.jars, steps);
  return { classpath, fingerprint: classpathFingerprint(classpath), bundles: bundles.map((b) => b.jar) };
}

/**
 * The fingerprint now, and whether every packed jar is as new as its class folder and every
 * bundle's copy as new as its bundle: a class folder per turn.
 */
export async function classpathCurrent(model: ProjectModel, jarDir: string, copies: readonly [string, string][], steps: JavaSteps = javaSteps): Promise<JavaClasspathCurrentAnswer> {
  const classpath = javaClasspath(model);
  const fingerprint = classpathFingerprint(classpath);
  for (const c of classpath.classFolders) {
    await steps.turn();
    if (!steps.jarIsCurrent(c.dir, packedJar(jarDir, c.extension))) return { fingerprint, jarsCurrent: false };
  }
  return { fingerprint, jarsCurrent: copiesCurrent(copies) };
}

/** Whether every bundle's copy is there and newer than the bundle. */
function copiesCurrent(copies: readonly [string, string][]): boolean {
  try {
    return copies.every(([jar, copy]) => statSync(copy).mtimeMs >= statSync(jar).mtimeMs);
  } catch {
    return false;
  }
}

/**
 * Packs the class folders whose jar is missing or older than its classes, and writes the copies
 * of bundles without the classes other jars have (again each time: what they leave out depends
 * on the whole classpath). One bundle or class folder per turn. A class folder that can't be
 * packed fails the whole pack; its old jar, if any, stays (writeJar replaces it once complete).
 */
export async function packClasspath(classpath: JavaClasspath, jarDir: string, steps: JavaSteps = javaSteps): Promise<Omit<JavaPackAnswer, 'classpath' | 'fingerprint'>> {
  const bundles = await bundlesInSteps(classpath.jars, steps);
  mkdirSync(jarDir, { recursive: true });
  const replaced: Record<string, string> = {};
  for (const bundle of bundles) {
    await steps.turn();
    const copy = bundleCopy(jarDir, bundle.jar);
    const leaveOut = new Set(bundle.repeated);
    try {
      steps.copyJarWithout(bundle.jar, copy, (name) => leaveOut.has(name));
      replaced[bundle.jar] = copy;
    } catch {
      // Not copied: the bundle stays as it is.
    }
  }
  let written = 0;
  const packed = [];
  const total = classpath.classFolders.length;
  for (const c of classpath.classFolders) {
    await steps.turn();
    const jar = packedJar(jarDir, c.extension);
    if (!steps.jarIsCurrent(c.dir, jar)) {
      steps.writeJar(c.dir, jar);
      written++;
    }
    packed.push({ jar, ...(c.sources ? { sources: c.sources } : {}) });
    steps.progress?.(packed.length, total);
  }
  return { packed, written, replaced };
}
