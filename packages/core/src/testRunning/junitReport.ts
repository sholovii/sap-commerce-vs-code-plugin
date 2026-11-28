// Reads the JUnit XML reports ant writes (TESTS-TestSuites.xml, or a single TEST-*.xml).
import { childElements, parseXml, type XmlElement } from '../xml';

export type TestOutcome = 'passed' | 'failed' | 'errored' | 'skipped';

export interface TestCaseResult {
  className: string;
  name: string;
  outcome: TestOutcome;
  durationMs: number;
  message?: string;
  /** The stack trace or other details of a failure. */
  details?: string;
}

export function parseJunitReport(text: string): TestCaseResult[] {
  const root = parseXml(text).root;
  if (!root) return [];
  const suites = root.name === 'testsuite' ? [root] : childElements(root, 'testsuite');
  return suites.flatMap((suite) => childElements(suite, 'testcase').map(readTestCase));
}

function readTestCase(testcase: XmlElement): TestCaseResult {
  const attribute = (e: XmlElement, name: string) => e.attributes.find((a) => a.name === name)?.value;
  const failure = childElements(testcase, 'failure')[0];
  const error = childElements(testcase, 'error')[0];
  const skipped = childElements(testcase, 'skipped')[0];
  const problem = failure ?? error;
  const result: TestCaseResult = {
    className: attribute(testcase, 'classname') ?? '',
    name: attribute(testcase, 'name') ?? '',
    outcome: failure ? 'failed' : error ? 'errored' : skipped ? 'skipped' : 'passed',
    durationMs: Math.round(Number.parseFloat(attribute(testcase, 'time') ?? '0') * 1000) || 0,
  };
  if (problem) {
    const message = attribute(problem, 'message') ?? attribute(problem, 'type');
    if (message) result.message = message;
    const details = problem.text.trim();
    if (details) result.details = details;
  }
  return result;
}

/** The line in `className`'s own source where a stack trace passes, one-based. */
export function failureLine(details: string | undefined, className: string): number | undefined {
  if (!details) return undefined;
  const simple = className.slice(className.lastIndexOf('.') + 1);
  const escaped = className.replaceAll('.', '\\.').replaceAll('$', '\\$');
  const match = new RegExp(`at ${escaped}\\.[\\w$<>]+\\(${simple}\\.java:(\\d+)\\)`).exec(details);
  return match ? Number.parseInt(match[1]!, 10) : undefined;
}

/**
 * The results of one test method in a class's results: JUnit 4 names it `foo`, or `foo[0]` for a
 * parameterized run; the platform's JUnit 5 launcher writes `foo()`, `foo(String)` and
 * `foo(String)[1]` (the legacy XML report names a method with its parameter types).
 */
export function resultsOfMethod(results: readonly TestCaseResult[], method: string): TestCaseResult[] {
  return results.filter((r) => r.name === method || r.name.startsWith(`${method}(`) || r.name.startsWith(`${method}[`));
}
