// Tests by name: the tests of the files a branch changed (Run Tests of Changed Classes), and the
// way from a class to its test and back (Go to Test or Class). Both go by the names of
// core/testRunning/testNames.ts, within the extension.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { classNamesOfTest, discoverTests, isInside, isTestFolder, pickChangedTests, testNamesOf, type ChangedJavaFile } from '@vscode-hybris/core';
import { changedFiles, projectPaths, resolveBase } from './changedFiles';
import type { ChangedTestsEntry, TestOrClassAnswer } from './protocol';
import type { ProjectState } from './workspace';

/** Reads the changed files with git now (not from the review's last read: Java edits don't tell it) and picks their tests. */
export async function changedTestsOf(project: ProjectState, allowed: boolean, baseBranch: string | undefined): Promise<ChangedTestsEntry> {
  const hybrisDir = project.layout.hybrisDir;
  if (!allowed) return { hybrisDir, state: 'off', reason: 'the workspace is not trusted, so git is not run' };
  const started = Date.now();
  const result = await resolveBase(hybrisDir, baseBranch);
  if (!result.ok) return { hybrisDir, state: 'off', reason: result.reason };
  const changed = await changedFiles(result.base);
  const gitMs = Date.now() - started;
  const toProject = projectPaths(hybrisDir, result.base.root);
  const java: ChangedJavaFile[] = [];
  for (const c of changed) {
    const file = toProject(c.file);
    if (!file?.endsWith('.java') || !project.contains(file)) continue;
    const extension = project.java.extensionOf(file);
    const qualifiedName = project.java.qualifiedNameOf(file);
    java.push({ file, change: c.change, ...(extension ? { extension } : {}), ...(qualifiedName ? { qualifiedName } : {}) });
  }
  const picked = pickChangedTests(java, discoverTests(project.model));
  return {
    hybrisDir,
    state: 'ready',
    ref: result.base.ref,
    mergeBase: result.base.mergeBase,
    changedFiles: changed.length,
    changedJavaFiles: java.length,
    gitMs,
    tests: picked.map((p) => ({ qualifiedName: p.test.qualifiedName, kind: p.test.kind, extension: p.test.extension, reason: p.reason, because: p.because })),
  };
}

/**
 * From a class to its tests, or from a test to its class, by name, in the file's extension: those
 * in the same package first; elsewhere in the extension only when the package has none.
 */
export function testOrClassOf(project: ProjectState, file: string): TestOrClassAnswer {
  const root = project.java.roots.find((r) => r.extension && isInside(r.dir, file));
  const qualifiedName = project.java.qualifiedNameOf(file);
  if (!root?.extension || !qualifiedName) return { found: [], reason: 'This file is not in a source folder of an extension.' };
  const dot = qualifiedName.lastIndexOf('.');
  const simple = qualifiedName.slice(dot + 1);
  const packagePath = dot < 0 ? '' : qualifiedName.slice(0, dot).split('.').join(path.sep);
  const toTest = !isTestFolder(root.folder);
  const names = toTest ? testNamesOf(simple) : classNamesOfTest(simple);
  const target = toTest ? 'test' : 'class';
  if (names.length === 0) return { found: [], target, reason: `${simple} is in a test folder, but its name doesn't end in Test, UnitTest or IntegrationTest.` };
  const roots = project.java.roots.filter((r) => r.extension === root.extension && isTestFolder(r.folder) === toTest);
  const wanted = new Set(names.map((n) => `${n}.java`));
  let found = roots.flatMap((r) => names.map((n) => path.join(r.dir, packagePath, `${n}.java`)).filter((f) => existsSync(f)));
  if (found.length === 0) found = roots.flatMap((r) => javaFilesNamed(r.dir, wanted));
  const order = (f: string) => names.indexOf(path.basename(f, '.java'));
  found = [...new Set(found)].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  return {
    target,
    found: found.map((f) => ({ file: f, qualifiedName: project.java.qualifiedNameOf(f) ?? path.basename(f, '.java') })),
    ...(found.length === 0 ? { reason: `No ${toTest ? `test of ${simple} (${names.join(', ')})` : `class ${names.join(' or ')}`} in ${root.extension}.` } : {}),
  };
}

function javaFilesNamed(dir: string, names: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const pending = [dir];
  for (let current = pending.pop(); current; current = pending.pop()) {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (names.has(entry.name)) found.push(full);
    }
  }
  return found;
}
