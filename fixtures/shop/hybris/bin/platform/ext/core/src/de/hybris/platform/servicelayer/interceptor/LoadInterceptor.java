package de.hybris.platform.servicelayer.interceptor;

/** A stand-in for SAP's interface of the same name, for the fixture's interceptors. */
public interface LoadInterceptor<T> extends Interceptor {
  void onLoad(T model);
}
