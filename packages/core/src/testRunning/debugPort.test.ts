import { describe, expect, it } from 'vitest';
import { DEFAULT_DEBUG_PORT, debugPortOf } from './debugPort';

describe('debugPortOf', () => {
  it('reads the JDWP address in its usual forms', () => {
    expect(debugPortOf('-Xdebug -Xnoagent -Xrunjdwp:transport=dt_socket,server=y,address=8000,suspend=n')).toBe(8000);
    expect(debugPortOf('-agentlib:jdwp=transport=dt_socket,server=y,address=*:8001,suspend=n')).toBe(8001);
    expect(debugPortOf('-agentlib:jdwp=transport=dt_socket,address=localhost:5005,server=y')).toBe(5005);
  });

  it('falls back to 8000', () => {
    expect(debugPortOf(undefined)).toBe(DEFAULT_DEBUG_PORT);
    expect(debugPortOf('-Xmx2g')).toBe(DEFAULT_DEBUG_PORT);
  });
});
