import { describe, expect, it } from 'vitest';
import { jarFileOf, jdtClassName, toUri } from './lsp';

describe('documents of Red Hat Java', () => {
  it('name the class they show from a jar', () => {
    expect(jdtClassName('jdt://contents/models.jar/de.hybris.platform.core.model.product/ProductModel.java?%3Dshop%2F%5C%2Fmodels.jar')).toBe(
      'de.hybris.platform.core.model.product.ProductModel',
    );
    expect(jdtClassName('jdt://contents/x.jar/(default package)/Thing.class?a')).toBe('Thing');
    expect(jdtClassName('file:///a/ProductModel.java')).toBeUndefined();
    expect(jdtClassName('jdt://jarentry/x.jar/META-INF/MANIFEST.MF')).toBeUndefined();
  });
});

describe('files inside jars', () => {
  it('get URIs of their own, which map back to the path', () => {
    const file = '/x/hybris/bin/lib/cockpit.jar!/META-INF/cockpit-spring.xml';
    const uri = toUri(file);
    expect(uri.startsWith('hybris-jar:')).toBe(true);
    expect(jarFileOf(uri)).toBe(file);
    expect(jarFileOf(toUri('C:\\x\\cockpit.jar!/META-INF/a.xml'))).toBe('c:/x/cockpit.jar!/META-INF/a.xml'); // drive letters in lower case, as normalizeDrive keeps them
    expect(jarFileOf('file:///x/a.xml')).toBeUndefined();
    expect(toUri('/x/a.xml')).toBe('file:///x/a.xml');
  });
});
