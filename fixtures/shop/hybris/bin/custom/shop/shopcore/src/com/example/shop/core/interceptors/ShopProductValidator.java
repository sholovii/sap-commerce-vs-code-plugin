package com.example.shop.core.interceptors;

import com.example.shop.core.model.ShopProductModel;
import de.hybris.platform.servicelayer.interceptor.ValidateInterceptor;

/** Takes the place of the platform's validator for ShopProduct. */
public class ShopProductValidator implements ValidateInterceptor<ShopProductModel>
{
	@Override
	public void onValidate(final ShopProductModel product)
	{
	}
}
