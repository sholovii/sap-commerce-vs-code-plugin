package de.hybris.platform.commercefacades.sample;

import org.springframework.stereotype.Component;

/** Abstract: not registered. */
@Component
public abstract class AbstractSampleHelper
{
	/** A property its subclasses' beans can set. */
	public void setPriority(final int priority)
	{
	}

	/** Not properties: static, or with two parameters. */
	public static void setDefaults(final String defaults)
	{
	}

	public void setRange(final int from, final int to)
	{
	}
}
