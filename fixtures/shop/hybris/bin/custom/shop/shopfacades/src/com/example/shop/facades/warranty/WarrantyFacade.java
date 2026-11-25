package com.example.shop.facades.warranty;

import com.example.shop.facades.data.WarrantyData;

import java.util.List;

public interface WarrantyFacade
{
	List<WarrantyData> getWarranties(String productCode);
}
