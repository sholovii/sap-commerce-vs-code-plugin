package com.example.shop.core.warranty.impl;

import com.example.shop.core.warranty.WarrantyService;

import java.util.List;
import java.util.Map;

import javax.annotation.Resource;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;

/**
 * The job a ServicelayerJob runs by its springId (it would extend AbstractJobPerformable).
 * Its fields and setters are injected in each way the lenses on injected beans follow.
 */
public class WarrantyReminderJob
{
	/** Named as an alias: the bean behind it. */
	@Resource
	private WarrantyService warrantyService;

	/** By type; the bean of the field's name is of the type, so it wins. */
	@Autowired
	private WarrantyNotifier warrantyNotifier;

	@Autowired
	@Qualifier("warrantyReminderSettings")
	private WarrantyReminderSettings settings;

	/** No bean has this name. */
	@Resource
	private WarrantyService extendedWarrantyService;

	/** A bean has this name but is no WarrantyNotifier: Spring takes another of the type. */
	@Autowired
	private WarrantyNotifier warrantyReminderSettings;

	private List<Object> checks;

	private Map<String, Object> channels;

	/** By the parameter's name, an alias of a list. */
	@Autowired
	public void setChecks(final List<Object> warrantyChecks)
	{
		this.checks = warrantyChecks;
	}

	/** By the property: warrantyChannels. */
	@Resource
	public void setWarrantyChannels(final Map<String, Object> channels)
	{
		this.channels = channels;
	}
}
