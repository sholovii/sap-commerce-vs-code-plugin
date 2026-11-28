// The port the server listens on for a debugger when started with `hybrisserver.sh debug`.
import type { PropertyIndex } from '../project/propertyIndex';

export const DEFAULT_DEBUG_PORT = 8000;

/** The JDWP `address` in `tomcat.debugjavaoptions`, for example `address=8000` or `address=*:8000`. */
export function debugPortOf(debugJavaOptions: string | undefined): number {
  const match = /address=(?:[^,\s]*:)?(\d+)/.exec(debugJavaOptions ?? '');
  return match ? Number.parseInt(match[1]!, 10) : DEFAULT_DEBUG_PORT;
}

/** The port in the winning `tomcat.debugjavaoptions` of the project's properties. */
export function debugPort(properties: Pick<PropertyIndex, 'value'>): number {
  return debugPortOf(properties.value('tomcat.debugjavaoptions'));
}

/**
 * The platform's test targets start the test JVM with `standalone.javaoptions` (the `jvmargs` of
 * the `yunit` macro in `resources/ant/testing.xml`), so a debug run passes them again with a JDWP
 * agent that waits for the debugger on `port` of the loopback address. A debug agent already in
 * them is taken out: two can't listen.
 */
export function withDebugAgent(javaOptions: string, port: number): string {
  const kept = javaOptions.replace(/(^|\s)(?:-agentlib:jdwp=\S*|-Xrunjdwp:\S*|-Xdebug|-Xnoagent)(?=\s|$)/g, '$1').replace(/\s+/g, ' ').trim();
  return `${kept ? `${kept} ` : ''}-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${port}`;
}

/** The port in the line the JDWP agent prints once it listens, as ant passes it on. */
export function listeningPort(output: string): number | undefined {
  const match = /Listening for transport dt_socket at address: (?:[^\s:]*:)?(\d+)/.exec(output);
  return match ? Number.parseInt(match[1]!, 10) : undefined;
}
