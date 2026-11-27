package de.hybris.platform.servicelayer.interceptor;

/** A stand-in for SAP's interface of the same name, for the fixture's interceptors. */
public interface InitDefaultsInterceptor<T> extends Interceptor {
  void onInitDefaults(T model);
}
