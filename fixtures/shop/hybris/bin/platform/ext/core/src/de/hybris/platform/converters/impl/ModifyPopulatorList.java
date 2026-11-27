package de.hybris.platform.converters.impl;

import de.hybris.platform.converters.Populator;
import de.hybris.platform.converters.PopulatorList;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public class ModifyPopulatorList<SOURCE, TARGET> {
  public void setList(PopulatorList<SOURCE, TARGET> list) {
  }

  public void setAdd(Populator<SOURCE, TARGET> add) {
  }

  public void setRemove(Populator<SOURCE, TARGET> remove) {
  }
}
