// Finds the project's own tests: classes in the testsrc folders of custom (and other non-SAP)
// extensions with one of SAP's test annotations, and their @Test methods.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { ProjectModel } from '../project/discovery';
import { javaCode } from '../java/javaOutline';
import { LineIndex, type Range } from '../text';
import { readText } from '../readText';

/** SAP's test categories (de.hybris.bootstrap.annotations), each run by its own ant target. */
export type TestKind = 'unit' | 'integration' | 'manual' | 'demo' | 'performance';

const ANNOTATIONS: Record<string, TestKind> = {
  UnitTest: 'unit',
  IntegrationTest: 'integration',
  ManualTest: 'manual',
  DemoTest: 'demo',
  PerformanceTest: 'performance',
};

export const ANT_TARGETS: Record<TestKind, string> = {
  unit: 'unittests',
  integration: 'integrationtests',
  manual: 'manualtests',
  demo: 'demotests',
  performance: 'performancetests',
};

export interface TestMethod {
  name: string;
  range: Range;
}

export interface TestClass {
  qualifiedName: string;
  simpleName: string;
  file: string;
  extension: string;
  kind: TestKind;
  /** Written for JUnit 5 (imports `org.junit.jupiter`): only the platform's JUnit 5 launcher runs it. */
  junit5?: boolean;
  /** The class name in its declaration. */
  range: Range;
  methods: TestMethod[];
}

const TEST_DIRS = ['testsrc', path.join('web', 'testsrc')];

export function parseTestClass(text: string, file: string, extension: string): TestClass | undefined {
  const { code } = javaCode(text);
  const declaration = /\b(abstract\s+)?class\s+([\p{L}_$][\p{L}\p{N}_$]*)/u.exec(code);
  if (!declaration || declaration[1]) return undefined;
  const header = code.slice(0, declaration.index);
  const annotation = [...header.matchAll(/@(?:de\.hybris\.bootstrap\.annotations\.)?(UnitTest|IntegrationTest|ManualTest|DemoTest|PerformanceTest)\b/g)].at(-1);
  if (!annotation) return undefined;

  const lines = new LineIndex(text);
  const name = declaration[2]!;
  const nameStart = declaration.index + declaration[0].length - name.length;
  const packageName = /\bpackage\s+([\w.]+)\s*;/.exec(code)?.[1];
  const methods: TestMethod[] = [];
  const methodPattern =
    /@(?:org\.junit\.(?:jupiter\.api\.|jupiter\.params\.)?)?(?:Test|ParameterizedTest|RepeatedTest)\b(?:\s*\([^)]*\))?\s*(?:@[\w.]+(?:\s*\([^)]*\))?\s*)*(?:(?:public|protected|private|static|final)\s+)*void\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu;
  for (const m of code.matchAll(methodPattern)) {
    const method = m[1]!;
    const start = m.index + m[0].lastIndexOf(method);
    methods.push({ name: method, range: lines.range({ start, end: start + method.length }) });
  }
  return {
    qualifiedName: packageName ? `${packageName}.${name}` : name,
    simpleName: name,
    file,
    extension,
    kind: ANNOTATIONS[annotation[1]!]!,
    ...(/\borg\.junit\.jupiter\./.test(code) ? { junit5: true } : {}),
    range: lines.range({ start: nameStart, end: nameStart + name.length }),
    methods,
  };
}

/** Tests of the loaded extensions that aren't SAP's (custom and other areas). */
export function discoverTests(project: ProjectModel): TestClass[] {
  const tests: TestClass[] = [];
  for (const extension of project.extensions) {
    if (extension.area === 'platform' || extension.area === 'modules') continue;
    for (const dir of TEST_DIRS) {
      for (const file of javaFilesIn(path.join(extension.dir, dir))) {
        const test = parseTestClass(readText(file), file, extension.name);
        if (test) tests.push(test);
      }
    }
  }
  return tests.sort((a, b) => a.qualifiedName.localeCompare(b.qualifiedName));
}

function javaFilesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  const pending = [dir];
  for (let current = pending.pop(); current; current = pending.pop()) {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(full);
      else if (entry.name.endsWith('.java')) found.push(full);
    }
  }
  return found;
}
