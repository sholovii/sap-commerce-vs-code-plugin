# Spike 0.4: Can the Java extension load a SAP Commerce project?

Date: 2026-11-25. Decides the route for phase 3 (test running).

## Question

Can Red Hat Java (and so Test Runner for Java) load a real project from the Eclipse
project files SAP Commerce extensions ship, fast enough and without disturbing the build?

## What the projects contain

| | Ant project (2211-jdk21.11) | Gradle project (2211-jdk21.18) |
|---|---|---|
| Build | ant only | SAP's `sap.commerce.build` Gradle plugin at the repo root, ant underneath |
| Eclipse projects | `bin/platform/.project`, 461 in `bin/modules`, 21 custom | `bin/platform/.project`, 460 in `bin/modules`, 17 custom |
| Custom output folders | 9 × `classes`, 2 × `eclipsebin`, 10 × `eclipsebin/notused` | 17 × `eclipsebin/notused` |
| Custom user libraries | 11 × `USER_LIBRARY/Common libs`, 1 × a storefront `node_modules` library | none |
| Jars in platform and modules | 1,426 | 1,519 |

Custom `.classpath` files reference other Eclipse projects (`/platform`, `/platformservices`,
`/customcore`) instead of jars.

## Findings

1. **Importing the Eclipse files means importing ~480 projects.** The custom ones only
   resolve if the platform and every module project they reference are imported too.
2. **Output clashes with ant.** In the ant project, 9 custom extensions compile into
   `classes`, the folder ant builds into. The Java extension would write its own class
   files there and fight ant's incremental build.
3. **Eclipse-only libraries.** `Common libs` is an Eclipse user library; VS Code has no
   equivalent, so 11 of 21 custom projects would have an unresolved classpath.
4. **Gradle import.** On the Gradle project the Java extension would also try the Gradle
   build at the root unless `java.import.gradle.enabled` is off.

We didn't start the Java extension on either project: findings 2 and 3 alone rule out
importing the Eclipse files as they are, and doing it would have written into the ant
project's `classes` folders.

## Decision

- **Phase 3 builds the ant route** (3.A1, 3.A2): our own test discovery and `ant
  unittests` / `ant integrationtests`, with results from the JUnit report. This works the
  same for ant and Gradle projects, which is what matters since most projects use ant.
- **The fast route moves to 6.8, redesigned.** Instead of the Eclipse files, generate the
  classpath ourselves and give it to the Java extension as an unmanaged folder
  (`java.project.sourcePaths` for custom sources, `java.project.referencedLibraries` for the
  ~1,500 platform and module jars, output outside the project, Eclipse and Gradle import
  turned off). Unverified: needs a real measurement of import time and memory.
- Still untested until then: the Java-extension parts of 2.5 (classes in jars) and 2.6
  (links in Java hovers).
