// What the project's jars hold, by name: their classes (for a bean's `class` in Spring XML) and
// their XML files (for imports of `classpath:` files that are inside jars, such as the
// Backoffice's cockpit beans, which the Spring index doesn't read). From each jar's central
// directory only: every jar of the platform and of each loaded extension. Also the class
// folders of extensions that come compiled (classes without src), listed the same way.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { forEachJarFile, readJarEntries } from './classFile';
import type { ProjectModel } from '../project/discovery';

export interface JarListing {
  /** Class names with dots, nested classes with `$`. */
  classes: string[];
  /** Paths of its XML files. */
  xml: string[];
}

export function jarListing(jar: string): JarListing {
  const classes: string[] = [];
  const xml: string[] = [];
  for (const { name } of readJarEntries(jar)) {
    if (name.endsWith('.class')) {
      if (name.startsWith('META-INF/') || name.endsWith('module-info.class') || name.endsWith('package-info.class')) continue;
      classes.push(name.slice(0, -'.class'.length).replaceAll('/', '.'));
    } else if (name.endsWith('.xml')) xml.push(name);
  }
  return { classes, xml };
}

// resources/backoffice holds SAP's Backoffice extensions' classes (<ext>_bof.jar).
const JAR_FOLDERS = ['lib', 'bin', 'web/webroot/WEB-INF/lib', 'resources/backoffice'];

/** A file inside a jar, as the indexes name it: `<jar>!/<entry>`. */
export function jarEntryPath(jar: string, entry: string): string {
  return `${jar}!/${entry.replace(/^\/+/, '')}`;
}

/** The jar and entry of such a path; undefined for a plain file. */
export function jarEntryOf(file: string): { jar: string; entry: string } | undefined {
  const m = /^(.+?\.jar)!\/(.+)$/i.exec(file);
  return m ? { jar: m[1]!, entry: m[2]! } : undefined;
}

/** The text of a file inside a jar (UTF-8); undefined when it isn't there. */
export function readJarEntryText(file: string): string | undefined {
  const at = jarEntryOf(file);
  if (!at) return undefined;
  const entry = readJarEntries(at.jar).find((e) => e.name === at.entry);
  let text: string | undefined;
  if (entry) forEachJarFile(at.jar, [entry], (_name, data) => (text = data.toString('utf8')));
  return text;
}

/** The classes under a class folder. */
export function classFolderListing(dir: string): JarListing {
  const classes: string[] = [];
  const pending: { dir: string; prefix: string }[] = [{ dir, prefix: '' }];
  for (let current = pending.pop(); current; current = pending.pop()) {
    let entries;
    try {
      entries = readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) pending.push({ dir: path.join(current.dir, entry.name), prefix: `${current.prefix}${entry.name}.` });
      else if (entry.name.endsWith('.class') && entry.name !== 'module-info.class' && entry.name !== 'package-info.class') classes.push(`${current.prefix}${entry.name.slice(0, -'.class'.length)}`);
    }
  }
  return { classes, xml: [] };
}

/** Class folders of extensions that come compiled: `classes` without `src`, `WEB-INF/classes` without `web/src`. */
export function projectClassFolders(project: ProjectModel): string[] {
  const folders: string[] = [];
  for (const extension of project.extensions) {
    for (const [classes, sources] of [
      ['classes', 'src'],
      ['web/webroot/WEB-INF/classes', 'web/src'],
      ['backoffice/classes', 'backoffice/src'],
    ] as const) {
      const dir = path.join(extension.dir, ...classes.split('/'));
      if (existsSync(dir) && !existsSync(path.join(extension.dir, ...sources.split('/')))) folders.push(dir);
    }
  }
  return folders;
}

/** Every jar of the project: the platform's own folders, and each loaded extension's lib, bin and WEB-INF/lib. */
export function projectJars(project: ProjectModel): string[] {
  const folders: string[] = [];
  const platform = project.layout.platformDir;
  if (platform) folders.push(path.join(platform, 'lib'), path.join(platform, 'lib', 'dbdriver'), path.join(platform, 'tomcat', 'lib'), path.join(platform, 'bootstrap', 'bin'));
  for (const extension of project.extensions) for (const folder of JAR_FOLDERS) folders.push(path.join(extension.dir, ...folder.split('/')));
  const jars: string[] = [];
  for (const folder of folders) {
    let names: string[];
    try {
      names = readdirSync(folder).sort();
    } catch {
      continue;
    }
    for (const name of names) if (name.endsWith('.jar') && !name.endsWith('-sources.jar') && !name.endsWith('-javadoc.jar')) jars.push(path.join(folder, name));
  }
  return jars;
}

/** The classes and XML files of a set of jars. */
export class JarContents {
  /** Each class, and which of `places` (a jar or a class folder) has it first. */
  private readonly classes = new Map<string, number>();
  private readonly places: string[] = [];
  private readonly xml = new Map<string, string>();
  private bySimpleName: Map<string, string[]> | undefined;
  private readonly listings: (readonly [string, JarListing])[] = [];

  constructor(listings: Iterable<readonly [string, JarListing]>) {
    for (const [jar, listing] of listings) {
      this.listings.push([jar, listing]);
      const place = this.places.push(jar) - 1;
      for (const name of listing.classes) if (!this.classes.has(name)) this.classes.set(name, place);
      for (const name of listing.xml) if (!this.xml.has(name)) this.xml.set(name, jar);
    }
  }

  get classCount(): number {
    return this.classes.size;
  }

  /** The jar or class folder with a class (`a.b.C`, nested ones with `$`). */
  placeOf(name: string): string | undefined {
    const place = this.classes.get(name);
    return place === undefined ? undefined : this.places[place];
  }

  /** Whether a class is in a jar: `a.b.C`, or a nested class as `a.b.C$D` or `a.b.C.D`. */
  hasClass(name: string): boolean {
    if (this.classes.has(name)) return true;
    // A nested class written with dots: turn the dots before capitalized names into `$`, from the right.
    let candidate = name;
    for (let i = candidate.lastIndexOf('.'); i > 0; i = candidate.lastIndexOf('.', i - 1)) {
      if (!/^[A-Z]/.test(candidate.slice(i + 1))) break;
      candidate = `${candidate.slice(0, i)}$${candidate.slice(i + 1)}`;
      if (this.classes.has(candidate)) return true;
    }
    return false;
  }

  /** The jar with an XML file at `resource` (a classpath path; a leading `/` is dropped). */
  xmlIn(resource: string): string | undefined {
    return this.xml.get(resource.replace(/^\/+/, ''));
  }

  /** Every XML file of the jars, with the first jar that has it. */
  xmlFiles(): IterableIterator<[string, string]> {
    return this.xml.entries();
  }

  /** Every XML file of every jar (not only the first jar that has a path): `[jar, entry]`. */
  *allXml(): IterableIterator<readonly [string, string]> {
    for (const [jar, listing] of this.listings) for (const entry of listing.xml) yield [jar, entry];
  }

  /** Classes with this simple name, for a class that moved package. */
  classesNamed(simpleName: string): string[] {
    if (!this.bySimpleName) {
      this.bySimpleName = new Map();
      for (const name of this.classes.keys()) {
        const simple = name.slice(Math.max(name.lastIndexOf('.'), name.lastIndexOf('$')) + 1);
        const list = this.bySimpleName.get(simple);
        if (list) list.push(name);
        else this.bySimpleName.set(simple, [name]);
      }
    }
    return this.bySimpleName.get(simpleName) ?? [];
  }
}
