package com.example.shop.occ.controllers.pages;

import com.example.shop.facades.warranty.WarrantyFacade;

import javax.annotation.Resource;

import org.springframework.stereotype.Controller;

/** Found by the component scan of the web context only. */
@Controller("warrantyPageController")
public class WarrantyPageController
{
	/** By the field's name, which the web context gives another bean. */
	@Resource
	private WarrantyFacade warrantyFacade;
}
