package com.example.shop.core.warranty;

/** Two beans implement it; one is primary. */
public interface WarrantyLabeler
{
	String label(String warrantyCode);
}
