package com.example.shop.core.warranty.impl;

import java.util.List;

/** Sends warranty reminders over the channels it's given (a list merge directive adds one). */
public class WarrantyNotifier
{
	private List<String> channels;

	public List<String> getChannels()
	{
		return channels;
	}

	public void setChannels(final List<String> channels)
	{
		this.channels = channels;
	}
}
