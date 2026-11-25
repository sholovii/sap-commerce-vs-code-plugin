package com.example.shop.core.price.impl;

import com.example.shop.core.warranty.WarrantyService;
import de.hybris.platform.commerceservices.price.impl.DefaultCommercePriceService;

public class ShopCommercePriceService extends DefaultCommercePriceService
{
	private WarrantyService warrantyService;

	public void setWarrantyService(final WarrantyService warrantyService)
	{
		this.warrantyService = warrantyService;
	}
}
