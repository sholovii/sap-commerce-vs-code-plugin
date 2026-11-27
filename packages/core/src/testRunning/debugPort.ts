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
