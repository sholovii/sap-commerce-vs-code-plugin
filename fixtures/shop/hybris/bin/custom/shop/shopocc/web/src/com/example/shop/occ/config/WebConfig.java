package com.example.shop.occ.config;

import java.text.SimpleDateFormat;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.ImportResource;
import org.springframework.context.annotation.Scope;

/** The v2 servlet context, named in web.xml. */
@Configuration
@ImportResource({ "WEB-INF/config/v2/shopocc-v2-servlet.xml" })
@Import(ApiDocsConfig.class)
public class WebConfig
{
	@Bean(name = { "warrantyDateFormat", "dateFormat" })
	@Scope("prototype")
	public SimpleDateFormat warrantyDateFormat()
	{
		return new SimpleDateFormat("yyyy-MM-dd");
	}
}
