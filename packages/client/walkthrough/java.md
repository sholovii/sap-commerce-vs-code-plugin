# Java navigation into SAP's classes

Until it's set up, Red Hat Java opens the project's Java files as "non-project files" and can't
follow their classes.

**Set Up Java Navigation** gives it the project's classpath: your extensions' sources, SAP's
jars, and SAP's module classes packed into jars in this extension's storage. It asks first,
then writes workspace settings; when they'd land in a `.vscode/settings.json` that git doesn't
ignore, it offers to keep the file out of git.

The **SAP Java** item in the status bar shows whether it's set up or out of date.

Libraries that don't name their Maven artifact, Spring's among them, open decompiled:
**Download Library Sources** fetches their sources from Maven Central (or a mirror), after you
agree.
