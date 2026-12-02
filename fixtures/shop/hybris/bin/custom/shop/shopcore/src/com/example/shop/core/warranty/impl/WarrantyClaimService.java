package com.example.shop.core.warranty.impl;

import com.example.shop.core.warranty.WarrantyClaimHandler;
import com.example.shop.core.warranty.WarrantyExporter;
import com.example.shop.core.warranty.WarrantyLabeler;

import java.util.List;

import org.springframework.beans.factory.annotation.Autowired;

/** Not a bean itself: its fields show what the lenses find by type. */
public class WarrantyClaimService
{
	/** No bean has this name; one bean implements the interface. */
	@Autowired
	private WarrantyClaimHandler claimHandler;

	/** Two beans implement it, neither primary. */
	@Autowired
	private WarrantyExporter exporter;

	/** The primary one of two. */
	@Autowired
	private WarrantyLabeler labeler;

	/** Named as a bean of the type, but another bean of the type is primary: Spring takes that one. */
	@Autowired
	private WarrantyLabeler plainWarrantyLabeler;

	/** Spring collects every bean of the element's type: no lens. */
	@Autowired
	private List<WarrantyExporter> exporters;
}
