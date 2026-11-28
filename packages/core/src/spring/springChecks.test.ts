import { describe, expect, it } from 'vitest';
import { checkSpring, type SpringCheckContext } from './springChecks';
import { SpringIndex, type Resolved, type SpringContext, type SpringResources } from './springIndex';
import { parseSpringXml } from './springXml';

const beans = (body: string) => `<beans xmlns="http://www.springframework.org/schema/beans">${body}</beans>`;

/** An index of files given as text, with imports that resolve to the files named in `onDisk`. */
function indexOf(
  files: Record<string, { extension: string; text: string }>,
  contexts: SpringContext[],
  onDisk: string[] = Object.keys(files),
  dependsOn: (extension: string, dependency: string) => boolean = () => true,
) {
  const parsed = new Map(Object.entries(files).map(([file, f]) => [file, parseSpringXml(f.text, file, f.extension)]));
  const resolveAll = (value: string): Resolved[] => {
    const file = `/${value.replace(/^classpath\*?:/, '').replace(/^\/+/, '')}`;
    return onDisk.includes(file) ? [{ file, extension: files[file]?.extension ?? 'x' }] : [];
  };
  const resources: SpringResources = {
    resolveAll,
    expand: (roots) => roots.map((r) => r.file),
    importResource: (value) => resolveAll(value),
    resolveImport: (resource) => resolveAll(resource),
    extensionOf: () => 'x',
  };
  return new SpringIndex(contexts, parsed, dependsOn, { resources });
}

const own: SpringCheckContext = { isOwn: (e) => e === 'shop', platformInstalled: true, xmlInJar: (resource) => (resource === 'META-INF/cockpit-spring.xml' ? '/lib/cockpit.jar' : undefined) };

describe('Spring checks', () => {
  const core: SpringContext = { id: 'core', kind: 'core', label: 'core context', files: ['/sap.xml', '/shop.xml'] };
  const files = {
    '/sap.xml': { extension: 'core', text: beans('<bean id="modelService" class="M"/><alias name="modelService" alias="defaultModelService"/>') },
    '/shop.xml': {
      extension: 'shop',
      text: beans(
        '<bean id="a" class="A" parent="abstractThing"><property name="m" ref="modelService"/><property name="s" ref="messageSource"/></bean>' +
          '<bean id="b" class="B" depends-on="a, missingOne" p:x-ref="defaultModelService" xmlns:p="http://www.springframework.org/schema/p"/>' +
          '<alias name="nowhere" alias="somewhere"/>',
      ),
    },
  };

  it('report names no bean or alias of the context has, and only in your own files', () => {
    const problems = checkSpring(indexOf(files, [core]), own);
    expect(problems.map((p) => `${p.code} ${p.severity} ${p.message}`)).toEqual([
      'unknown-bean error No Spring bean or alias "abstractThing" in the core context',
      'unknown-bean error No Spring bean or alias "missingOne" in the core context',
      // An alias to a missing bean is accepted until something uses it.
      'unknown-bean warning No Spring bean or alias "nowhere" in the core context',
    ]);
    expect(problems.every((p) => p.location.file === '/shop.xml' && p.data?.context === 'core')).toBe(true);
    // Not without the platform, which most beans come from.
    expect(checkSpring(indexOf(files, [core]), { ...own, platformInstalled: false })).toEqual([]);
  });

  it('warn about a name only some of the contexts that read the file have', () => {
    const web = (name: string, file: string): SpringContext => ({ id: `web:${name}`, kind: 'web', label: `${name} web context`, extension: name, parent: 'core', files: [file, '/shared.xml'] });
    const index = indexOf(
      {
        '/sap.xml': files['/sap.xml'],
        '/a-web.xml': { extension: 'shop', text: beans('<bean id="cartFacade" class="C"/>') },
        '/b-web.xml': { extension: 'shop', text: beans('<bean id="other" class="O"/>') },
        '/shared.xml': { extension: 'shop', text: beans('<bean id="x" class="X"><property name="c" ref="cartFacade"/><property name="s" ref="servletContext"/></bean>') },
      },
      [{ ...core, files: ['/sap.xml'] }, web('a', '/a-web.xml'), web('b', '/b-web.xml')],
    );
    const problems = checkSpring(index, own);
    expect(problems.map((p) => `${p.code} ${p.message}`)).toEqual(['bean-not-in-every-context "cartFacade" is in the a web context, but not in the b web context, which reads this file too']);
    expect(problems[0]!.data?.context).toBe('web:b');
  });

  it("don't check names where a context reads XML from a jar, and report imports of files that aren't there", () => {
    const index = indexOf(
      {
        '/sap.xml': files['/sap.xml'],
        '/backoffice.xml': { extension: 'shop', text: beans('<import resource="classpath:/META-INF/cockpit-spring.xml"/><bean id="w" class="W" parent="widgetEngine"/>') },
        '/broken.xml': { extension: 'shop', text: beans('<import resource="classpath:/shop/gone-spring.xml"/><import resource="classpath*:/shop/*-spring.xml"/><bean id="q" class="Q" parent="unknownToo"/>') },
      },
      [
        { ...core, files: ['/sap.xml'] },
        { id: 'web:backoffice', kind: 'web', label: 'backoffice web context', extension: 'backoffice', parent: 'core', files: ['/backoffice.xml'] },
        { id: 'web:broken', kind: 'web', label: 'broken web context', extension: 'broken', parent: 'core', files: ['/broken.xml'] },
      ],
    );
    // A file that isn't there hides no beans, so the broken context's names are still checked.
    expect(checkSpring(index, own).map((p) => `${p.code} ${p.location.file} ${p.message}`)).toEqual([
      'missing-import /broken.xml No file for the import "classpath:/shop/gone-spring.xml": Spring stops here when it starts',
      'unknown-bean /broken.xml No Spring bean or alias "unknownToo" in the broken web context',
    ]);
    // Without knowing the jars, imports aren't checked.
    expect(checkSpring(index, { ...own, xmlInJar: undefined })).toEqual([]);
  });

  it('report a bean class that is nowhere, with the classes of the same simple name', () => {
    const index = indexOf(
      {
        '/sap.xml': { extension: 'core', text: beans('<bean id="gone" class="de.hybris.Gone"/>') },
        '/shop.xml': {
          extension: 'shop',
          text: beans(
            '<bean id="a" class="com.shop.Present"/><bean id="b" class="com.shop.old.Mover"/><bean id="c" class="java.util.HashMap"/>' +
              '<bean id="d" class="${shop.class}"/><bean id="e" parent="a"/><bean id="f" class="com.shop.Nowhere"/>',
          ),
        },
      },
      [core],
    );
    const known = new Set(['com.shop.Present', 'com.shop.Mover', 'com.other.Mover']);
    const problems = checkSpring(index, { ...own, classExists: (name) => known.has(name), classesNamed: (simple) => [...known].filter((k) => k.endsWith(`.${simple}`)) });
    expect(problems.map((p) => `${p.code} ${p.message} ${(p.data?.replacements ?? []).join(',')}`)).toEqual([
      'unknown-class No class "com.shop.old.Mover" in the project\'s sources, jars or generated classes com.other.Mover,com.shop.Mover',
      'unknown-class No class "com.shop.Nowhere" in the project\'s sources, jars or generated classes ',
    ]);
    // The location is the class attribute's value.
    expect(problems[0]!.location.range.start.character).toBeGreaterThan(0);
  });

  it('report a name used twice in one <beans> element, but not in separate profiles', () => {
    const text =
      '<beans xmlns="http://www.springframework.org/schema/beans" xmlns:util="http://www.springframework.org/schema/util">\n' +
      '<bean id="a" class="A"/>\n<bean id="b" name="a" class="B"/>\n<util:map id="m"/>\n<util:map id="m"/>\n' +
      // An adapter beside the channel it uses, as Spring Integration has it.
      '<int:channel id="scan" xmlns:int="http://www.springframework.org/schema/integration"/><file:inbound-channel-adapter id="scan" xmlns:file="x"/>\n' +
      '<beans profile="dev"><bean id="p" class="P"/></beans>\n<beans profile="prod"><bean id="p" class="P"/></beans>\n</beans>';
    const problems = checkSpring(indexOf({ '/shop.xml': { extension: 'shop', text } }, [{ ...core, files: ['/shop.xml'] }]), own);
    expect(problems.map((p) => `${p.severity} ${p.location.range.start.line} ${p.message}`)).toEqual([
      'error 2 "a" is already a bean of this <beans> element (line 2): Spring stops here when it starts',
      'warning 4 "m" is defined again in this <beans> element: this one replaces the one on line 4',
    ]);
  });

  it('report a property no setter of the bean\'s class (or its parent\'s) takes, when that can be told', () => {
    const text = beans(
      '<bean id="base" abstract="true" class="com.shop.Base"><property name="anything" value="1"/></bean>' +
        '<bean id="a" class="com.shop.A" p:typo="1" p:service-ref="modelService" xmlns:p="http://www.springframework.org/schema/p"><property name="name" value="x"/><property name="nmae" value="x"/><property name="map[key]" value="x"/></bean>' +
        '<bean id="child" parent="base"><property name="nmae" value="x"/></bean>' +
        '<bean id="made" class="com.shop.Factory" factory-method="create"><property name="whatever" value="x"/></bean>' +
        '<bean id="unknown" class="com.shop.Unknown"><property name="whatever" value="x"/></bean>',
    );
    const setters: Record<string, string[]> = { 'com.shop.A': ['name', 'service'], 'com.shop.Base': ['name'] };
    const hasSetter = (className: string, property: string) => (setters[className] ? setters[className]!.includes(property) : undefined);
    const problems = checkSpring(indexOf({ '/sap.xml': files['/sap.xml'], '/shop.xml': { extension: 'shop', text } }, [core]), { ...own, hasSetter });
    expect(problems.map((p) => `${p.code} ${p.severity} ${p.message}`)).toEqual([
      'unknown-property warning No setter for "nmae" in com.shop.A or its supertypes',
      'unknown-property warning No setter for "typo" in com.shop.A or its supertypes',
      // A child bean takes its parent's class.
      'unknown-property warning No setter for "nmae" in com.shop.Base or its supertypes',
    ]);
    // A p: attribute's location is its name.
    const typo = problems[1]!;
    expect(text.split('\n')[typo.location.range.start.line]!.slice(typo.location.range.start.character, typo.location.range.end.character)).toBe('typo');
  });

  it('take a context whose roots are in a jar, or have a placeholder, as known only in part', () => {
    expect(checkSpring(indexOf(files, [{ ...core, unresolvedRoots: ['META-INF/cockpit-spring.xml'] }]), own)).toEqual([]);
    expect(checkSpring(indexOf(files, [{ ...core, unresolvedRoots: ['${backoffice.spring}'] }]), own)).toEqual([]);
    // SAP's extensions list files that don't exist, which the platform skips.
    expect(checkSpring(indexOf(files, [{ ...core, unresolvedRoots: ['audit-spring.xml'] }]), own)).toHaveLength(3);
  });

  it('report an interceptor mapping\'s type that no extension declares', () => {
    const mapping = 'de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping';
    const index = indexOf(
      {
        '/sap.xml': { extension: 'core', text: beans(`<bean id="abstractMapping" class="${mapping}" abstract="true"/><bean id="i" class="I"/>`) },
        '/shop.xml': {
          extension: 'shop',
          text: beans(
            `<bean class="${mapping}"><property name="typeCode" value="Product"/><property name="interceptor" ref="i"/></bean>` +
              `<bean parent="abstractMapping"><property name="typeCode" value="Prodcut"/></bean>` +
              `<bean class="${mapping}"><property name="typeCode" value="#{T(a.b.MissingModel)._TYPECODE}"/></bean>` +
              `<bean class="${mapping}"><property name="typeCode" value="#{other.code}"/></bean>` +
              // Another class's typeCode isn't a mapping's.
              `<bean class="O"><property name="typeCode" value="Nothing"/></bean>`,
          ),
        },
      },
      [core],
    );
    const problems = checkSpring(index, { ...own, typeExists: (code) => code.toLowerCase() === 'product' });
    expect(problems.map((p) => `${p.code} ${p.severity} ${p.message}`)).toEqual([
      'unknown-type warning No type "Prodcut" in the items.xml of the loaded extensions: this interceptor never runs',
      'unknown-type warning No type "Missing" (the type of MissingModel) in the items.xml of the loaded extensions: this interceptor never runs',
    ]);
  });

  it('report a definition whose winner the load order decides against an extension that isn\'t yours', () => {
    // shop requires sapbase, nothing else; sapother, sapafter and mine require nothing of shop's.
    const requires: Record<string, string[]> = { shop: ['sapbase'], sapafter: [], sapother: [], mine: [] };
    const dependsOn = (extension: string, dependency: string) => dependency === 'core' || (requires[extension] ?? []).includes(dependency);
    const index = indexOf(
      {
        '/sapbase.xml': { extension: 'sapbase', text: beans('<bean id="priceService" class="P"/>') },
        '/sapother.xml': { extension: 'sapother', text: beans('<bean id="cartService" class="C"/><alias name="cartService" alias="cart"/>') },
        '/mine.xml': { extension: 'mine', text: beans('<bean id="shared" class="M"/>') },
        '/shop.xml': {
          extension: 'shop',
          text: beans(
            // Certain: shop requires sapbase. Wins by order: sapother. Another own extension: not reported.
            '<bean id="priceService" class="ShopP"/>\n<bean id="cartService" class="ShopC"/>\n<bean id="shared" class="S"/>\n' +
              // Replaced by sapafter, which loads later: this one isn't used.
              '<bean id="stockService" class="ShopS"/>\n<alias name="shopCart" alias="cart"/><bean id="shopCart" class="X"/>',
          ),
        },
        '/sapafter.xml': { extension: 'sapafter', text: beans('<bean id="stockService" class="S"/>') },
      },
      [
        { ...core, files: ['/sapbase.xml', '/sapother.xml', '/mine.xml', '/shop.xml', '/sapafter.xml'] },
        // Not in web contexts, where the order is the web module's files, then the addons'.
        { id: 'web:store', kind: 'web', label: 'store web context', extension: 'store', parent: 'core', files: ['/web.xml'] },
      ],
      undefined,
      dependsOn,
    );
    const isOwn = (e: string) => e === 'shop' || e === 'mine';
    const problems = checkSpring(index, { ...own, isOwn });
    expect(problems.map((p) => `${p.code} ${p.severity} ${p.location.range.start.line} ${p.message}`)).toEqual([
      'missing-dependency warning 1 This "cartService" replaces the one in sapother only because shop happens to load later: shop doesn\'t require it (add it to extensioninfo.xml)',
      'missing-dependency warning 3 The "stockService" of sapafter replaces this one, so this one isn\'t used: shop doesn\'t require sapafter, which loads later (add it to extensioninfo.xml for this one to win)',
      'missing-dependency warning 4 This "cart" replaces the one in sapother only because shop happens to load later: shop doesn\'t require it (add it to extensioninfo.xml)',
    ]);
    // Once shop requires them, nothing.
    requires.shop = ['sapbase', 'sapother', 'sapafter'];
    expect(checkSpring(index, { ...own, isOwn })).toEqual([]);
    // Nothing in SAP's own files, or for the other own extension's "shared".
    requires.shop = ['sapbase'];
    expect(checkSpring(index, { ...own, isOwn }).every((p) => p.location.file === '/shop.xml')).toBe(true);
  });
});
