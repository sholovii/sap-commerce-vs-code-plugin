package com.example.shop.core.interceptors;

import de.hybris.platform.core.model.product.ProductModel;
import de.hybris.platform.servicelayer.interceptor.RemoveInterceptor;

public class ProductRemoveInterceptor implements RemoveInterceptor<ProductModel>
{
	@Override
	public void onRemove(final ProductModel product)
	{
	}
}
