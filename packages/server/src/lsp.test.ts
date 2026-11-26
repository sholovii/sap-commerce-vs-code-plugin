import { describe, expect, it } from 'vitest';
import { jdtClassName } from './lsp';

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
