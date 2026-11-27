import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectLayouts } from './layout';
import { parseLocalExtensions } from './localExtensions';
import { LineIndex } from '../text';

const hybris = path.resolve('/work/hybris');
const [layout] = detectLayouts([
  path.join(hybris, 'bin', 'platform', 'project.properties'),
  path.join(hybris, 'config', 'localextensions.xml'),
]);
const file = path.join(hybris, 'config', 'localextensions.xml');
const parse = (extensions: string, attributes = '') =>
  parseLocalExtensions(`<hybrisconfig><extensions${attributes}>${extensions}</extensions></hybrisconfig>`, file, layout!);

describe('parseLocalExtensions', () => {
  it('loads platform extensions unless <extensions autoload="false">', () => {
    expect(parse('').platformAutoload).toBe(true);
    expect(parse('', ' autoload="false"').platformAutoload).toBe(false);
  });

  it('reads scan paths; autoload defaults to false', () => {
    const { paths } = parse(
      '<path dir="${HYBRIS_BIN_DIR}"/><path dir="${HYBRIS_BIN_DIR}/custom/auto" autoload="true" depth="2"/>',
    );
    expect(paths.map(({ dir, autoload, depth }) => ({ dir, autoload, depth }))).toEqual([
      { dir: path.join(hybris, 'bin'), autoload: false, depth: undefined },
      { dir: path.join(hybris, 'bin', 'custom', 'auto'), autoload: true, depth: 2 },
    ]);
  });

  it('reads extensions listed by name and by folder', () => {
    const text = '<extension name="shopcore"/><extension dir="${HYBRIS_BIN_DIR}/custom/shop/shopocc"/>';
    const { extensions } = parse(text);
    expect(extensions.map(({ name, dir }) => ({ name, dir }))).toEqual([
      { name: 'shopcore', dir: undefined },
      { name: undefined, dir: path.join(hybris, 'bin', 'custom', 'shop', 'shopocc') },
    ]);
  });

  it('resolves relative folders from the platform folder', () => {
    const { extensions } = parse('<extension dir="../custom/shop/shopocc"/>');
    expect(extensions[0]?.dir).toBe(path.join(hybris, 'bin', 'custom', 'shop', 'shopocc'));
  });

  it('expands the platform variables', () => {
    const { paths } = parse('<path dir="${HYBRIS_CONFIG_DIR}/extra"/><path dir="${platformhome}/ext"/>');
    expect(paths.map((p) => p.dir)).toEqual([path.join(hybris, 'config', 'extra'), path.join(hybris, 'bin', 'platform', 'ext')]);
  });

  it('reports unknown variables and skips the entry', () => {
    const result = parse('<path dir="${NOT_A_REAL_VARIABLE_FOR_TESTS}/x"/>');
    expect(result.paths).toEqual([]);
    expect(result.problems).toMatchObject([{ code: 'unknown-variable', severity: 'warning', file }]);
  });

  it('records where each listed extension is, for diagnostics', () => {
    const text = '<extension name="shopcore"/>';
    const full = `<hybrisconfig><extensions>${text}</extensions></hybrisconfig>`;
    const [entry] = parseLocalExtensions(full, file, layout!).extensions;
    const lines = new LineIndex(full);
    expect(full.slice(lines.offsetAt(entry!.valueRange.start), lines.offsetAt(entry!.valueRange.end))).toBe('shopcore');
  });

  it('reports a file without <extensions>', () => {
    expect(parseLocalExtensions('<hybrisconfig/>', file, layout!).problems).toMatchObject([{ code: 'invalid-file' }]);
  });
});
