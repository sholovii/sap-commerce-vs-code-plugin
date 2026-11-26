package com.example.shop.occ;

import com.example.shop.facades.warranty.WarrantyFacade;

import javax.annotation.Resource;

/** Not a bean and in no scanned package: its names resolve where the controllers extending it are. */
public abstract class BaseShopController
{
	@Resource(name = "warrantyFacade")
	protected WarrantyFacade warrantyFacade;
}
