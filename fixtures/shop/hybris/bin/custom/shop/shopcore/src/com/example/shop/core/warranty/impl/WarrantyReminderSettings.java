package com.example.shop.core.warranty.impl;

import de.hybris.platform.servicelayer.config.ConfigurationService;
import de.hybris.platform.util.Config;

import org.springframework.beans.factory.annotation.Value;

/** Reads configuration properties in each way the property index follows. */
public class WarrantyReminderSettings
{
	private static final String SERVICE_URL_KEY = "shop.warranty.service.url";

	@Value("${shop.default.language}")
	private String language;

	private ConfigurationService configurationService;

	private int reminderDays;

	public int getDefaultYears()
	{
		return Integer.parseInt(Config.getParameter("shop.warranty.default.years"));
	}

	public String getServiceUrl()
	{
		return configurationService.getConfiguration().getString(WarrantyReminderSettings.SERVICE_URL_KEY);
	}

	public int getMaxReminders()
	{
		// A default, so a key that no file defines is fine here.
		return Config.getInt("shop.warranty.reminders.max", 3);
	}

	public void setConfigurationService(final ConfigurationService configurationService)
	{
		this.configurationService = configurationService;
	}

	public void setReminderDays(final int reminderDays)
	{
		this.reminderDays = reminderDays;
	}
}
