import { describe, expect, it } from 'vitest';
import { injectedBeanName, parseJavaInjections, uncapitalizeAsProperty, type JavaInjection } from './javaInjections';

const summary = (i: JavaInjection) => `${i.annotation} ${i.member} ${i.memberName}: ${i.type}${i.generic ? '<>' : ''}${i.array ? '[]' : ''} → ${injectedBeanName(i) ?? '?'}`;
const read = (text: string) => parseJavaInjections(text).map(summary);

describe('parseJavaInjections', () => {
  it('reads annotations on their own line and on the field’s, with the name Spring looks up', () => {
    const text = `package com.example.shop.core;

import javax.annotation.Resource;

public class WarrantyJob
{
	@Resource
	private WarrantyService warrantyService;

	@Resource(name = "defaultWarrantyFacade") private WarrantyFacade facade;

	@Autowired private WarrantyNotifier warrantyNotifier;

	@Inject
	protected FlexibleSearchService flexibleSearchService;
}
`;
    expect(read(text)).toEqual([
      'Resource field warrantyService: WarrantyService → warrantyService',
      'Resource field facade: WarrantyFacade → defaultWarrantyFacade',
      'Autowired field warrantyNotifier: WarrantyNotifier → warrantyNotifier',
      'Inject field flexibleSearchService: FlexibleSearchService → flexibleSearchService',
    ]);
    const [first] = parseJavaInjections(text);
    // The lens goes above the annotation; the field's name is where the command opens from.
    expect(first!.annotationRange).toEqual({
      start: { line: 6, character: 1 },
      end: { line: 6, character: 10 },
    });
    expect(first!.memberRange).toEqual({
      start: { line: 7, character: 25 },
      end: { line: 7, character: 40 },
    });
  });

  it('skips other annotations between, and reads a @Qualifier among them', () => {
    const text = `class A {
	@Autowired
	@SuppressWarnings({ "unused", "rawtypes" })
	@Qualifier("warrantyReminderSettings")
	private transient WarrantyReminderSettings settings;

	@Autowired @Qualifier(value = "other") @Nullable final WarrantyNotifier notifier = null;

	@org.springframework.beans.factory.annotation.Qualifier("third")
	@org.springframework.beans.factory.annotation.Autowired
	private Object third;
}`;
    expect(read(text)).toEqual([
      'Autowired field settings: WarrantyReminderSettings → warrantyReminderSettings',
      'Autowired field notifier: WarrantyNotifier → other',
      'Autowired field third: Object → third',
    ]);
  });

  it('reads a generic type, a qualified one and an array', () => {
    const text = `class A {
	@Resource
	private Map<String, List<Converter<ProductModel, ProductData>>> warrantyChannels;
	@Resource
	private java.util.List<String> warrantyChecks;
	@Autowired
	private WarrantyInterceptor[] interceptors;
	@Autowired
	private WarrantyInterceptor others[];
}`;
    expect(read(text)).toEqual([
      'Resource field warrantyChannels: Map<> → warrantyChannels',
      'Resource field warrantyChecks: java.util.List<> → warrantyChecks',
      'Autowired field interceptors: WarrantyInterceptor[] → interceptors',
      'Autowired field others: WarrantyInterceptor[] → others',
    ]);
  });

  it('reads setters with one parameter: the property for @Resource, the parameter for @Autowired', () => {
    const text = `class A {
	@Resource
	public void setWarrantyService(final WarrantyService service) { this.service = service; }

	@Autowired
	public void setNotifier(@Nonnull final Map<String, Object> warrantyChannels) {}

	@Resource(name = "flexibleSearchService")
	public void setSearch(final FlexibleSearchService search) {}

	@Resource
	public void setURLResolver(final UrlResolver resolver) {}

	@Resource
	public void warrantyNotifier(final WarrantyNotifier notifier) {}

	@Autowired
	public void init(final WarrantyService a, final WarrantyFacade b) {}

	@Autowired
	public void start() {}
}`;
    expect(read(text)).toEqual([
      'Resource setter setWarrantyService: WarrantyService → warrantyService',
      'Autowired setter setNotifier: Map<> → warrantyChannels',
      'Resource setter setSearch: FlexibleSearchService → flexibleSearchService',
      'Resource setter setURLResolver: UrlResolver → URLResolver',
      'Resource setter warrantyNotifier: WarrantyNotifier → warrantyNotifier',
    ]);
  });

  it('leaves out text that only looks like one in a comment or a string', () => {
    const text = `class A {
	// @Resource private WarrantyService commented;
	/* @Autowired
	   private WarrantyService blockComment; */
	private static final String HINT = "@Resource private WarrantyService inString;";
	/** Uses {@link Resource} and @Inject in its docs. */
	private WarrantyService plain;
}`;
    expect(read(text)).toEqual([]);
  });

  it('leaves out a local variable, a constructor, a static field and other annotations of the same name', () => {
    const text = `class A {
	@Autowired
	public A(final WarrantyService warrantyService) {}

	public void run() {
		@Resource WarrantyService local = null;
		Runnable r = new Runnable() {
			@Resource private WarrantyService inAnonymous;
			public void run() {}
		};
	}

	@Resource
	private static WarrantyService shared;

	@com.example.Resource
	private WarrantyService notSpring;

	@ResourceBundle
	private WarrantyService other;

	@javax.annotation.Resource
	private WarrantyService qualified;
}`;
    expect(read(text)).toEqual(['Resource field qualified: WarrantyService → qualified']);
  });

  it('reads members of a nested class, and not those of a method in between', () => {
    const text = `public class Outer {
	@Resource private WarrantyService outer;
	void m() { int x = 1; }
	static class Inner {
		@Autowired private WarrantyService inner;
	}
	enum Kind { A, B; @Resource private WarrantyService inEnum; }
	@Inject private WarrantyService last;
}`;
    expect(read(text)).toEqual([
      'Resource field outer: WarrantyService → outer',
      'Autowired field inner: WarrantyService → inner',
      'Resource field inEnum: WarrantyService → inEnum',
      'Inject field last: WarrantyService → last',
    ]);
  });

  it('reads nothing from a file without the annotations', () => {
    expect(parseJavaInjections('class A { private WarrantyService s; }')).toEqual([]);
  });
});

describe('uncapitalizeAsProperty', () => {
  it('lowercases the first letter unless the first two are capitals, as Spring does', () => {
    expect(uncapitalizeAsProperty('WarrantyService')).toBe('warrantyService');
    expect(uncapitalizeAsProperty('URLResolver')).toBe('URLResolver');
    expect(uncapitalizeAsProperty('X')).toBe('x');
    expect(uncapitalizeAsProperty('')).toBe('');
  });
});
