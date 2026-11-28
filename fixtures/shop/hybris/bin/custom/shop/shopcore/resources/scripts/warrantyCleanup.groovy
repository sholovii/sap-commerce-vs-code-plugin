#!/usr/bin/env groovy
// Removes warranties that ended before a date. Run in the hAC scripting console.
import com.example.shop.core.model.WarrantyModel
import de.hybris.platform.servicelayer.search.FlexibleSearchQuery

final String BY_YEARS = 'SELECT {pk} FROM {Warranty} WHERE {years} < ?years'
def limit = 100

/* "SELECT {nothing} FROM {Here}" is in a comment. */
def query = """
    SELECT {w.pk}, {w.code}
    FROM {${WarrantyModel._TYPECODE} AS w \
          JOIN Product AS p ON {w.product} = {p.pk}}
    WHERE {w.years} < ?years AND {p.code} LIKE '${prefix}%'
    ORDER BY {w.code}
""".stripIndent()

def found = flexibleSearchService.search(new FlexibleSearchQuery(query, [years: 2]))
println "Removing ${found.count} of $limit"
flexibleSearchService.search(BY_YEARS, [years: 1]).result.each { modelService.remove(it) }
