import { describe, expect, it } from 'vitest';
import { listeningPort, withDebugAgent } from './debugPort';
import { parseJunitReport, resultsOfMethod } from './junitReport';
import { parseTestClass, type TestClass } from './testDiscovery';
import { classNamesOfTest, isTestFolder, pickChangedTests, testNamesOf } from './testNames';

const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
const test = (qualifiedName: string, extension: string, file = `/h/${extension}/testsrc/${qualifiedName.replaceAll('.', '/')}.java`): TestClass => ({
  qualifiedName,
  simpleName: qualifiedName.slice(qualifiedName.lastIndexOf('.') + 1),
  file,
  extension,
  kind: qualifiedName.endsWith('IntegrationTest') ? 'integration' : 'unit',
  range,
  methods: [],
});

describe('test names', () => {
  it('names the tests of a class', () => {
    expect(testNamesOf('Foo')).toEqual(['FooTest', 'FooUnitTest', 'FooIntegrationTest']);
  });

  it('names the classes a test could test, the longest suffix first', () => {
    expect(classNamesOfTest('FooUnitTest')).toEqual(['Foo', 'FooUnit']);
    expect(classNamesOfTest('FooIntegrationTest')).toEqual(['Foo', 'FooIntegration']);
    expect(classNamesOfTest('FooTest')).toEqual(['Foo']);
    expect(classNamesOfTest('Test')).toEqual([]);
    expect(classNamesOfTest('Foo')).toEqual([]);
  });

  it('knows the test folders', () => {
    expect(isTestFolder('testsrc')).toBe(true);
    expect(isTestFolder('web/testsrc')).toBe(true);
    expect(isTestFolder('backoffice\\testsrc')).toBe(true);
    expect(isTestFolder('src')).toBe(false);
    expect(isTestFolder(undefined)).toBe(false);
  });
});

describe('pickChangedTests', () => {
  const unit = test('a.b.FooTest', 'shopcore');
  const integration = test('a.b.FooIntegrationTest', 'shopcore');
  const elsewhere = test('a.c.FooUnitTest', 'shopcore');
  const otherExtension = test('a.b.FooTest', 'shopfacades', '/h/shopfacades/testsrc/a/b/FooTest.java');
  const bar = test('a.b.BarTest', 'shopcore');
  const tests = [unit, integration, elsewhere, otherExtension, bar];

  it('picks the tests of a changed class in its package and extension', () => {
    const picked = pickChangedTests([{ file: '/h/shopcore/src/a/b/Foo.java', change: 'modified', extension: 'shopcore', qualifiedName: 'a.b.Foo' }], tests);
    expect(picked.map((p) => `${p.test.extension}:${p.test.qualifiedName}:${p.reason}`)).toEqual([
      'shopcore:a.b.FooIntegrationTest:class changed',
      'shopcore:a.b.FooTest:class changed',
    ]);
  });

  it('falls back to tests of the name elsewhere in the extension', () => {
    const picked = pickChangedTests([{ file: '/h/shopcore/src/a/z/Foo.java', change: 'added', extension: 'shopcore', qualifiedName: 'a.z.Foo' }], tests);
    expect(picked.map((p) => p.test.qualifiedName)).toEqual(['a.b.FooIntegrationTest', 'a.b.FooTest', 'a.c.FooUnitTest']);
  });

  it('picks a changed test itself, and not a deleted one', () => {
    const picked = pickChangedTests(
      [
        { file: bar.file, change: 'modified', extension: 'shopcore', qualifiedName: 'a.b.BarTest' },
        { file: unit.file, change: 'deleted', extension: 'shopcore', qualifiedName: 'a.b.FooTest' },
      ],
      tests,
    );
    expect(picked.map((p) => `${p.test.qualifiedName}:${p.reason}`)).toEqual(['a.b.BarTest:test changed']);
  });

  it('a deleted class still picks its tests; a test changed and its class too counts once, as changed itself', () => {
    const picked = pickChangedTests(
      [
        { file: '/h/shopcore/src/a/b/Foo.java', change: 'deleted', extension: 'shopcore', qualifiedName: 'a.b.Foo' },
        { file: unit.file, change: 'modified', extension: 'shopcore', qualifiedName: 'a.b.FooTest' },
      ],
      tests,
    );
    expect(picked.map((p) => `${p.test.qualifiedName}:${p.reason}`)).toEqual(['a.b.FooIntegrationTest:class changed', 'a.b.FooTest:test changed']);
  });

  it('ignores files that are not Java or not in a source folder', () => {
    expect(
      pickChangedTests(
        [
          { file: '/h/shopcore/resources/shopcore-items.xml', change: 'modified' },
          { file: '/h/shopcore/Foo.java', change: 'modified' },
        ],
        tests,
      ),
    ).toEqual([]);
  });
});

describe('JUnit 5', () => {
  it('reads a JUnit 5 class and its methods', () => {
    const text = `package a.b;
import de.hybris.bootstrap.annotations.UnitTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
@UnitTest
class PathsTest {
  @Test
  void removesAPath() {}
  @ParameterizedTest
  @ValueSource(strings = {"a", "b"})
  void walksEach(String s) {}
  @org.junit.jupiter.api.Test void qualified() {}
}`;
    const parsed = parseTestClass(text, '/x/PathsTest.java', 'e')!;
    expect(parsed.junit5).toBe(true);
    expect(parsed.methods.map((m) => m.name)).toEqual(['removesAPath', 'walksEach', 'qualified']);
    expect(parseTestClass('import org.junit.Test; @UnitTest public class A { @Test public void x() {} }', '/x', 'e')?.junit5).toBeUndefined();
  });

  it('finds a method in the report by the names JUnit 4 and the JUnit 5 launcher give it', () => {
    const results = parseJunitReport(`<testsuites><testsuite>
      <testcase classname="a.T" name="plain" time="0.1"/>
      <testcase classname="a.T" name="removesAPath()" time="0.0"/>
      <testcase classname="a.T" name="walksEach(String)[1]" time="0.0"/>
      <testcase classname="a.T" name="walksEach(String)[2]" time="0.0"><failure message="no"/></testcase>
      <testcase classname="a.T" name="plainer" time="0.0"/>
      <testcase classname="a.T" name="old[0]" time="0.0"/>
    </testsuite></testsuites>`);
    expect(resultsOfMethod(results, 'plain').map((r) => r.name)).toEqual(['plain']);
    expect(resultsOfMethod(results, 'removesAPath').map((r) => r.name)).toEqual(['removesAPath()']);
    expect(resultsOfMethod(results, 'walksEach').map((r) => r.outcome)).toEqual(['passed', 'failed']);
    expect(resultsOfMethod(results, 'old').map((r) => r.name)).toEqual(['old[0]']);
  });
});

describe('debug agent', () => {
  it('adds a JDWP agent that waits on the loopback address, in place of one already there', () => {
    expect(withDebugAgent('-Xmx2g -Dfile.encoding=UTF-8', 5005)).toBe('-Xmx2g -Dfile.encoding=UTF-8 -agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:5005');
    expect(withDebugAgent('-Xmx500M -Xdebug -Xnoagent -Xrunjdwp:transport=dt_socket,server=y,address=8000,suspend=n -Da=b', 1)).toBe(
      '-Xmx500M -Da=b -agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:1',
    );
    expect(withDebugAgent('', 2)).toBe('-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:2');
  });

  it('reads the port from the line the agent prints', () => {
    expect(listeningPort('[yunitlauncher] Listening for transport dt_socket at address: 5199\n')).toBe(5199);
    expect(listeningPort('Listening for transport dt_socket at address: 127.0.0.1:61234')).toBe(61234);
    expect(listeningPort('nothing')).toBeUndefined();
  });
});
