package de.hybris.platform.converters.impl;

import de.hybris.platform.converters.ModifiableConfigurablePopulator;
import de.hybris.platform.converters.Populator;
import java.util.Map;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public class DefaultModifableConfigurablePopulator<SOURCE, TARGET, OPTION> implements ModifiableConfigurablePopulator<SOURCE, TARGET, OPTION> {
  public void setPopulators(Map<OPTION, Populator<SOURCE, TARGET>> populators) {
  }
}
