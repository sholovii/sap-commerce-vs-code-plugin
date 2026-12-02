// The setters and supertypes of the project's classes, for the property check of Spring XML and the
// kinds of interceptors: from a source file (read again when it changes), else from the class file
// in a jar or class folder.
// Whether a class has a setter for a property is answered only when every class on the way up
// is known; otherwise (a JDK superclass, Lombok, a class nowhere) the answer is "don't know".
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { classMembers, forEachJarFile, parseJavaMembers, readJarEntries, readText, type JarContents, type JarEntry, type JavaFiles } from '@vscode-hybris/core';

interface Members {
  supertypes: string[];
  /** Undefined when Lombok writes them. */
  setters: Set<string> | undefined;
  /** The fields the class declares, from a class file (a source's aren't read). */
  fields?: { name: string; type: string }[];
}

export class ClassMembersIndex {
  private readonly sources = new Map<string, { mtime: number; members: Members | null }>();
  /** Where each class's source is, once found. */
  private readonly sourceFiles = new Map<string, string>();
  private readonly compiled = new Map<string, Members | null>();
  /** The supertypes of class files read by supertypesReader, without their other members. */
  private readonly compiledSupertypes = new Map<string, string[] | null>();
  private readonly jarEntries = new Map<string, Map<string, JarEntry>>();

  constructor(
    private readonly java: JavaFiles,
    private readonly jars: () => JarContents | undefined,
    /** The classes the source folders have. */
    private readonly sourceClasses: () => ReadonlySet<string>,
    /** Where a class's source is, when that's known without looking (else JavaFiles.find looks in each source folder). */
    private readonly sourceFileOf: (className: string) => string | undefined = () => undefined,
  ) {}

  private sourceOf(className: string): string | undefined {
    if (className.includes('$') || !this.sourceClasses().has(className)) return undefined;
    let file = this.sourceFiles.get(className);
    if (!file) {
      file = this.sourceFileOf(className) ?? this.java.find(className);
      if (file) this.sourceFiles.set(className, file);
    }
    return file;
  }

  /** A class's members; null when it can't be read, undefined when it's nowhere. */
  private membersOf(className: string): Members | null | undefined {
    const file = this.sourceOf(className);
    if (file) {
      let mtime: number;
      try {
        mtime = statSync(file).mtimeMs;
      } catch {
        this.sourceFiles.delete(className);
        return undefined;
      }
      const known = this.sources.get(file);
      if (known && known.mtime === mtime) return known.members;
      const parsed = parseJavaMembers(readText(file));
      const members = parsed && parsed.className === className ? { supertypes: parsed.supertypes, setters: parsed.setters && new Set(parsed.setters) } : null;
      this.sources.set(file, { mtime, members });
      return members;
    }
    return this.compiledMembersOf(className);
  }

  /** A class's members from its class file in a jar or class folder; null when it can't be read, undefined when there is none. */
  private compiledMembersOf(className: string): Members | null | undefined {
    if (this.compiled.has(className)) return this.compiled.get(className);
    const data = this.classFile(className, this.jarEntries);
    if (data === undefined) return undefined;
    const read = data ? classMembers(data) : null;
    const members = read ? { supertypes: read.supertypes, setters: new Set(read.setters), fields: read.fields } : null;
    this.compiled.set(className, members);
    return members;
  }

  /** A class file's bytes: undefined when no jar or class folder has the class, null when it can't be read. */
  private classFile(className: string, listings: Map<string, Map<string, JarEntry>>): Buffer | null | undefined {
    const place = this.jars()?.placeOf(className);
    if (!place) return undefined;
    const entryName = `${className.replaceAll('.', '/')}.class`;
    let data: Buffer | undefined;
    if (place.endsWith('.jar')) {
      let entries = listings.get(place);
      if (!entries) {
        entries = new Map(readJarEntries(place).map((e) => [e.name, e]));
        listings.set(place, entries);
      }
      const entry = entries.get(entryName);
      if (entry) forEachJarFile(place, [entry], (_name, bytes) => (data = bytes));
    } else {
      try {
        data = readFileSync(path.join(place, ...entryName.split('/')));
      } catch {
        // Gone since it was listed.
      }
    }
    return data ?? null;
  }

  /**
   * The supertypes of classes, for reading many of them once (the beans by type): a class file read
   * for this keeps its supertypes only, not its setters and fields, and the jars' listings it needs
   * go when the reader does. On a large project that's about 35 MB less to keep.
   */
  supertypesReader(): (className: string) => readonly string[] | undefined {
    const listings = new Map<string, Map<string, JarEntry>>();
    return (className) => {
      if (this.sourceOf(className) || this.compiled.has(className)) return this.supertypesOf(className);
      if (this.compiledSupertypes.has(className)) return this.compiledSupertypes.get(className) ?? undefined;
      const data = this.classFile(className, listings);
      if (data === undefined) return undefined;
      const supertypes = (data && classMembers(data)?.supertypes) || null;
      this.compiledSupertypes.set(className, supertypes);
      return supertypes ?? undefined;
    };
  }

  /** Reads a class and its supertypes, so that later questions are quick. */
  warm(className: string): void {
    const seen = new Set<string>();
    const visit = (name: string) => {
      if (seen.has(name) || name === 'java.lang.Object') return;
      seen.add(name);
      for (const supertype of this.membersOf(name)?.supertypes ?? []) visit(supertype);
    };
    visit(className);
  }

  /**
   * The fields a class declares and its superclass, as OCC's field set builder looks fields up
   * (Class.getDeclaredField, then the superclass): from its class file; undefined when there is
   * none to read (a class only in a source folder, a JDK class, one nowhere).
   */
  declaredFieldsOf(className: string): { superclass?: string; fields: readonly { name: string; type: string }[] } | undefined {
    // Also for a class with a source: the class file of a jar has the fields (a source's aren't read).
    const members = this.compiledMembersOf(className);
    if (!members?.fields) return undefined;
    return { ...(members.supertypes[0] ? { superclass: members.supertypes[0] } : {}), fields: members.fields };
  }

  /** A class's direct superclass and interfaces; undefined when it can't be read (a JDK class, one nowhere). */
  supertypesOf(className: string): readonly string[] | undefined {
    return this.membersOf(className)?.supertypes;
  }

  /** Whether the class or a supertype has a setter for the property: undefined when that can't be told. */
  hasSetter(className: string, property: string): boolean | undefined {
    if (!property) return undefined;
    // Spring takes `setOAuth2X` and `setoAuth2X` both for the property oAuth2X.
    const setters = [`set${property[0]!.toUpperCase()}${property.slice(1)}`, `set${property}`];
    const seen = new Set<string>();
    const visit = (name: string): boolean | undefined => {
      if (seen.has(name) || name === 'java.lang.Object') return false;
      seen.add(name);
      const members = this.membersOf(name);
      const own = members?.setters;
      if (!members || !own) return undefined;
      if (setters.some((s) => own.has(s))) return true;
      let unknown = false;
      for (const supertype of members.supertypes) {
        const found = visit(supertype);
        if (found) return true;
        if (found === undefined) unknown = true;
      }
      return unknown ? undefined : false;
    };
    return visit(className);
  }
}
