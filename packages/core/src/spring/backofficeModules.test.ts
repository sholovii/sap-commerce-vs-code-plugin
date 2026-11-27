import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { LoadedExtension, ProjectModel } from '../project/discovery';
import { SpringIndex, springContextsOf, springResources } from './springIndex';
import { parseSpringXml, type SpringFile } from './springXml';
import { readText } from '../readText';

const beans = (body: string) => `<beans xmlns="http://www.springframework.org/schema/beans">${body}</beans>`;

/** The temporary folders made here, removed once the file's tests are done. */
const temporary: string[] = [];
afterAll(() => temporary.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A small Backoffice in a temporary folder: the Backoffice web app, a copy of it, a storefront and two modules. */
function backofficeProject(): ProjectModel {
  const root = mkdtempSync(path.join(tmpdir(), 'backoffice-modules-'));
  temporary.push(root);
  const write = (relative: string, text: string) => {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const webXml = (config: string) => `<web-app><context-param><param-name>contextConfigLocation</param-name><param-value>${config}</param-value></context-param></web-app>`;
  const extension = (name: string, area: LoadedExtension['area'], extra: Partial<LoadedExtension> = {}): LoadedExtension => ({
    name,
    dir: path.join(root, 'bin', area === 'custom' ? 'custom' : 'modules', name),
    file: '',
    area,
    requires: [],
    requiresAt: [],
    nameRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
    requiredByAll: false,
    meta: {},
    reason: 'listed',
    ...extra,
  });
  const backoffice = extension('backoffice', 'modules', { webModule: { webRoot: '/backoffice' } });
  const copy = extension('shopbackofficeapp', 'custom', { webModule: { webRoot: '/shopbo' } });
  const storefront = extension('shopstorefront', 'custom', { webModule: { webRoot: '/shop' } });
  const pcm = extension('pcmbackoffice', 'modules', { meta: { 'backoffice-module': 'true' } });
  const own = extension('shopbackoffice', 'custom', { meta: { 'backoffice-module': 'true' } });
  const aggregator = '<import resource="classpath:/META-INF/cockpit-module-aggregator-spring.xml"/>';
  for (const app of [backoffice, copy]) {
    write(path.relative(root, path.join(app.dir, 'web/webroot/WEB-INF/web.xml')), webXml('WEB-INF/app-web-spring.xml'));
    write(path.relative(root, path.join(app.dir, 'web/webroot/WEB-INF/app-web-spring.xml')), beans(`${aggregator}<bean id="${app.name}Bean" class="A"/>`));
  }
  write(path.relative(root, path.join(storefront.dir, 'web/webroot/WEB-INF/web.xml')), webXml('WEB-INF/storefront-web-spring.xml'));
  write(path.relative(root, path.join(storefront.dir, 'web/webroot/WEB-INF/storefront-web-spring.xml')), beans('<bean id="storefrontBean" class="S"/>'));
  write(path.relative(root, path.join(pcm.dir, 'resources/pcmbackoffice-backoffice-spring.xml')), beans('<bean id="pcmBean" class="P"/>'));
  write(path.relative(root, path.join(own.dir, 'resources/shopbackoffice-backoffice-spring.xml')), beans('<bean id="ownBean" class="O" parent="pcmBean"/>'));
  const layout = { hybrisDir: root, binDir: path.join(root, 'bin'), customDir: path.join(root, 'bin/custom'), configDir: path.join(root, 'config') };
  return { layout, extensions: [backoffice, pcm, copy, storefront, own], available: [], availableCount: 5, problems: [], durationMs: 0 };
}

describe('Backoffice modules', () => {
  const project = backofficeProject();
  const parsed = new Map<string, SpringFile>();
  const parse = (file: string, extension: string) => {
    let spring = parsed.get(file);
    if (!spring) parsed.set(file, (spring = parseSpringXml(readText(file), file, extension)));
    return spring;
  };
  const readImports = (file: string, extension: string) => parse(file, extension).imports.map((i) => i.resource);
  const resources = springResources(project, readImports);
  const contexts = springContextsOf(project, readImports, resources);
  const named = (file: string) => path.basename(file);

  it('are read in every Backoffice web context, after its own files, in load order', () => {
    expect(contexts.find((c) => c.id === 'web:backoffice')!.files.map(named)).toEqual(['app-web-spring.xml', 'pcmbackoffice-backoffice-spring.xml', 'shopbackoffice-backoffice-spring.xml']);
    expect(contexts.find((c) => c.id === 'web:shopbackofficeapp')!.backofficeModules).toBe(true);
    expect(contexts.find((c) => c.id === 'web:shopbackofficeapp')!.files.map(named)).toContain('shopbackoffice-backoffice-spring.xml');
    // Not in other web contexts.
    expect(contexts.find((c) => c.id === 'web:shopstorefront')!.files.map(named)).toEqual(['storefront-web-spring.xml']);
  });

  it('see each other\'s beans and the Backoffice\'s, and are read in its context', () => {
    const index = new SpringIndex(contexts, parsed, () => true, { resources, parse });
    const ownFile = [...parsed.keys()].find((f) => f.endsWith('shopbackoffice-backoffice-spring.xml'))!;
    expect(index.contextsOf(ownFile)).toEqual(['web:backoffice', 'web:shopbackofficeapp']);
    expect(index.resolve('web:backoffice', 'pcmBean')?.bean?.id).toBe('pcmBean');
    expect(index.resolve('web:shopbackofficeapp', 'ownBean')?.bean?.parent).toBe('pcmBean');
  });
});
