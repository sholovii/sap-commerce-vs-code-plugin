package com.example.shop.core.warranty.impl;

import com.example.shop.core.warranty.WarrantyLabeler;

public class PlainWarrantyLabeler implements WarrantyLabeler
{
	@Override
	public String label(final String warrantyCode)
	{
		return warrantyCode;
	}
}
