package de.hybris.platform.converters;

import java.util.List;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public interface PopulatorList<SOURCE, TARGET> {
  List<Populator<SOURCE, TARGET>> getPopulators();

  void setPopulators(List<Populator<SOURCE, TARGET>> populators);
}
