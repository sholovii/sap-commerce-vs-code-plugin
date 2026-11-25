package com.example.shop.core.warranty;

import com.example.shop.core.model.WarrantyModel;
import de.hybris.platform.core.model.product.ProductModel;

import java.util.List;

public interface WarrantyService
{
	List<WarrantyModel> getWarranties(ProductModel product);
}
