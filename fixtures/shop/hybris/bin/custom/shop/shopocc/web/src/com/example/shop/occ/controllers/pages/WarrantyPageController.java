package com.example.shop.occ.controllers.pages;

import com.example.shop.facades.warranty.WarrantyFacade;
import com.example.shop.occ.controllers.WarrantyController;

import javax.annotation.Resource;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Controller;

/** Found by the component scan of the web context only. */
@Controller("warrantyPageController")
public class WarrantyPageController
{
	/** By the field's name, which the web context gives another bean. */
	@Resource
	private WarrantyFacade warrantyFacade;

	/** By type: the only bean of the class is the web context's. */
	@Autowired
	private WarrantyController controller;
}
