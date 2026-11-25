import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { antArguments, antCommandLine, antEnvironment } from './antCommand';

describe('antArguments', () => {
  it('runs the target of the test kind, filtered to the classes', () => {
    expect(
      antArguments({
        kind: 'unit',
        classes: [
          { extension: 'shopcore', qualifiedName: 'a.b.ServiceTest' },
          { extension: 'shopcore', qualifiedName: 'a.c.DaoTest' },
          { extension: 'shopfacades', qualifiedName: 'a.f.FacadeTest' },
        ],
        extraArguments: ['-Dfoo=bar'],
      }),
    ).toEqual(['unittests', '-Dtestclasses.extensions=shopcore,shopfacades', '-Dtestclasses.packages=a.b.ServiceTest,a.c.DaoTest,a.f.FacadeTest', '-Dfoo=bar']);
  });

  it('builds first when asked, and uses the right target per kind', () => {
    expect(antArguments({ kind: 'integration', classes: [{ extension: 'x', qualifiedName: 'a.T' }], buildFirst: true }).slice(0, 2)).toEqual([
      'build',
      'integrationtests',
    ]);
  });

  it('falls back to package patterns for very many classes', () => {
    const classes = Array.from({ length: 300 }, (_, i) => ({ extension: 'shopcore', qualifiedName: `com.example.shop.core.feature${i}.SomethingTest` }));
    expect(antArguments({ kind: 'unit', classes })[2]).toBe('-Dtestclasses.packages=com.example.shop.core.*');
  });
});

describe('antCommandLine', () => {
  it('sources setantenv and quotes arguments for bash', () => {
    expect(antCommandLine(['unittests', "-Dx=it's"], 'darwin')).toEqual({
      command: '/bin/bash',
      args: ['-c', ". ./setantenv.sh >/dev/null && exec ant 'unittests' '-Dx=it'\\''s'"],
    });
  });

  it('uses setantenv.bat on Windows', () => {
    expect(antCommandLine(['unittests', '-Dx=a b'], 'win32').args.at(-1)).toBe('call setantenv.bat >nul && ant unittests "-Dx=a b"');
  });
});

describe('antEnvironment', () => {
  it('sets JAVA_HOME first on the path and expands ${workspaceFolder}', () => {
    const env = antEnvironment({ PATH: '/usr/bin', HOME: '/h' }, '/jdk21', { HYBRIS_OPT_CONFIG_DIR: '${workspaceFolder}/config/_local' }, '/repo');
    expect(env.JAVA_HOME).toBe('/jdk21');
    expect(env.PATH).toBe(`${path.join('/jdk21', 'bin')}${path.delimiter}/usr/bin`);
    expect(env.HYBRIS_OPT_CONFIG_DIR).toBe('/repo/config/_local');
    expect(env.HOME).toBe('/h');
  });
});
