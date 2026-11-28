#!/bin/sh
# Compiles the fixture's compiled classes: commercefacadesserver.jar (with the Spring XML of
# commercefacades-resources) and commerceservices/classes in fixtures/shop, and packs the
# Backoffice's stub jar (backoffice-resources: a widgets schema and widget definitions). Needs a
# JDK (javac, jar). The stubs stand in for Spring's annotations and don't go into the output.
set -e
cd "$(dirname "$0")"
modules=../shop/hybris/bin/modules/commerce-services
tmp=$(mktemp -d)
javac --release 8 -d "$tmp/stubs" $(find stubs -name '*.java')
javac --release 8 -cp "$tmp/stubs" -d "$tmp/facades" $(find commercefacades -name '*.java')
mkdir -p "$modules/commercefacades/bin"
cp -R commercefacades-resources/. "$tmp/facades/"
jar --create --file "$modules/commercefacades/bin/commercefacadesserver.jar" -C "$tmp/facades" .
rm -rf "$modules/commerceservices/classes"
javac --release 8 -cp "$tmp/stubs" -d "$modules/commerceservices/classes" $(find commerceservices -name '*.java')
rm -rf "$tmp"
backoffice=../shop/hybris/bin/modules/backoffice-framework/backoffice
mkdir -p "$backoffice/web/webroot/WEB-INF/lib"
jar --create --file "$backoffice/web/webroot/WEB-INF/lib/cockpitcore-fixture.jar" -C backoffice-resources .
