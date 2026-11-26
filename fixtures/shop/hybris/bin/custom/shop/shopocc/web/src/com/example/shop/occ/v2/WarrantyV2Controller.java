package com.example.shop.occ.v2;

import com.example.shop.facades.warranty.WarrantyFacade;
import com.example.shop.occ.BaseShopController;

import javax.annotation.Resource;

import org.springframework.web.bind.annotation.RestController;

/** Found by ApiDocsConfig's @ComponentScan. */
@RestController
public class WarrantyV2Controller extends BaseShopController
{
	@Resource(name = "v2WarrantyFacade")
	private WarrantyFacade v2WarrantyFacade;
}
