package com.example.shop.core.warranty.impl;

import com.example.shop.core.model.WarrantyModel;
import com.example.shop.core.warranty.WarrantyService;
import de.hybris.platform.core.model.product.ProductModel;
import de.hybris.platform.servicelayer.search.FlexibleSearchQuery;
import de.hybris.platform.servicelayer.search.FlexibleSearchService;

import java.util.List;

import javax.annotation.Resource;

public class DefaultWarrantyService implements WarrantyService
{
	private static final String FIND_BY_PRODUCT = "SELECT {" + WarrantyModel.PK + "} FROM {" + WarrantyModel._TYPECODE + "} "
			+ "WHERE {" + WarrantyModel.PRODUCT + "} = ?product";

	@Resource(name = "flexibleSearchService")
	private FlexibleSearchService flexibleSearchService;

	@Override
	public List<WarrantyModel> getWarranties(final ProductModel product)
	{
		final FlexibleSearchQuery query = new FlexibleSearchQuery(FIND_BY_PRODUCT);
		query.addQueryParameter("product", product);
		return flexibleSearchService.<WarrantyModel> search(query).getResult();
	}
}
