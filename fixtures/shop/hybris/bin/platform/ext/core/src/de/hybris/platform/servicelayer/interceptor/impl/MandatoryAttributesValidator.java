package de.hybris.platform.servicelayer.interceptor.impl;

import de.hybris.platform.servicelayer.interceptor.ValidateInterceptor;

/** A stand-in for SAP's validator that every item gets. */
public class MandatoryAttributesValidator implements ValidateInterceptor<Object> {
  @Override
  public void onValidate(Object model) {
  }
}
