package com.example.shop.facades.populators;

import com.example.shop.core.warranty.WarrantyService;
import de.hybris.platform.commercefacades.product.data.ProductData;
import de.hybris.platform.converters.Populator;
import de.hybris.platform.core.model.product.ProductModel;

public class WarrantyPopulator implements Populator<ProductModel, ProductData>
{
	private WarrantyService warrantyService;

	@Override
	public void populate(final ProductModel source, final ProductData target)
	{
		target.setWarranties(null);
	}

	public void setWarrantyService(final WarrantyService warrantyService)
	{
		this.warrantyService = warrantyService;
	}
}
