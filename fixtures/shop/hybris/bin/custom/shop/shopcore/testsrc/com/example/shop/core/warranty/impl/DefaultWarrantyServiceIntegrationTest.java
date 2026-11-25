package com.example.shop.core.warranty.impl;

import static org.junit.Assert.assertNotNull;

import com.example.shop.core.warranty.WarrantyService;
import de.hybris.bootstrap.annotations.IntegrationTest;
import de.hybris.platform.servicelayer.ServicelayerTransactionalTest;

import javax.annotation.Resource;

import org.junit.Test;

@IntegrationTest
public class DefaultWarrantyServiceIntegrationTest extends ServicelayerTransactionalTest
{
	@Resource
	private WarrantyService warrantyService;

	@Test
	public void serviceIsWired()
	{
		assertNotNull(warrantyService);
	}
}
