// Synthetic fixture for vscode-hybris tests. Not an SAP file.
package de.hybris.platform.commercewebservicescommons.dto.product;

import java.math.BigDecimal;
import java.util.List;

public class PriceWsDTO extends AbstractPriceWsDTO {
	private String currencyIso;
	private BigDecimal value;
	private String formattedValue;
	private List<PriceWsDTO> volumePrices;

	public String getCurrencyIso() { return currencyIso; }
	public void setCurrencyIso(final String currencyIso) { this.currencyIso = currencyIso; }
	public BigDecimal getValue() { return value; }
	public void setValue(final BigDecimal value) { this.value = value; }
	public String getFormattedValue() { return formattedValue; }
	public void setFormattedValue(final String formattedValue) { this.formattedValue = formattedValue; }
	public List<PriceWsDTO> getVolumePrices() { return volumePrices; }
	public void setVolumePrices(final List<PriceWsDTO> volumePrices) { this.volumePrices = volumePrices; }
}
