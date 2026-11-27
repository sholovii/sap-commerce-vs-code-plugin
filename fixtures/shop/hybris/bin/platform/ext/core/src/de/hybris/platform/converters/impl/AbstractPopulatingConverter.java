package de.hybris.platform.converters.impl;

import de.hybris.platform.converters.Populator;
import de.hybris.platform.converters.PopulatorList;
import java.util.List;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public class AbstractPopulatingConverter<SOURCE, TARGET> implements PopulatorList<SOURCE, TARGET> {
  private List<Populator<SOURCE, TARGET>> populators;

  public List<Populator<SOURCE, TARGET>> getPopulators() {
    return populators;
  }

  public void setPopulators(List<Populator<SOURCE, TARGET>> populators) {
    this.populators = populators;
  }

  public void setTargetClass(Class<TARGET> targetClass) {
  }
}
