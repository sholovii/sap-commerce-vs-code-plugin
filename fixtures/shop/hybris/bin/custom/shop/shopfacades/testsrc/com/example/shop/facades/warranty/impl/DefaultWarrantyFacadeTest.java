package com.example.shop.facades.warranty.impl;

import static org.junit.jupiter.api.Assertions.assertTrue;

import de.hybris.bootstrap.annotations.UnitTest;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

@UnitTest
class DefaultWarrantyFacadeTest
{
	private final DefaultWarrantyFacade facade = new DefaultWarrantyFacade();

	@Test
	void returnsNoWarrantiesForUnknownProduct()
	{
		assertTrue(facade.getWarranties("unknown").isEmpty());
	}

	@ParameterizedTest
	@ValueSource(strings = { "a", "b" })
	void returnsNoWarrantiesForAnyCode(final String code)
	{
		assertTrue(facade.getWarranties(code).isEmpty());
	}
}
