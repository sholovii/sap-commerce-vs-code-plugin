package de.hybris.platform.converters;

/** A stand-in for SAP's class, which the fixture's Spring XML names. */
public interface Populator<SOURCE, TARGET> {
  void populate(SOURCE source, TARGET target);
}
