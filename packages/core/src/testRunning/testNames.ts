// A class and its tests by name: `Foo` is tested by `FooTest`, `FooUnitTest` or
// `FooIntegrationTest` in the same extension. The tests of what a branch changed are picked the
// same way, and so is the command that goes from a class to its test and back.
import type { TestClass } from './testDiscovery';

/** Longest first, so that `FooUnitTest` is read as a test of `Foo` before `FooUnit`. */
export const TEST_SUFFIXES = ['IntegrationTest', 'UnitTest', 'Test'] as const;

/** The names of the tests of a class, in the order they're offered. */
export function testNamesOf(simpleName: string): string[] {
  return [`${simpleName}Test`, `${simpleName}UnitTest`, `${simpleName}IntegrationTest`];
}

/** The classes a test could be the test of, by its name: `FooUnitTest` → `Foo`, `FooUnit`. */
export function classNamesOfTest(simpleName: string): string[] {
  const names: string[] = [];
  for (const suffix of TEST_SUFFIXES) {
    if (simpleName.endsWith(suffix) && simpleName.length > suffix.length) names.push(simpleName.slice(0, -suffix.length));
  }
  return [...new Set(names)];
}

/** Whether a source folder in an extension holds tests (`testsrc`, `web/testsrc`, …). */
export function isTestFolder(folder: string | undefined): boolean {
  return Boolean(folder && /(^|[\\/])testsrc$/.test(folder));
}

export interface ChangedJavaFile {
  file: string;
  change: 'added' | 'modified' | 'deleted';
  /** The extension whose source folders hold it, if any. */
  extension?: string;
  /** Its class name by where it is, if it's in a source folder. */
  qualifiedName?: string;
}

export interface PickedTest {
  test: TestClass;
  /** Why it was picked: the test itself changed, or the class it tests. */
  reason: 'test changed' | 'class changed';
  /** The changed file that picked it. */
  because: string;
}

/**
 * The tests of what changed: a changed test class itself, and the tests of a changed class by
 * name, in the same extension (those in the class's own package when there are any there).
 * A deleted test isn't there to run; a deleted class still picks its tests.
 */
export function pickChangedTests(changed: readonly ChangedJavaFile[], tests: readonly TestClass[]): PickedTest[] {
  const byFile = new Map(tests.map((t) => [t.file, t]));
  const byName = new Map<string, TestClass[]>();
  for (const t of tests) {
    const key = `${t.extension}:${t.simpleName}`;
    byName.set(key, [...(byName.get(key) ?? []), t]);
  }
  const picked = new Map<TestClass, PickedTest>();
  const pick = (test: TestClass, reason: PickedTest['reason'], because: string) => {
    const current = picked.get(test);
    if (!current || (current.reason === 'class changed' && reason === 'test changed')) picked.set(test, { test, reason, because });
  };
  for (const file of changed) {
    if (!file.file.endsWith('.java')) continue;
    const itself = byFile.get(file.file);
    if (itself) {
      if (file.change !== 'deleted') pick(itself, 'test changed', file.file);
      continue;
    }
    if (!file.extension || !file.qualifiedName) continue;
    const dot = file.qualifiedName.lastIndexOf('.');
    const simple = file.qualifiedName.slice(dot + 1);
    const packageName = dot < 0 ? '' : file.qualifiedName.slice(0, dot);
    const candidates = testNamesOf(simple).flatMap((name) => byName.get(`${file.extension}:${name}`) ?? []);
    const samePackage = candidates.filter((t) => packageOf(t.qualifiedName) === packageName);
    for (const test of samePackage.length ? samePackage : candidates) pick(test, 'class changed', file.file);
  }
  return [...picked.values()].sort((a, b) => a.test.qualifiedName.localeCompare(b.test.qualifiedName));
}

function packageOf(qualifiedName: string): string {
  const dot = qualifiedName.lastIndexOf('.');
  return dot < 0 ? '' : qualifiedName.slice(0, dot);
}
