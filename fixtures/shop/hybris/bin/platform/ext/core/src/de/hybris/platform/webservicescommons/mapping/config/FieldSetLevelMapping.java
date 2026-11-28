// Synthetic fixture for vscode-hybris tests. Not an SAP file: a stub of OCC's mapping bean class.
package de.hybris.platform.webservicescommons.mapping.config;

import java.util.Map;

public class FieldSetLevelMapping
{
	private Class dtoClass;
	private Map<String, String> levelMapping;

	public void setDtoClass(final Class dtoClass)
	{
		this.dtoClass = dtoClass;
	}

	public void setLevelMapping(final Map<String, String> levelMapping)
	{
		this.levelMapping = levelMapping;
	}
}
