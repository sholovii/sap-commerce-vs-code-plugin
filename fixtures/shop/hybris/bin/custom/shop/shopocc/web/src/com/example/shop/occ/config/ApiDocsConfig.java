package com.example.shop.occ.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.Configuration;

/** Imported by WebConfig; scans the v2 controllers. */
@Configuration
@ComponentScan("com.example.shop.occ.v2")
public class ApiDocsConfig
{
	@Bean
	public String apiDocsTitle()
	{
		return "Shop API";
	}
}
