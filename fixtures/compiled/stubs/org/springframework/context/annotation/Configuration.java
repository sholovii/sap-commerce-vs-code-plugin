package org.springframework.context.annotation;

import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;

/** A stand-in with the same name and retention as Spring's, for compiling the fixture classes. */
@Retention(RetentionPolicy.RUNTIME)
public @interface Configuration
{
	String value() default "";
}
