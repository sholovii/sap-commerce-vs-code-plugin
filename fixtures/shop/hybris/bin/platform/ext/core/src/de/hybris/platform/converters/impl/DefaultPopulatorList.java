package de.hybris.platform.converters.impl;

import de.hybris.platform.converters.Populator;
import de.hybris.platform.converters.PopulatorList;
import java.util.List;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public class DefaultPopulatorList<SOURCE, TARGET> implements Populator<SOURCE, TARGET>, PopulatorList<SOURCE, TARGET> {
  private List<Populator<SOURCE, TARGET>> populators;

  public void populate(SOURCE source, TARGET target) {
  }

  public List<Populator<SOURCE, TARGET>> getPopulators() {
    return populators;
  }

  public void setPopulators(List<Populator<SOURCE, TARGET>> populators) {
    this.populators = populators;
  }
}
