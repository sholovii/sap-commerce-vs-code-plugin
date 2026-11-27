package de.hybris.platform.servicelayer.interceptor;

/** A stand-in for SAP's interface of the same name, for the fixture's interceptors. */
public interface RemoveInterceptor<T> extends Interceptor {
  void onRemove(T model);
}
