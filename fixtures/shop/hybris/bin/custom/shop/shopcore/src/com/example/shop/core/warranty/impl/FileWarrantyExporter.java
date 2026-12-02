package com.example.shop.core.warranty.impl;

import com.example.shop.core.warranty.WarrantyExporter;

/** Two beans of this class, one per format. */
public class FileWarrantyExporter implements WarrantyExporter
{
	private String format;

	public void setFormat(final String format)
	{
		this.format = format;
	}

	@Override
	public String export(final String warrantyCode)
	{
		return warrantyCode + "." + format;
	}
}
