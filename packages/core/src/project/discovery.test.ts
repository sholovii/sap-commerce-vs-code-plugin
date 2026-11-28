import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverProject } from './discovery';
import { detectLayouts, type HybrisLayout } from './layout';

const fixtures = path.resolve(import.meta.dirname, '../../../../fixtures');

function layoutOf(hybrisDir: string): HybrisLayout {
  const markers = [
    path.join(hybrisDir, 'bin', 'platform', 'project.properties'),
    path.join(hybrisDir, 'config', 'localextensions.xml'),
  ].filter((file) => existsSync(file));
  const [layout] = detectLayouts(markers);
  return layout!;
}

describe('discoverProject on fixtures/shop', () => {
  const project = discoverProject(layoutOf(path.join(fixtures, 'shop', 'hybris')));
  const byName = new Map(project.extensions.map((e) => [e.name, e]));

  it('loads platform, listed, autoloaded and required extensions in load order', () => {
    expect(project.extensions.map((e) => e.name)).toEqual([
      'core',
      'catalog',
      'backoffice',
      'commerceservices',
      'commercefacades',
      'shopcore',
      'shopbackoffice',
      'shopextras',
      'shopfacades',
      'shopocc',
    ]);
  });

  it('says why each extension is loaded', () => {
    expect(Object.fromEntries(project.extensions.map((e) => [e.name, e.reason]))).toEqual({
      core: 'platform',
      catalog: 'platform',
      backoffice: 'required',
      commerceservices: 'required',
      commercefacades: 'listed',
      shopcore: 'listed',
      shopbackoffice: 'listed',
      shopextras: 'autoload',
      shopfacades: 'listed',
      shopocc: 'listed',
    });
    expect(byName.get('commerceservices')?.requiredBy).toBe('commercefacades');
  });

  it("doesn't load extensions nothing asks for", () => {
    expect(byName.has('unusedservices')).toBe(false);
    expect(project.availableCount).toBe(11);
  });

  it('knows where each extension lives', () => {
    expect(byName.get('core')?.area).toBe('platform');
    expect(byName.get('commercefacades')?.area).toBe('modules');
    expect(byName.get('shopocc')?.area).toBe('custom');
    expect(byName.get('shopocc')?.webModule).toEqual({ webRoot: '/shopocc' });
    expect(byName.get('shopcore')?.coreModule?.packageRoot).toBe('com.example.shop.core');
  });

  it('has no problems', () => {
    expect(project.problems).toEqual([]);
  });
});

describe('discoverProject on fixtures/custom-only', () => {
  const project = discoverProject(layoutOf(path.join(fixtures, 'custom-only', 'core-customize', 'hybris')));

  it('loads the custom extensions it has', () => {
    expect(project.layout.platformDir).toBeUndefined();
    expect(project.extensions.map((e) => e.name)).toEqual(['shopcore']);
  });

  it('reports the missing SAP extensions as information only', () => {
    expect(project.problems.map(({ severity, code }) => ({ severity, code }))).toEqual([
      { severity: 'info', code: 'missing-extension' },
      { severity: 'info', code: 'missing-required-extension' },
    ]);
  });
});

describe('discoverProject edge cases', () => {
  let root: string;
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  /** Writes a small project; keys are paths below the hybris folder. */
  function project(files: Record<string, string>): HybrisLayout {
    root = mkdtempSync(path.join(os.tmpdir(), 'vscode-hybris-'));
    const hybris = path.join(root, 'hybris');
    for (const [file, text] of Object.entries({ 'bin/platform/project.properties': '', ...files })) {
      const full = path.join(hybris, file);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
    return layoutOf(hybris);
  }
  const extension = (name: string, ...requires: string[]) =>
    `<extensioninfo><extension name="${name}">${requires.map((r) => `<requires-extension name="${r}"/>`).join('')}</extension></extensioninfo>`;
  const localExtensions = (body: string, attributes = '') =>
    `<hybrisconfig><extensions${attributes}>${body}</extensions></hybrisconfig>`;

  it('warns about missing extensions when the platform is installed', () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}"/><extension name="nope"/><extension name="a"/>'),
        'bin/custom/a/extensioninfo.xml': extension('a', 'alsonope'),
      }),
    );
    expect(result.extensions.map((e) => e.name)).toEqual(['a']);
    expect(result.problems.map(({ severity, code }) => `${severity} ${code}`)).toEqual([
      'warning missing-extension',
      'warning missing-required-extension',
    ]);
    expect(result.problems[0]?.range).toBeDefined();
  });

  it('skips platform extensions when <extensions autoload="false">', () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<extension name="core"/>', ' autoload="false"'),
        'bin/platform/ext/core/extensioninfo.xml': extension('core'),
        'bin/platform/ext/catalog/extensioninfo.xml': extension('catalog'),
      }),
    );
    expect(result.extensions.map((e) => `${e.name}:${e.reason}`)).toEqual(['core:listed']);
  });

  it('follows a linked custom folder, keeping the path through the link, and survives a loop', () => {
    const layout = project({
      'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}" autoload="false"/><extension name="mine"/>'),
      '../elsewhere/extensions/mine/extensioninfo.xml': extension('mine'),
    });
    symlinkSync(path.join(root, 'elsewhere', 'extensions'), path.join(root, 'hybris', 'bin', 'custom'));
    symlinkSync(path.join(root, 'elsewhere'), path.join(root, 'elsewhere', 'extensions', 'loop'));
    const result = discoverProject(layout);
    expect(result.extensions.map((e) => `${e.name}:${path.relative(root, e.dir)}`)).toEqual([`mine:${path.join('hybris', 'bin', 'custom', 'mine')}`]);
    expect(result.problems).toEqual([]);
  });

  it('respects the depth limit of a scan path', () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}/custom" autoload="true" depth="1"/>'),
        'bin/custom/shallow/extensioninfo.xml': extension('shallow'),
        'bin/custom/group/deep/extensioninfo.xml': extension('deep'),
      }),
    );
    expect(result.extensions.map((e) => e.name)).toEqual(['shallow']);
  });

  it('uses the first of two extensions with the same name and warns', () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}" autoload="true"/>'),
        'bin/custom/one/twin/extensioninfo.xml': extension('twin'),
        'bin/custom/two/twin/extensioninfo.xml': extension('twin'),
      }),
    );
    expect(result.extensions.map((e) => path.relative(root, e.dir))).toEqual([path.join('hybris', 'bin', 'custom', 'one', 'twin')]);
    expect(result.problems).toMatchObject([{ code: 'duplicate-extension', severity: 'warning' }]);
  });

  it('reports dependency cycles', () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}" autoload="true"/>'),
        'bin/custom/a/extensioninfo.xml': extension('a', 'b'),
        'bin/custom/b/extensioninfo.xml': extension('b', 'a'),
      }),
    );
    expect(result.extensions).toHaveLength(2);
    expect(result.problems).toMatchObject([{ code: 'dependency-cycle', severity: 'error' }]);
  });

  it('loads only platform extensions without localextensions.xml', () => {
    const result = discoverProject(project({ 'bin/platform/ext/core/extensioninfo.xml': extension('core') }));
    expect(result.extensions.map((e) => e.name)).toEqual(['core']);
    expect(result.problems).toMatchObject([{ code: 'missing-localextensions', severity: 'info' }]);
  });

  it("doesn't look inside extensions or hidden folders", () => {
    const result = discoverProject(
      project({
        'config/localextensions.xml': localExtensions('<path dir="${HYBRIS_BIN_DIR}" autoload="true"/>'),
        'bin/custom/outer/extensioninfo.xml': extension('outer'),
        'bin/custom/outer/inner/extensioninfo.xml': extension('inner'),
        'bin/custom/.hidden/extensioninfo.xml': extension('hidden'),
      }),
    );
    expect(result.extensions.map((e) => e.name)).toEqual(['outer']);
  });
});
