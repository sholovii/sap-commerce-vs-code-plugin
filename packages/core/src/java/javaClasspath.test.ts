import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, onTestFinished } from 'vitest';
import { discoverProject } from '../project/discovery';
import {
  classpathFingerprint,
  javaClasspath,
  javaRuntimes,
  javaSeName,
  javaSettings,
  javaTestSettings,
  jdkVersion,
  libraryName,
  platformJavaVersion,
  UNIT_TEST_CONFIG,
  withHeap,
} from './javaClasspath';
import { findLayoutsInFolder } from '../project/layout';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const model = discoverProject(findLayoutsInFolder(shop)[0]!);
const relative = (p: string) => path.relative(shop, p).split(path.sep).join('/');

describe('javaClasspath', () => {
  const classpath = javaClasspath(model);

  it('lists the sources of our own extensions only', () => {
    expect(classpath.sourceFolders.map(relative)).toEqual(
      expect.arrayContaining(['hybris/bin/custom/shop/shopcore/src', 'hybris/bin/custom/shop/shopcore/testsrc', 'hybris/bin/custom/shop/shopcore/gensrc']),
    );
    expect(classpath.sourceFolders.some((f) => f.includes(`${path.sep}platform${path.sep}`) || f.includes(`${path.sep}modules${path.sep}`))).toBe(false);
    expect(classpath.resourceFolders.map(relative)).toContain('hybris/bin/custom/shop/shopcore/resources');
  });

  it('names a jar\'s library without its version', () => {
    expect(libraryName('commons-lang3-3.18.0.jar')).toBe('commons-lang3');
    expect(libraryName('jackson-core-2.13.4.jar')).toBe('jackson-core');
    expect(libraryName('log4j-1.2-api-2.24.3.jar')).toBe('log4j-1.2-api');
    expect(libraryName('log4j-1.2.17.jar')).toBe('log4j');
    expect(libraryName('bcprov-jdk18on-1.78.jar')).toBe('bcprov-jdk18on');
    expect(libraryName('guava-33.0.0-jre.jar')).toBe('guava');
    expect(libraryName('models.jar')).toBe('models');
  });
});

describe('javaClasspath of SAP web sources and library versions', () => {
  // A platform with core, a module addon with web sources only, and a custom extension with an
  // older copy of a platform library.
  const root = mkdtempSync(path.join(tmpdir(), 'hybris-classpath-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const file = (relative: string, text = '') => {
    const full = path.join(root, ...relative.split('/'));
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  };
  const info = (name: string, requires: string[] = []) =>
    `<extensioninfo><extension name="${name}">${requires.map((r) => `<requires-extension name="${r}"/>`).join('')}<coremodule packageroot="x"/></extension></extensioninfo>`;
  file('hybris/bin/platform/build.number', 'version=2211-jdk21.11\nversion.api=2211-jdk21\n');
  file('hybris/bin/platform/project.properties');
  file('hybris/bin/platform/extensions.xml', '<extensions><extension name="core"/></extensions>');
  file('hybris/bin/platform/ext/core/extensioninfo.xml', info('core'));
  file('hybris/bin/platform/ext/core/lib/commons-lang3-3.18.0.jar');
  file('hybris/bin/modules/acc/someaddon/extensioninfo.xml', info('someaddon'));
  file('hybris/bin/modules/acc/someaddon/acceleratoraddon/web/src/a/A.java', 'package a; class A {}');
  file('hybris/bin/custom/mine/extensioninfo.xml', info('mine', ['someaddon']));
  file('hybris/bin/custom/mine/lib/commons-lang3-3.4.jar');
  file('hybris/bin/custom/mine/src/b/B.java', 'package b; class B {}');
  file('hybris/config/localextensions.xml', '<hybrisconfig><extensions><path dir="${HYBRIS_BIN_DIR}"/><extension name="mine"/></extensions></hybrisconfig>');
  const classpath = javaClasspath(discoverProject(findLayoutsInFolder(root)[0]!));
  const rel = (p: string) => path.relative(root, p).split(path.sep).join('/');

  it('lists the web sources of SAP addons and keeps the platform\'s version of a library', () => {
    expect(classpath.sapSourceFolders.map(rel)).toEqual(['hybris/bin/modules/acc/someaddon/acceleratoraddon/web/src']);
    expect(classpath.jars.map(rel).filter((j) => j.includes('commons-lang3'))).toEqual(['hybris/bin/platform/ext/core/lib/commons-lang3-3.18.0.jar']);
  });

  it('reads the platform\'s Java version', () => {
    expect(platformJavaVersion(path.join(root, 'hybris/bin/platform'))).toBe(21);
    file('p17/build.number', 'version=2211.42\nversion.api=2211\n');
    expect(platformJavaVersion(path.join(root, 'p17'))).toBe(17);
    file('p2205/build.number', 'version=2205.18\n');
    expect(platformJavaVersion(path.join(root, 'p2205'))).toBe(17);
    file('p2105/build.number', 'version=2105.15\n');
    expect(platformJavaVersion(path.join(root, 'p2105'))).toBe(11);
    file('p1905/build.number', 'version=1905.30\n');
    expect(platformJavaVersion(path.join(root, 'p1905'))).toBeUndefined();
    expect(platformJavaVersion(path.join(root, 'nowhere'))).toBeUndefined();
  });
});

describe('javaSettings', () => {
  const classpath = {
    sourceFolders: ['/ws/hybris/bin/custom/a/src', '/elsewhere/b/src'],
    jars: ['/ws/hybris/bin/platform/bootstrap/bin/models.jar', '/ws/hybris/bin/platform/ext/core/lib/spring-beans.jar'],
    sapSourceFolders: ['/ws/hybris/bin/modules/acc/storefrontcommons/commonweb/src'],
    classFolders: [{ extension: 'commerceservices', dir: '/ws/hybris/bin/modules/cs/classes', sources: '/ws/hybris/bin/modules/cs/src' }],
    sources: { '/ws/hybris/bin/platform/bootstrap/bin/models.jar': '/ws/hybris/bin/platform/bootstrap/gensrc' },
    resourceFolders: ['/ws/hybris/bin/custom/a/resources'],
    ownJars: [],
  };

  it('writes paths inside the workspace relative, others absolute, and keeps exclusions', () => {
    const { settings, skippedSourceFolders } = javaSettings({
      workspaceFolder: '/ws',
      classpath,
      packed: [{ jar: '/storage/commerceservices.jar', sources: '/ws/hybris/bin/modules/cs/src' }],
      exclusions: ['**/node_modules/**', '**/js-storefront/**'],
    });
    expect(settings['java.project.sourcePaths']).toEqual(['hybris/bin/custom/a/src', 'hybris/bin/modules/acc/storefrontcommons/commonweb/src']);
    expect(skippedSourceFolders).toEqual(['/elsewhere/b/src']);
    expect(settings['java.project.referencedLibraries']).toEqual({
      include: ['hybris/bin/platform/bootstrap/bin/models.jar', 'hybris/bin/platform/ext/core/lib/spring-beans.jar', '/storage/commerceservices.jar'],
      sources: { 'hybris/bin/platform/bootstrap/bin/models.jar': 'hybris/bin/platform/bootstrap/gensrc', '/storage/commerceservices.jar': 'hybris/bin/modules/cs/src' },
    });
    expect(settings['java.import.exclusions']).toEqual(['**/node_modules/**', '**/js-storefront/**', '**/hybris/**']);
    expect(settings['java.import.gradle.enabled']).toBe(false);
    expect(settings['java.project.resourceFilters']).toEqual(['node_modules', '\\.git', 'sys_\\w+', '.+\\.log(\\.\\d+)?']);
    expect(settings['java.jdt.ls.vmargs']).toMatch(/-Xmx4G/);
  });

  it('raises the heap only when it is below 4 GB', () => {
    expect(withHeap(undefined)).toMatch(/-XX:\+UseParallelGC .*-Xmx4G -Xms100m/);
    expect(withHeap('-Xmx2048m -Dfoo=1')).toBe('-Xmx4G -Dfoo=1');
    expect(withHeap('-Xmx6G')).toBeUndefined();
    expect(withHeap('-Dfoo=1')).toBe('-Dfoo=1 -Xmx4G');
  });

  it('changes the fingerprint when the classpath changes', () => {
    expect(classpathFingerprint(classpath)).toBe(classpathFingerprint({ ...classpath }));
    expect(classpathFingerprint(classpath)).not.toBe(classpathFingerprint({ ...classpath, jars: [...classpath.jars, '/x.jar'] }));
  });
});

describe('javaTestSettings', () => {
  const classpath = { sourceFolders: [], sapSourceFolders: [], jars: [], classFolders: [], sources: {}, ownJars: [], resourceFolders: ['/ws/hybris/bin/custom/a/resources'] };
  const ours = {
    name: UNIT_TEST_CONFIG,
    workingDirectory: '/ws/hybris/bin/platform',
    classPaths: ['/ws/hybris/bin/platform/ext/core/resources', '/ws/hybris/bin/custom/a/resources'],
  };

  it('runs unit tests in the platform folder with our resources on the classpath', () => {
    expect(javaTestSettings({ platformDir: '/ws/hybris/bin/platform', classpath, existing: {} })).toEqual({
      'java.test.config': [ours],
      'java.test.defaultConfig': UNIT_TEST_CONFIG,
    });
  });

  it('keeps the user\'s configurations and default, and replaces ours', () => {
    const mine = { name: 'mine', vmArgs: ['-ea'] };
    const settings = javaTestSettings({ platformDir: '/ws/hybris/bin/platform', classpath, existing: [mine, { name: UNIT_TEST_CONFIG, workingDirectory: '/old' }], defaultConfig: 'mine' });
    expect(settings).toEqual({ 'java.test.config': [mine, ours], 'java.test.defaultConfig': 'mine' });
    expect(javaTestSettings({ platformDir: undefined, classpath, existing: mine })['java.test.config']).toEqual([
      mine,
      { name: UNIT_TEST_CONFIG, classPaths: ['/ws/hybris/bin/custom/a/resources'] },
    ]);
  });
});

describe('the JDK', () => {
  it('reads a JDK\'s version from its release file', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'jdk-'));
    onTestFinished(() => rmSync(home, { recursive: true, force: true }));
    writeFileSync(path.join(home, 'release'), 'IMPLEMENTOR="SAP SE"\nJAVA_VERSION="21.0.9"\n');
    expect(jdkVersion(home)).toBe(21);
    writeFileSync(path.join(home, 'release'), 'JAVA_VERSION="1.8.0_292"\n');
    expect(jdkVersion(home)).toBe(8);
    expect(jdkVersion(path.join(home, 'none'))).toBeUndefined();
  });

  it('makes the JDK the default runtime and keeps the others', () => {
    expect(javaSeName(8)).toBe('JavaSE-1.8');
    expect(javaRuntimes('/jdk21', 21, [{ name: 'JavaSE-17', path: '/jdk17', default: true }, { name: 'JavaSE-21', path: '/old21' }])).toEqual([
      { name: 'JavaSE-17', path: '/jdk17' },
      { name: 'JavaSE-21', path: '/jdk21', default: true },
    ]);
    expect(javaRuntimes('/jdk21', 21, undefined)).toEqual([{ name: 'JavaSE-21', path: '/jdk21', default: true }]);
  });
});

describe('java.project.resourceFilters', () => {
  // Red Hat Java matches the whole name of each file and folder against the joined patterns.
  const filters = javaSettings({ workspaceFolder: '/ws', classpath: { sourceFolders: [], sapSourceFolders: [], jars: [], classFolders: [], sources: {}, ownJars: [], resourceFolders: [] }, packed: [] })
    .settings['java.project.resourceFilters'] as string[];
  const filtered = (name: string) => new RegExp(`^(?:${filters.join('|')})$`).test(name);

  it('leaves out the media store and log files, not packages named data or log', () => {
    expect(['sys_master', 'sys_junit', 'console-20260101.log', 'solr.log.3', 'java_gc.log.1'].filter(filtered)).toHaveLength(5);
    expect(['data', 'log', 'media', 'temp', 'ProductData.java', 'LogService.java', 'logback.xml', 'catalog'].filter(filtered)).toEqual([]);
  });

  it('keeps the user\'s filters', () => {
    const settings = javaSettings({
      workspaceFolder: '/ws',
      classpath: { sourceFolders: [], sapSourceFolders: [], jars: [], classFolders: [], sources: {}, ownJars: [], resourceFolders: [] },
      packed: [],
      resourceFilters: ['node_modules', 'js-storefront'],
    }).settings;
    expect(settings['java.project.resourceFilters']).toEqual(['node_modules', 'js-storefront', 'sys_\\w+', '.+\\.log(\\.\\d+)?']);
  });
});
