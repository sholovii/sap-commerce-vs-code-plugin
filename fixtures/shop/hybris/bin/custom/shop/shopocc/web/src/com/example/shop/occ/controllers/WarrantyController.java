package com.example.shop.occ.controllers;

import com.example.shop.facades.data.WarrantyData;
import com.example.shop.facades.warranty.WarrantyFacade;

import java.util.List;

import javax.annotation.Resource;

public class WarrantyController
{
	@Resource(name = "warrantyFacade")
	private WarrantyFacade warrantyFacade;

	public List<WarrantyData> getWarranties(final String productCode)
	{
		return warrantyFacade.getWarranties(productCode);
	}
}
