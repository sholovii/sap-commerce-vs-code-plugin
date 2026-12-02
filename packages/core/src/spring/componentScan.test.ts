import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultBeanName, parseJavaClass, parseJavaComponent, scanIncludes } from './javaSpring';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { buildSpringIndex } from './springIndex';
import type { SpringScan } from './springXml';

const java = (annotations: string, declaration = 'public class OrderController extends AbstractController implements Serializable, Cloneable', imports = '') => `package com.example.web;

import org.springframework.stereotype.Controller;
import org.springframework.stereotype.Component;
import org.springframework.stereotype.Service;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.bind.annotation.RequestMapping;
import java.io.Serializable;
${imports}
/** Docs mentioning @Component("notThis"). */
${annotations}
${declaration}
{
	@Component("inner")
	static class Inner {}
}
`;

describe('Java components', () => {
  it('take the name from the annotation, or from the class name', () => {
    expect(parseJavaComponent(java('@Controller("orderPage")'))?.name).toBe('orderPage');
    expect(parseJavaComponent(java('@Controller(value = "orderPage")'))?.name).toBe('orderPage');
    expect(parseJavaComponent(java('@RequestMapping(value = {"/a", "/b"})\n@Controller'))?.name).toBe('orderController');
    expect(parseJavaComponent(java('@Controller("")'))?.name).toBe('orderController');
    expect(parseJavaComponent(java('@Configuration(proxyBeanMethods = false)'))?.name).toBe('orderController');
    expect(parseJavaComponent(java('@ControllerAdvice("com.example.web")'))?.name).toBe('orderController');
    expect(parseJavaComponent(java('@ControllerAdvice(name = "advice", basePackages = "x")'))?.name).toBe('advice');
    expect(parseJavaComponent(java('@org.springframework.stereotype.Repository("orders")', 'public final class OrderDao'))?.name).toBe('orders');
    expect(defaultBeanName('URLResolver')).toBe('URLResolver');
    expect(defaultBeanName('Resolver')).toBe('resolver');
  });

  it('know the stereotype and the direct supertypes', () => {
    const component = parseJavaComponent(java('@RestController'))!;
    expect(component).toMatchObject({
      className: 'com.example.web.OrderController',
      annotation: 'org.springframework.web.bind.annotation.RestController',
      supertypes: ['com.example.web.AbstractController', 'java.io.Serializable', 'com.example.web.Cloneable'],
    });
    expect(component.nameRange!.start.line).toBe(13);
  });

  it("aren't abstract classes, interfaces, unknown annotations, or names this can't read", () => {
    expect(parseJavaComponent(java('@Component', 'public abstract class OrderController'))).toBeNull();
    expect(parseJavaComponent(java('@Component', 'public interface OrderController'))).toBeNull();
    expect(parseJavaComponent(java('@Component(OrderConstants.BEAN)'))).toBeNull();
    expect(parseJavaComponent(java('@Named("x")'))).toBeNull();
    expect(parseJavaComponent(java('@Component', 'public class OrderController', 'import de.example.Component;').replace('import org.springframework.stereotype.Component;\n', ''))).toBeNull();
    expect(parseJavaComponent('package a;\n\npublic class Plain {}\n')).toBeNull();
  });

  it('are filtered as the scan says', () => {
    const controller = parseJavaComponent(java('@RestController'))!;
    const service = parseJavaComponent(java('@Service', 'public class OrderService'))!;
    const scan = (overrides: Partial<SpringScan>): SpringScan => ({
      packages: ['com.example'],
      useDefaultFilters: true,
      includes: [],
      excludes: [],
      location: { file: '', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } },
      ...overrides,
    });
    expect(scanIncludes(scan({}), controller)).toBe(true);
    // RestController is a Controller.
    const noControllers = scan({ excludes: [{ type: 'annotation', expression: 'org.springframework.stereotype.Controller' }] });
    expect([scanIncludes(noControllers, controller), scanIncludes(noControllers, service)]).toEqual([false, true]);
    const onlyControllers = scan({ useDefaultFilters: false, includes: [{ type: 'annotation', expression: 'org.springframework.stereotype.Controller' }] });
    expect([scanIncludes(onlyControllers, controller), scanIncludes(onlyControllers, service)]).toEqual([true, false]);
    expect(scanIncludes(scan({ excludes: [{ type: 'regex', expression: 'com\\.example\\.web\\.Order.*' }] }), controller)).toBe(false);
    expect(scanIncludes(scan({ excludes: [{ type: 'assignable', expression: 'java.io.Serializable' }] }), controller)).toBe(false);
    expect(scanIncludes(scan({ excludes: [{ type: 'aspectj', expression: 'com.example..*' }] }), controller)).toBe(true);
  });
});

describe('Java configuration classes', () => {
  const config = `package com.example.config;

import java.util.Map;
import com.example.web.Helper;
import org.springframework.context.annotation.*;

@Configuration(proxyBeanMethods = false)
@ImportResource(locations = { "classpath:/a-spring.xml", "WEB-INF/b.xml" })
@ComponentScan(basePackages = { "com.example.a", "com.example.b" }, excludeFilters = @ComponentScan.Filter(type = FilterType.REGEX, pattern = "x.*"))
@ComponentScan(basePackageClasses = Helper.class)
@ComponentScan
@Import({ OtherConfig.class, com.example.more.MoreConfig.class })
public class AppConfig
{
	@Bean
	public Helper helper() { return new Helper(); }

	@Bean({ "first", "second" })
	@Primary
	public static Map<String, Helper> helpers() { return Map.of(); }

	@Bean(initMethod = "start")
	protected int port() { return 8080; }

	static class Inner
	{
		@Bean
		public Helper notThisOne() { return null; }
	}
}
`;

  it('read @Bean methods, scans, imports and imported XML', () => {
    const info = parseJavaClass(config)!;
    expect(info.annotation).toBe('org.springframework.context.annotation.Configuration');
    expect(info.configuration).toEqual({
      beanMethods: [
        { method: 'helper', names: [], className: 'com.example.web.Helper', nameRange: expect.anything() },
        { method: 'helpers', names: ['first', 'second'], className: 'java.util.Map', nameRange: expect.anything(), primary: true },
        { method: 'port', names: [], nameRange: expect.anything() },
      ],
      importResources: ['classpath:/a-spring.xml', 'WEB-INF/b.xml'],
      componentScans: [['com.example.a', 'com.example.b'], ['com.example.web'], ['com.example.config']],
      imports: ['com.example.config.OtherConfig', 'com.example.more.MoreConfig'],
    });
    expect(config.split('\n')[info.configuration!.beanMethods[1]!.nameRange!.start.line]).toContain('helpers()');
  });

  it('are read from any class with @Bean methods, not only @Configuration ones', () => {
    const lite = parseJavaClass('package a;\n\nimport org.springframework.context.annotation.Bean;\n\npublic class Lite\n{\n\t@Bean\n\tpublic Object thing() { return null; }\n}\n')!;
    expect(lite.annotation).toBeUndefined();
    expect(lite.configuration?.beanMethods.map((m) => m.method)).toEqual(['thing']);
  });
});

describe('component scanning on the shop fixture', () => {
  const model = discoverProject(findLayoutsInFolder(path.resolve(import.meta.dirname, '../../../../fixtures/shop'))[0]!);
  const spring = buildSpringIndex(model);
  const file = (name: string | undefined) => (name ? path.basename(name) : undefined);

  it('registers the scanned classes where the scan stands', () => {
    expect(file(spring.resolve('core', 'checkWarrantyAction')?.bean?.file)).toBe('CheckWarrantyAction.java');
    const reminder = spring.resolve('core', 'sendWarrantyReminderAction')?.bean;
    expect(reminder).toMatchObject({ className: 'com.example.shop.core.process.actions.SendWarrantyReminderAction', element: '@Service', scanned: true, extension: 'shopcore' });
    expect(spring.resolve('core', 'abstractWarrantyAction')).toBeUndefined();
  });

  it("finds a web module's classes in its web context only", () => {
    expect(spring.resolve('core', 'warrantyPageController')).toBeUndefined();
    const resolution = spring.resolve('web:shopocc', 'warrantyPage')!;
    expect(resolution.steps.map((s) => s.kind)).toEqual(['alias', 'bean']);
    expect(file(resolution.bean?.file)).toBe('WarrantyPageController.java');
  });

  it('reads the configuration class web.xml names: its XML, @Bean methods, imports and scans', () => {
    expect(spring.context('web:shopocc')?.files.map((f) => path.basename(f))).toEqual(['dto-level-mappings-v2-spring.xml', 'shopextras-web-spring.xml', 'shopocc-web-app-config.xml', 'shopocc-v2-servlet.xml']);
    const format = spring.resolve('web:shopocc', 'dateFormat')?.bean;
    expect(format).toMatchObject({ className: 'java.text.SimpleDateFormat', element: '@Bean', beanMethod: 'WebConfig.warrantyDateFormat', id: 'warrantyDateFormat' });
    expect(spring.resolve('web:shopocc', 'apiDocsTitle')?.bean?.beanMethod).toBe('ApiDocsConfig.apiDocsTitle');
    expect(file(spring.resolve('web:shopocc', 'warrantyV2Controller')?.bean?.file)).toBe('WarrantyV2Controller.java');
    expect(spring.resolve('web:shopocc', 'v2WarrantyFacade')?.bean?.id).toBe('shopoccWarrantyFacade');
    expect(spring.contextsOfClass('com.example.shop.occ.config.WebConfig')).toEqual(['web:shopocc']);
    expect(spring.resolve('core', 'dateFormat')).toBeUndefined();
  });

  it('registers components and @Bean methods of compiled classes, in jars and class folders', () => {
    const helper = spring.resolve('core', 'sampleWarrantyHelper')?.bean;
    expect(helper).toMatchObject({ className: 'de.hybris.platform.commercefacades.sample.SampleWarrantyHelper', element: '@Component', extension: 'commercefacades' });
    expect(path.basename(helper?.compiled ?? '')).toBe('commercefacadesserver.jar');
    expect(spring.resolve('core', 'facadesClock')?.bean).toMatchObject({ className: 'java.time.Clock', declaringClass: 'de.hybris.platform.commercefacades.sample.SampleConfig' });
    expect(path.basename(spring.resolve('core', 'samplePriceHelper')?.bean?.compiled ?? '')).toBe('classes');
    expect(spring.resolve('core', 'abstractSampleHelper')).toBeUndefined();
  });

  it('gives an abstract base class the context of the scanned classes that extend it', () => {
    expect(spring.contextsOfClass('com.example.shop.occ.BaseShopController')).toEqual(['web:shopocc']);
  });

  it('reads a configuration class declared as an XML bean', () => {
    expect(spring.resolve('core', 'warrantyClock')?.bean).toMatchObject({ className: 'java.time.Clock', beanMethod: 'WarrantyConfig.warrantyClock' });
  });

  it('knows which process files the core context loads', () => {
    expect([...spring.processDefinitions('core').keys()]).toEqual(['shopcore/processes/warranty-process.xml', 'shopcore/processes/warranty-claim-process.xml']);
  });
});
