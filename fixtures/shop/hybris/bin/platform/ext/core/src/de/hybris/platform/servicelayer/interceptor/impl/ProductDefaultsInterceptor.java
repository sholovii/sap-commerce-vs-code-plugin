package de.hybris.platform.servicelayer.interceptor.impl;

import de.hybris.platform.servicelayer.interceptor.InitDefaultsInterceptor;

/** The fixture platform's defaults for products; shopcore replaces the bean that maps it. */
public class ProductDefaultsInterceptor implements InitDefaultsInterceptor<Object> {
  @Override
  public void onInitDefaults(Object model) {
  }
}
