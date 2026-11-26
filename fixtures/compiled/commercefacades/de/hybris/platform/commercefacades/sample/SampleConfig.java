package de.hybris.platform.commercefacades.sample;

import java.time.Clock;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** A compiled configuration class with a @Bean method. */
@Configuration
public class SampleConfig
{
	@Bean(name = { "sampleClock", "facadesClock" })
	public Clock sampleClock()
	{
		return Clock.systemUTC();
	}
}
