package org.springframework.stereotype;

import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;

/** A stand-in with the same name and retention as Spring's, for compiling the fixture classes. */
@Retention(RetentionPolicy.RUNTIME)
public @interface Component
{
	String value() default "";
}
