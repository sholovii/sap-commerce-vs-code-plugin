import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex } from '../text';
import { parseItemsXml } from './itemsXml';
import {
  checkLocalizationFile,
  checkMissingNames,
  localizationFileName,
  localizationFileRef,
  localizationFilesOf,
  LocalizationIndex,
  parseLocalizationFile,
  resolveTypeKey,
  typeKeyShape,
  type LocalizationFileRef,
  type TypeKeyShape,
} from './localization';
import { TypeIndex } from './typeIndex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');

const ITEMS = `<items>
  <atomictypes><atomictype class="java.lang.String"/></atomictypes>
  <enumtypes>
    <enumtype code="Color" autocreate="true"><value code="RED"/><value code="green"/></enumtype>
    <enumtype code="Mood" dynamic="true" autocreate="true"><value code="HAPPY"/></enumtype>
  </enumtypes>
  <relations>
    <relation code="Gadget2Part" localized="true" autocreate="true">
      <sourceElement type="Gadget" qualifier="gadget" cardinality="one" navigable="false"/>
      <targetElement type="Part" qualifier="parts" cardinality="many"/>
    </relation>
  </relations>
  <itemtypes>
    <itemtype code="Item" autocreate="true"><attributes><attribute qualifier="pk" type="java.lang.String"/></attributes></itemtype>
    <itemtype code="GenericItem" extends="Item" autocreate="true"/>
    <itemtype code="EnumerationValue" extends="Item" autocreate="true"><attributes><attribute qualifier="code" type="java.lang.String"/></attributes></itemtype>
    <itemtype code="Gadget" extends="GenericItem" autocreate="true">
      <attributes>
        <attribute qualifier="size" type="java.lang.String"/>
        <attribute qualifier="weight" type="java.lang.String"/>
      </attributes>
    </itemtype>
    <itemtype code="SmallGadget" extends="Gadget" autocreate="true">
      <attributes>
        <attribute qualifier="pocket" type="java.lang.String"/>
        <attribute qualifier="size" type="java.lang.String" redeclare="true"/>
      </attributes>
    </itemtype>
    <itemtype code="Part" extends="GenericItem" autocreate="true"/>
    <itemtype code="Product" extends="GenericItem" autocreate="true"/>
    <itemtype code="VariantProduct" extends="Product" autocreate="true"/>
    <itemtype code="ShirtVariant" extends="VariantProduct" autocreate="true"/>
  </itemtypes>
</items>`;

const types = new TypeIndex([parseItemsXml(ITEMS, '/gadgets/resources/gadgets-items.xml', 'gadgets')]);

const shape = (key: string): TypeKeyShape => typeKeyShape(key)!;

/** What a key names, in short. */
function names(key: string): string {
  const target = resolveTypeKey(shape(key), types);
  switch (target.kind) {
    case 'type':
      return `type ${target.type.code}`;
    case 'attribute':
      return `attribute ${target.type.code}.${target.qualifier} (declared on ${target.attribute.declaredOn})`;
    case 'enumValue':
      return `value ${target.type.code}.${target.value.code}`;
    case 'unknownType':
      return `unknown type ${target.code}${target.madeFor ? ` (made for ${target.madeFor})` : ''}`;
    case 'unknownMember':
      return `unknown member ${target.type.code}.${target.member}${target.uncertain ? ` (${target.uncertain})` : ''}`;
    case 'unclear':
      return 'unclear';
  }
}

const ref = (file: string, language: string, read = true): LocalizationFileRef => ({ file, extension: 'gadgets', language, read });

describe('localization file names', () => {
  it('give the extension and the language; only a name that starts with the extension is read', () => {
    expect(localizationFileName('gadgets-locales_en.properties')).toEqual({ prefix: 'gadgets', language: 'en' });
    expect(localizationFileName('gadgets-locales_zh_TW.properties')).toEqual({ prefix: 'gadgets', language: 'zh_TW' });
    expect(localizationFileName('gadgets-locales.properties')).toBeUndefined();
    expect(localizationFileName('project.properties')).toBeUndefined();
    const extension = { name: 'gadgets', dir: '/x/gadgets' };
    expect(localizationFileRef('/x/gadgets/resources/localization/Gadgets-Locales_DE.properties', extension)).toMatchObject({ language: 'DE', read: true });
    expect(localizationFileRef('/x/gadgets/resources/localization/gadget-locales_en.properties', extension)).toMatchObject({ read: false });
    // Only the folder itself, not one below it.
    expect(localizationFileRef('/x/gadgets/resources/localization/old/gadgets-locales_en.properties', extension)).toBeUndefined();
  });

  it('are found in the loaded extensions, in load order', () => {
    const model = discoverProject(findLayoutsInFolder(shop)[0]!);
    const found = localizationFilesOf(model.extensions).map((f) => `${f.extension} ${f.language}`);
    expect(found).toEqual(['core de', 'core en', 'shopcore de', 'shopcore en']);
  });
});

describe('localization keys', () => {
  it('have four forms, in any case', () => {
    expect(typeKeyShape('type.Gadget.name')).toEqual({ field: 'name', middle: 'Gadget', middleStart: 5 });
    expect(typeKeyShape('TYPE.gadget.size.DESCRIPTION')).toEqual({ field: 'description', middle: 'gadget.size', middleStart: 5 });
    for (const other of ['type.Gadget', 'type..name', 'type.Gadget.size.defaultvalue', 'text.gadget.name', 'type.name']) expect(typeKeyShape(other), other).toBeUndefined();
  });

  it('name types, attributes (inherited, or a subtype’s through its supertype) and enum values, in any case', () => {
    expect(names('type.gadget.name')).toBe('type Gadget');
    expect(names('type.java.lang.String.name')).toBe('type java.lang.String');
    expect(names('type.SmallGadget.WEIGHT.name')).toBe('attribute SmallGadget.weight (declared on Gadget)');
    // The platform looks a subtype's attribute up through its supertypes: Gadget's key names it.
    expect(names('type.Gadget.pocket.name')).toBe('attribute Gadget.pocket (declared on SmallGadget)');
    expect(names('type.Color.GREEN.name')).toBe('value Color.green');
    // An enum's attributes, from EnumerationValue.
    expect(names('type.Color.code.name')).toBe('attribute Color.code (declared on EnumerationValue)');
    expect(names('type.Part.gadget.name')).toBe('unknown member Part.gadget (a relation end that isn\'t navigable (Gadget2Part))');
    expect(names('type.Gadget.parts.name')).toBe('attribute Gadget.parts (declared on Gadget)');
  });

  it('can name nothing, or something the files may not show', () => {
    expect(names('type.Gizmo.name')).toBe('unknown type Gizmo');
    expect(names('type.Gizmo.size.name')).toBe('unknown type Gizmo');
    expect(names('type.Gadget.colour.name')).toBe('unknown member Gadget.colour');
    expect(names('type.Color.BLUE.name')).toBe('unknown member Color.BLUE');
    expect(names('type.Mood.SAD.name')).toBe('unknown member Mood.SAD (a dynamic enum, whose values can be added at runtime)');
    expect(names('type.ShirtVariant.sleeve.name')).toBe('unknown member ShirtVariant.sleeve (a variant type, whose variant attributes are made at runtime)');
    expect(names('type.Gadget2PartpartsLocMap.name')).toBe('unknown type Gadget2PartpartsLocMap (made for Gadget2Part)');
    expect(names('type.product.size.code.name')).toBe('unclear');
  });
});

describe('the localization index', () => {
  const en = parseLocalizationFile(ref('/g/en.properties', 'en'), 'type.Gadget.name=Gadget\ntype.Gadget.size.name=Size\ntype.Gadget.weight.name=Weight\ntype.Color.RED.name=Red\n');
  const later = parseLocalizationFile(ref('/h/en.properties', 'EN'), 'type.gadget.name=Device\ntype.SmallGadget.size.name=Pocket size\ntype.SmallGadget.weight.name=\n');
  const de = parseLocalizationFile(ref('/g/de.properties', 'de'), 'type.Gadget.name=Gerät\n');
  const unread = parseLocalizationFile(ref('/g/fr.properties', 'fr', false), 'type.Gadget.name=Appareil\n');
  const index = new LocalizationIndex([en, de, unread, later]);
  const values = (list: { language: string; value: string }[]) => list.map((v) => `${v.language}: ${v.value}`);

  it('takes the last file read in load order, per language in any case, and leaves out files the platform doesn\'t read', () => {
    expect(values(index.typeNames('GADGET'))).toEqual(['de: Gerät', 'EN: Device']);
    expect(index.keysOf('gadget').map((e) => `${e.file} ${e.key}`)).toEqual(['/g/en.properties type.Gadget.name', '/g/de.properties type.Gadget.name', '/g/fr.properties type.Gadget.name', '/h/en.properties type.gadget.name']);
  });

  it('looks an attribute up from its type through the supertypes; a blank value counts as none', () => {
    expect(values(index.attributeNames(types, 'SmallGadget', 'size'))).toEqual(['EN: Pocket size']);
    expect(values(index.attributeNames(types, 'Gadget', 'size'))).toEqual(['en: Size']);
    expect(values(index.attributeNames(types, 'SmallGadget', 'weight'))).toEqual(['en: Weight']);
    expect(values(index.enumValueNames('Color', 'red'))).toEqual(['en: Red']);
  });

  it('finds the keys of a type, an attribute (on its supertypes and subtypes too) and an enum value', () => {
    const keys = (entries: { key: string }[]) => entries.map((e) => e.key);
    expect(keys(index.referencesTo(types, { kind: 'type', code: 'Gadget' }))).toEqual(['type.Gadget.name', 'type.Gadget.name', 'type.Gadget.name', 'type.gadget.name']);
    expect(keys(index.referencesTo(types, { kind: 'attribute', owner: 'Gadget', qualifier: 'size' }))).toEqual(['type.Gadget.size.name', 'type.SmallGadget.size.name']);
    expect(keys(index.referencesTo(types, { kind: 'attribute', owner: 'SmallGadget', qualifier: 'weight' }))).toEqual(['type.Gadget.weight.name', 'type.SmallGadget.weight.name']);
    expect(keys(index.referencesTo(types, { kind: 'enumValue', enumCode: 'Color', value: 'RED' }))).toEqual(['type.Color.RED.name']);
  });
});

describe('checkLocalizationFile', () => {
  /** Problems of a file's text, as `code text-at-location`. */
  function problems(text: string, options: { read?: boolean; platformInstalled?: boolean } = {}): string[] {
    const file = parseLocalizationFile(ref('/gadgets/resources/localization/gadgets-locales_en.properties', 'en', options.read ?? true), text);
    const lines = new LineIndex(text);
    return checkLocalizationFile(file, types, { platformInstalled: options.platformInstalled ?? true }).map(
      (p) => `${p.code} ${text.slice(lines.offsetAt(p.location.range.start), lines.offsetAt(p.location.range.end))}${p.owner ? ` (${p.owner})` : ''}`,
    );
  }

  it('accepts keys that name something, and keys of other forms', () => {
    expect(problems('type.Gadget.name=Gadget\ntype.gadget.SIZE.description=How big\ntype.Color.RED.name=Red\nmessage.hello=Hello\ntype.Mood.SAD.name=Sad\n')).toEqual([]);
  });

  it('reports a type or attribute that doesn\'t exist on that part of the key, and an enum value\'s description', () => {
    expect(problems('type.Gizmo.name=G\ntype.Gadget.colour.name=C\ntype.Color.BLUE.name=B\ntype.Color.RED.description=R\n')).toEqual([
      'unknown-type Gizmo',
      'unknown-attribute colour (Gadget)',
      'unknown-attribute BLUE (Color)',
      'enum-value-description type.Color.RED.description',
    ]);
    // Not while the platform isn't on disk.
    expect(problems('type.Gizmo.name=G\n', { platformInstalled: false })).toEqual([]);
  });

  it('reports a key twice, in any case, on the one that loses', () => {
    const text = 'type.Gadget.name=A\ntype.gadget.NAME=B\nhello=1\nhello=2\n';
    expect(problems(text)).toEqual(['duplicate-key type.Gadget.name', 'duplicate-key hello']);
    const file = parseLocalizationFile(ref('/f', 'en'), text);
    expect(checkLocalizationFile(file, types, { platformInstalled: true })[0]!.message).toBe('type.Gadget.name is defined again on line 2 of this file (as type.gadget.NAME: the platform reads keys in lower case), which wins.');
  });

  it('reports a file the platform doesn\'t read, once, when it has type keys', () => {
    expect(problems('hello=1\ntype.Gizmo.name=G\ntype.Gizmo.name=H\n', { read: false })).toEqual(['file-not-read type.Gizmo.name']);
    expect(problems('hello=1\n', { read: false })).toEqual([]);
  });
});

describe('checkMissingNames', () => {
  it('reports own item types, enums and attributes without a name in any language, not relations or redeclared attributes', () => {
    const file = parseLocalizationFile(ref('/g/en.properties', 'en'), 'type.Gadget.name=Gadget\ntype.Gadget.size.name=Size\ntype.Gadget.pocket.name=Pocket\ntype.Color.name=\n');
    const index = new LocalizationIndex([file]);
    const reported = checkMissingNames(index, types, { isOwn: (e) => e === 'gadgets' }).map((p) => p.message.split(' ')[0]);
    expect(reported).toContain('SmallGadget');
    expect(reported).toContain('Color');
    expect(reported).toContain('Gadget.weight');
    expect(reported).toContain('Gadget.parts');
    // Named, through its own key or a supertype's; redeclared; a relation.
    expect(reported).not.toContain('Gadget');
    expect(reported).not.toContain('Gadget.size');
    expect(reported).not.toContain('SmallGadget.pocket');
    expect(reported).not.toContain('SmallGadget.size');
    expect(reported).not.toContain('Gadget2Part');
    expect(checkMissingNames(index, types, { isOwn: () => false })).toEqual([]);
  });
});
