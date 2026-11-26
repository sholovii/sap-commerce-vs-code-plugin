package com.example.shop.core.config;

import java.time.Clock;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Declared as an XML bean in shopcore-spring.xml. */
@Configuration
public class WarrantyConfig
{
	@Bean
	public Clock warrantyClock()
	{
		return Clock.systemUTC();
	}
}
