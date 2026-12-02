package com.example.shop.core.warranty;

/** Two beans implement it, neither primary. */
public interface WarrantyExporter
{
	String export(String warrantyCode);
}
