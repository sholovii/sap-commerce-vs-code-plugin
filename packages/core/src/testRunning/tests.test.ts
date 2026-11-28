import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { failureLine, parseJunitReport } from './junitReport';
import { findLayoutsInFolder } from '../project/layout';
import { discoverTests, parseTestClass } from './testDiscovery';

describe('parseTestClass', () => {
  it('reads an annotated test class and its @Test methods', () => {
    const text = `package a.b;

import de.hybris.bootstrap.annotations.UnitTest;
import org.junit.Test;

/** @IntegrationTest in a comment doesn't count. */
@UnitTest
@RunWith(MockitoJUnitRunner.class)
public class ServiceTest extends Base
{
	@Test
	public void returnsNothing() {}

	@Test(expected = IllegalArgumentException.class)
	public void rejectsNull() {}

	@Test
	@Ignore("later")
	void ignoredButStillATest() {}

	@Before
	public void setUp() {}

	private void helper() { String s = "@Test public void fake()"; }
}`;
    const test = parseTestClass(text, '/x/ServiceTest.java', 'shopcore')!;
    expect(test).toMatchObject({ qualifiedName: 'a.b.ServiceTest', simpleName: 'ServiceTest', kind: 'unit', extension: 'shopcore' });
    expect(test.methods.map((m) => m.name)).toEqual(['returnsNothing', 'rejectsNull', 'ignoredButStillATest']);
    expect(test.range.start.line).toBe(8);
  });

  it('ignores abstract classes and classes without a test annotation', () => {
    expect(parseTestClass('@IntegrationTest public abstract class Base { @Test public void x() {} }', '/x', 'e')).toBeUndefined();
    expect(parseTestClass('public class Plain { @Test public void x() {} }', '/x', 'e')).toBeUndefined();
  });

  it('knows each test category', () => {
    expect(parseTestClass('@IntegrationTest public class A {}', '/x', 'e')?.kind).toBe('integration');
    expect(parseTestClass('@de.hybris.bootstrap.annotations.ManualTest class A {}', '/x', 'e')?.kind).toBe('manual');
  });
});

describe('discoverTests on fixtures/shop', () => {
  it('finds the tests of custom extensions', () => {
    const project = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
    expect(discoverTests(project).map((t) => `${t.kind}:${t.simpleName}:${t.methods.map((m) => m.name).join(',')}`)).toEqual([
      'integration:DefaultWarrantyServiceIntegrationTest:serviceIsWired',
      'unit:DefaultWarrantyServiceTest:returnsNoWarrantiesForUnknownProduct',
      'unit:DefaultWarrantyFacadeTest:returnsNoWarrantiesForUnknownProduct,returnsNoWarrantiesForAnyCode',
    ]);
  });
});

describe('parseJunitReport', () => {
  const report = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites>
  <testsuite name="ServiceTest" package="a.b" tests="4" failures="1" errors="1" time="0.5">
    <testcase classname="a.b.ServiceTest" name="passes" time="0.012"/>
    <testcase classname="a.b.ServiceTest" name="fails" time="0.1">
      <failure message="expected:&lt;1&gt; but was:&lt;2&gt;" type="java.lang.AssertionError">java.lang.AssertionError: expected:&lt;1&gt; but was:&lt;2&gt;
	at org.junit.Assert.fail(Assert.java:89)
	at a.b.ServiceTest.fails(ServiceTest.java:42)
</failure>
    </testcase>
    <testcase classname="a.b.ServiceTest" name="breaks" time="0"><error type="java.lang.NullPointerException">java.lang.NullPointerException
	at a.b.Service.go(Service.java:7)
	at a.b.ServiceTest.breaks(ServiceTest.java:50)</error></testcase>
    <testcase classname="a.b.ServiceTest" name="later" time="0"><skipped/></testcase>
  </testsuite>
</testsuites>`;

  it('reads outcomes, durations and failure details', () => {
    const results = parseJunitReport(report);
    expect(results.map((r) => `${r.name}:${r.outcome}:${r.durationMs}`)).toEqual(['passes:passed:12', 'fails:failed:100', 'breaks:errored:0', 'later:skipped:0']);
    expect(results[1]!.message).toBe('expected:<1> but was:<2>');
    expect(results[2]!.message).toBe('java.lang.NullPointerException');
  });

  it('finds the failing line in the test class', () => {
    const [, fails, breaks] = parseJunitReport(report);
    expect(failureLine(fails!.details, 'a.b.ServiceTest')).toBe(42);
    expect(failureLine(breaks!.details, 'a.b.ServiceTest')).toBe(50);
    expect(failureLine(undefined, 'a.b.ServiceTest')).toBeUndefined();
  });

  it('accepts a single test suite file', () => {
    expect(parseJunitReport('<testsuite><testcase classname="X" name="y"/></testsuite>')).toHaveLength(1);
  });
});

describe('Unicode identifiers', () => {
  it('accepts test methods with non-ASCII letters', () => {
    const test = parseTestClass('@UnitTest public class T { @Test public void shouldСreate() {} }', '/x', 'e');
    expect(test?.methods.map((m) => m.name)).toEqual(['shouldСreate']);
  });
});
