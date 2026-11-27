package de.hybris.platform.converters.config;

import de.hybris.platform.converters.ModifiableConfigurablePopulator;
import de.hybris.platform.converters.Populator;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public class ConfigurablePopulatorModification<SOURCE, TARGET, OPTION> {
  public void setTarget(ModifiableConfigurablePopulator<SOURCE, TARGET, OPTION> target) {
  }

  public void setKey(String key) {
  }

  public void setKeyType(Class<?> keyType) {
  }

  public void setAdd(Populator<SOURCE, TARGET> add) {
  }

  public void setRemove(Populator<SOURCE, TARGET> remove) {
  }
}
