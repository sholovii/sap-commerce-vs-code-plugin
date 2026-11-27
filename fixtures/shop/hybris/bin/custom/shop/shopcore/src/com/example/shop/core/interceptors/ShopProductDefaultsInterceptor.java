package com.example.shop.core.interceptors;

import de.hybris.platform.core.model.product.ProductModel;
import de.hybris.platform.servicelayer.interceptor.InitDefaultsInterceptor;

/** Mapped by shopcore's productDefaultsMapping, which replaces the core's bean of that name. */
public class ShopProductDefaultsInterceptor implements InitDefaultsInterceptor<ProductModel>
{
	@Override
	public void onInitDefaults(final ProductModel product)
	{
	}
}
