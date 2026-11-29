# Checks and formatting

Problems show in the Problems view. `items.xml`, `beans.xml`, Spring XML, Backoffice config and
widgets, the configuration files, properties and type localization files are always checked
whole. ImpEx, queries, business processes and Groovy scripts are checked while open, or for all
your extensions with `hybris.checks.scope`.

Every check has a setting: turn it off, or give it another severity. On a problem, the quick
fixes do it for you. **Format Document** lines up ImpEx columns, with the IntelliJ plugin's
options.

The same checks run without VS Code, for a pipeline: `hybris-check`, described on the
extension's page.
