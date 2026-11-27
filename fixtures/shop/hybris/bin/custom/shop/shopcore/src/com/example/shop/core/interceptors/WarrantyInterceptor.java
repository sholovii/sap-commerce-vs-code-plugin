package com.example.shop.core.interceptors;

import com.example.shop.core.model.WarrantyModel;
import de.hybris.platform.servicelayer.interceptor.PrepareInterceptor;
import de.hybris.platform.servicelayer.interceptor.ValidateInterceptor;

/** Of two kinds: it prepares and validates warranties. */
public class WarrantyInterceptor implements PrepareInterceptor<WarrantyModel>, ValidateInterceptor<WarrantyModel>
{
	@Override
	public void onPrepare(final WarrantyModel warranty)
	{
	}

	@Override
	public void onValidate(final WarrantyModel warranty)
	{
	}
}
