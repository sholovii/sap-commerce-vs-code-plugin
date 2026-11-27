// Reads one <extension>-beans.xml (DTO beans, enums and events) with positions,
// and merges all of them in load order.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { ProjectModel } from '../project/discovery';
import { LineIndex, type Location } from '../text';
import { attribute, childElement, childElements, findAttribute, parseXml, type XmlElement } from '../xml';
import { readText } from '../readText';

export type BeanKind = 'bean' | 'enum' | 'event';

export interface BeanPropertyDeclaration {
  name: string;
  type: string;
  extension: string;
  location: Location;
  typeLocation?: Location;
  /** The type as written, entities not decoded: `java.util.List&lt;a.B>`. */
  typeSource?: string;
  description?: string;
}

export interface BeanDeclaration {
  className: string;
  kind: BeanKind;
  extension: string;
  /** The `class` value. */
  location: Location;
  /** The class as written, entities not decoded. */
  classSource?: string;
  extends?: string;
  abstract?: boolean;
  deprecated?: string;
  description?: string;
  properties: BeanPropertyDeclaration[];
  values: { name: string; location: Location }[];
}

/** A class name used in `extends` or inside a property type such as `java.util.List<a.B>`. */
export interface BeanReference {
  className: string;
  location: Location;
}

export interface BeansFile {
  file: string;
  extension: string;
  beans: BeanDeclaration[];
  references: BeanReference[];
}

const QUALIFIED_NAME = /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/g;

export function parseBeansXml(text: string, file: string, extension: string): BeansFile {
  const result: BeansFile = { file, extension, beans: [], references: [] };
  const root = parseXml(text).root;
  if (!root) return result;
  const lines = new LineIndex(text);
  const locate = (element: XmlElement, name: string): Location | undefined => {
    const a = findAttribute(element, name);
    return a ? { file, range: lines.range(a.valueRange) } : undefined;
  };
  /** References to every qualified class name inside an attribute value. */
  const referencesIn = (element: XmlElement, name: string) => {
    const a = findAttribute(element, name);
    if (!a) return;
    const raw = text.slice(a.valueRange.start, a.valueRange.end);
    for (const m of raw.replaceAll('&lt;', '<   ').replaceAll('&gt;', '>   ').matchAll(QUALIFIED_NAME)) {
      const start = a.valueRange.start + m.index;
      result.references.push({ className: m[0], location: { file, range: lines.range({ start, end: start + m[0].length }) } });
    }
  };
  const description = (element: XmlElement) => childElement(element, 'description')?.text.trim() || undefined;

  for (const element of root.children) {
    if (element.name !== 'bean' && element.name !== 'enum' && element.name !== 'event') continue;
    const className = attribute(element, 'class');
    const location = locate(element, 'class');
    if (!className || !location) continue;
    const declaration: BeanDeclaration = {
      className,
      kind: element.name,
      extension,
      location,
      properties: childElements(element, 'property').flatMap((p) => {
        const name = attribute(p, 'name');
        const nameLocation = locate(p, 'name');
        if (!name || !nameLocation) return [];
        referencesIn(p, 'type');
        const typeLocation = locate(p, 'type');
        const property: BeanPropertyDeclaration = { name, type: attribute(p, 'type') ?? '', extension, location: nameLocation };
        if (typeLocation) property.typeLocation = typeLocation;
        const typeAttribute = findAttribute(p, 'type');
        if (typeAttribute) property.typeSource = text.slice(typeAttribute.valueRange.start, typeAttribute.valueRange.end);
        const d = description(p);
        if (d) property.description = d;
        return [property];
      }),
      values: childElements(element, 'value').flatMap((v) => {
        const name = v.text.trim();
        return name ? [{ name, location: { file, range: lines.range({ start: v.range.start, end: v.range.end }) } }] : [];
      }),
    };
    const classAttribute = findAttribute(element, 'class')!;
    declaration.classSource = text.slice(classAttribute.valueRange.start, classAttribute.valueRange.end);
    const extendsValue = attribute(element, 'extends');
    if (extendsValue) {
      declaration.extends = extendsValue;
      referencesIn(element, 'extends');
    }
    if (attribute(element, 'abstract') === 'true') declaration.abstract = true;
    const deprecated = attribute(element, 'deprecated');
    if (deprecated) declaration.deprecated = deprecated;
    const d = description(element);
    if (d) declaration.description = d;
    result.beans.push(declaration);
  }
  return result;
}

export interface BeanInfo {
  className: string;
  simpleName: string;
  kind: BeanKind;
  /** In load order; the first one creates the bean, later ones add properties. */
  declarations: BeanDeclaration[];
  extends?: string;
  /** Properties from every declaration, in load order; a later one with the same name wins. */
  properties: BeanPropertyDeclaration[];
  values: { name: string; location: Location }[];
}

export class BeanIndex {
  private readonly beans = new Map<string, BeanInfo>();
  private readonly referencesByClass = new Map<string, BeanReference[]>();

  constructor(readonly files: readonly BeansFile[]) {
    for (const file of files) {
      for (const declaration of file.beans) {
        let info = this.beans.get(declaration.className);
        if (!info) {
          info = {
            className: declaration.className,
            simpleName: declaration.className.slice(declaration.className.lastIndexOf('.') + 1),
            kind: declaration.kind,
            declarations: [],
            properties: [],
            values: [],
          };
          this.beans.set(declaration.className, info);
        }
        info.declarations.push(declaration);
        info.extends ??= declaration.extends;
        for (const property of declaration.properties) {
          const existing = info.properties.findIndex((p) => p.name === property.name);
          if (existing >= 0) info.properties.splice(existing, 1);
          info.properties.push(property);
        }
        info.values.push(...declaration.values);
      }
      for (const reference of file.references) {
        this.referencesByClass.set(reference.className, [...(this.referencesByClass.get(reference.className) ?? []), reference]);
      }
    }
  }

  get size(): number {
    return this.beans.size;
  }

  get(className: string): BeanInfo | undefined {
    return this.beans.get(className);
  }

  all(): BeanInfo[] {
    return [...this.beans.values()];
  }

  referencesTo(className: string): BeanReference[] {
    return this.referencesByClass.get(className) ?? [];
  }

  /** Own and inherited properties, nearest bean first. */
  propertiesOf(className: string): { property: BeanPropertyDeclaration; declaredOn: string }[] {
    const result: { property: BeanPropertyDeclaration; declaredOn: string }[] = [];
    const seen = new Set<string>();
    for (let current = this.get(className); current && !seen.has(current.className); current = current.extends ? this.get(current.extends) : undefined) {
      seen.add(current.className);
      for (const property of current.properties) {
        if (result.some((r) => r.property.name === property.name)) continue;
        result.push({ property, declaredOn: current.className });
      }
    }
    return result;
  }
}

export function beansXmlPath(extensionDir: string, extensionName: string): string {
  return path.join(extensionDir, 'resources', `${extensionName}-beans.xml`);
}

/** The beans.xml files of the loaded extensions, in load order. */
export function beansFilesOf(project: ProjectModel): { file: string; extension: string }[] {
  return project.extensions
    .map((e) => ({ file: beansXmlPath(e.dir, e.name), extension: e.name }))
    .filter((f) => existsSync(f.file));
}

export function buildBeanIndex(project: ProjectModel): BeanIndex {
  return new BeanIndex(beansFilesOf(project).map((f) => parseBeansXml(readText(f.file), f.file, f.extension)));
}
