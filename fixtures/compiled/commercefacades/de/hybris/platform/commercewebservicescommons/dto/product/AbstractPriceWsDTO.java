// Synthetic fixture for vscode-hybris tests. Not an SAP file.
// A DTO only a jar has (no beans.xml declares it): its fields are read from the class file.
package de.hybris.platform.commercewebservicescommons.dto.product;

public abstract class AbstractPriceWsDTO implements java.io.Serializable {
	private static final long serialVersionUID = 1L;
	private String priceType;

	public String getPriceType() { return priceType; }
	public void setPriceType(final String priceType) { this.priceType = priceType; }
}
