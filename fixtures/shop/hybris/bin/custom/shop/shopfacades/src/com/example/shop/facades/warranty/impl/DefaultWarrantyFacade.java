package com.example.shop.facades.warranty.impl;

import com.example.shop.core.warranty.WarrantyService;
import com.example.shop.facades.data.WarrantyData;
import com.example.shop.facades.warranty.WarrantyFacade;

import java.util.Collections;
import java.util.List;

public class DefaultWarrantyFacade implements WarrantyFacade
{
	private WarrantyService warrantyService;

	@Override
	public List<WarrantyData> getWarranties(final String productCode)
	{
		return Collections.emptyList();
	}

	public void setWarrantyService(final WarrantyService warrantyService)
	{
		this.warrantyService = warrantyService;
	}
}
