package com.example.shop.core.warranty.impl;

/** The primary labeler: a subclass, so of the interface through its superclass. */
public class ShopWarrantyLabeler extends PlainWarrantyLabeler
{
	@Override
	public String label(final String warrantyCode)
	{
		return "Shop " + warrantyCode;
	}
}
