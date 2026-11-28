import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { discoverProject } from '../project/discovery';
import { findLayoutsInFolder } from '../project/layout';
import { LineIndex } from '../text';
import { isWidgetsXml, parseComponentDefinition, parseWidgetsXml, rootElementName, widgetSlotAt } from './backofficeWidgets';
import {
  checkWidgetsFile,
  collectWidgetsFiles,
  definitionEntriesInJars,
  definitionFilesOnDisk,
  resolveWidgetsImport,
  widgetsFilesOf,
  WidgetIndex,
  withoutBuiltCopies,
  type IndexedDefinition,
  type IndexedWidgetsFile,
  type WidgetsSource,
} from './widgetIndex';

const shop = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const hybris = path.join(shop, 'hybris');
const model = discoverProject(findLayoutsInFolder(shop)[0]!);
const moduleFile = path.join(hybris, 'bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml');
const rel = (file: string) => path.relative(hybris, file);

const read = (source: WidgetsSource) => {
  const text = readFileSync(source.file, 'utf8');
  const parsed = parseWidgetsXml(text);
  return parsed && { parsed, lines: new LineIndex(text) };
};

function indexed(file: string, text: string, role: WidgetsSource['role'] = 'module', extension = 'shopbackoffice'): IndexedWidgetsFile {
  return { source: { file, extension, role }, parsed: parseWidgetsXml(text)!, lines: new LineIndex(text) };
}

function definition(file: string, text: string): IndexedDefinition {
  return { file, definition: parseComponentDefinition(text)!, lines: new LineIndex(text) };
}

/** The fixture's definitions: the panel on disk and the stubs of the cockpit jar, written out here. */
const definitions: IndexedDefinition[] = [
  ...definitionFilesOnDisk(model).map((f) => definition(f, readFileSync(f, 'utf8'))),
  ...['borderlayout', 'explorertree', 'editorarea', 'notificationarea', 'actions/sync'].map((name) => {
    const file = path.resolve(import.meta.dirname, `../../../../fixtures/compiled/backoffice-resources/cockpitng/widgets/${name}/definition.xml`);
    return definition(`/lib/cockpitcore.jar!/cockpitng/widgets/${name}/definition.xml`, readFileSync(file, 'utf8'));
  }),
];

describe('parseWidgetsXml', () => {
  const text = readFileSync(moduleFile, 'utf8');
  const file = parseWidgetsXml(text)!;
  const at = (needle: string, inside = 1) => widgetSlotAt(file, text.indexOf(needle) + inside);

  it('reads widgets as nested, extensions with what they add and remove, connections and imports', () => {
    expect(file.roots).toEqual([]);
    expect(file.widgets.map((w) => `${w.id.value} ${w.definition?.value} in ${w.parent} ${w.inExtension ? 'by an extension' : ''}`.trim())).toEqual([
      'warrantyPanel shop.backoffice.widgets.warrantypanel in mainSlot by an extension',
    ]);
    expect(file.widgets[0]!.sockets.map((s) => `${s.direction} ${s.id.value}`)).toEqual(['input warrantyChanged']);
    expect(file.extensions.map((e) => `${e.widgetId.value}: ${e.widgets.map((w) => w.id.value).join(',')} ${e.removes.map((r) => `-${r.value}`).join(',')}`.trim())).toEqual(['mainSlot: warrantyPanel', 'editorArea:  -editorToolbar']);
    expect(file.connections.map((c) => `${c.source?.value}.${c.output?.value} → ${c.target?.value}.${c.input?.value}`)).toEqual([
      'explorerTree.nodeSelected → warrantyPanel.selectedNode',
      'warrantyPanel.warrantySelected → editorArea.inputObject',
      'STUB_cockpit.actions.sync.syncContext → warrantyPanel.refresh',
      'editorArea.cockpit.action.delete.success → warrantyPanel.warrantyChanged',
    ]);
    expect(file.imports.map((i) => i.value)).toEqual(['shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml']);
  });

  it('knows what each value at the cursor is, with the widget a socket belongs to', () => {
    expect(at('id="warrantyPanel"', 5)).toMatchObject({ kind: 'widget', role: 'declaration', value: 'warrantyPanel' });
    expect(at('widgetId="mainSlot"', 11)).toMatchObject({ kind: 'widget', role: 'extension', value: 'mainSlot' });
    expect(at('remove widgetId="editorToolbar"', 18)).toMatchObject({ kind: 'widget', role: 'remove', value: 'editorToolbar' });
    expect(at('sourceWidgetId="explorerTree"', 17)).toMatchObject({ kind: 'widget', role: 'source', value: 'explorerTree' });
    expect(at('targetWidgetId="editorArea"', 17)).toMatchObject({ kind: 'widget', role: 'target', value: 'editorArea' });
    expect(at('widgetDefinitionId="shop', 21)).toMatchObject({ kind: 'definition', value: 'shop.backoffice.widgets.warrantypanel' });
    expect(at('outputId="nodeSelected"', 11)).toMatchObject({ kind: 'socket', direction: 'output', widget: 'explorerTree', declaration: false });
    expect(at('inputId="selectedNode"', 10)).toMatchObject({ kind: 'socket', direction: 'input', widget: 'warrantyPanel' });
    expect(at('input id="warrantyChanged"', 11)).toMatchObject({ kind: 'socket', direction: 'input', widget: 'warrantyPanel', declaration: true });
    expect(at('resource="shopbackoffice', 11)).toMatchObject({ kind: 'import' });
    // The end of a value counts, for a cursor after its last character.
    expect(widgetSlotAt(file, text.indexOf('"explorerTree"') + '"explorerTree'.length)).toMatchObject({ value: 'explorerTree' });
    expect(widgetSlotAt(file, text.indexOf('<widget-connection'))).toBeUndefined();
  });

  it('tells a widgets file by its root element, past comments and the declaration', () => {
    expect(isWidgetsXml('<?xml version="1.0"?>\n<!-- <beans> -->\n<widgets>')).toBe(true);
    expect(isWidgetsXml('<beans xmlns="http://www.springframework.org/schema/beans"/>')).toBe(false);
    expect(rootElementName('<!-- open')).toBeUndefined();
    expect(parseWidgetsXml('<config/>')).toBeUndefined();
  });

  it('reads nested widgets and keeps going past a widget without an id', () => {
    const nested = parseWidgetsXml('<widgets><widget id="a" widgetDefinitionId="d"><widget widgetDefinitionId="x"><widget id="c" widgetDefinitionId="d"/></widget><widget id="b" widgetDefinitionId="d" template="true"/></widget></widgets>')!;
    expect(nested.widgets.map((w) => `${w.id.value}<${w.parent ?? ''}${w.template ? ' template' : ''}`)).toEqual(['a<', 'c<a', 'b<a template']);
    expect(nested.roots[0]!.children.map((w) => w.id.value)).toEqual(['b']);
  });
});

describe('parseComponentDefinition', () => {
  it('reads the id, what it extends, its name and sockets', () => {
    const text = readFileSync(path.join(hybris, 'bin/custom/shop/shopbackoffice/backoffice/resources/widgets/warrantypanel/definition.xml'), 'utf8');
    const d = parseComponentDefinition(text)!;
    expect({ kind: d.kind, id: d.id?.value, extends: d.extends?.value, name: d.name }).toEqual({ kind: 'widget', id: 'shop.backoffice.widgets.warrantypanel', extends: 'cockpit.widgets.borderlayout', name: 'Warranty Panel' });
    expect(d.sockets.map((s) => `${s.direction} ${s.id.value} ${s.type}`)).toEqual(['input selectedNode java.lang.Object', 'input refresh java.lang.Object', 'output warrantySelected java.lang.Object']);
    expect(text.slice(d.id!.start, d.id!.end)).toBe('shop.backoffice.widgets.warrantypanel');
  });

  it('reads action and editor definitions, and one without an id that changes another', () => {
    expect(parseComponentDefinition('<action-definition id="a"><sockets><output id="o"/></sockets></action-definition>')).toMatchObject({ kind: 'action', id: { value: 'a' } });
    expect(parseComponentDefinition('<editor-definition id="e"/>')?.kind).toBe('editor');
    const extending = parseComponentDefinition('<widget-definition extends="base"><controller class="X"/></widget-definition>')!;
    expect(extending.id).toBeUndefined();
    expect(extending.extends?.value).toBe('base');
    expect(parseComponentDefinition('<widgets/>')).toBeUndefined();
  });
});

describe('the widgets files the Backoffice reads', () => {
  it('are its own file, then each module\'s in load order, then what they import', () => {
    expect(widgetsFilesOf(model).map((s) => `${s.role} ${rel(s.file)}`)).toEqual([
      'main bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets.xml',
      'module bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml',
    ]);
    expect(collectWidgetsFiles(model, read).map((f) => `${f.source.role} ${f.source.extension} ${rel(f.source.file)}`)).toEqual([
      'main backoffice bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets.xml',
      'module shopbackoffice bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml',
      'import backoffice bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets/backoffice-notification-widgets.xml',
      'import shopbackoffice bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml',
    ]);
  });

  it('resolve an import on the classpath: next to the importing file, from the root with a /, in another extension\'s resources', () => {
    const importer = { file: moduleFile, extension: 'shopbackoffice', role: 'module' as const };
    expect(rel(resolveWidgetsImport(model, importer, 'shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml')!)).toBe(
      'bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml',
    );
    expect(rel(resolveWidgetsImport(model, importer, '/backoffice-widgets/backoffice-notification-widgets.xml')!)).toBe(
      'bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets/backoffice-notification-widgets.xml',
    );
    const nested = { file: path.join(hybris, 'bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets/shopbackoffice-warranty-widgets.xml'), extension: 'shopbackoffice', role: 'import' as const };
    expect(rel(resolveWidgetsImport(model, nested, '../shopbackoffice-backoffice-widgets.xml')!)).toBe('bin/custom/shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml');
    expect(resolveWidgetsImport(model, importer, '../../extensioninfo.xml')).toBeUndefined();
    expect(resolveWidgetsImport(model, importer, 'missing.xml')).toBeUndefined();
  });

  it('take definitions from cockpitng/ of any jar and from anywhere in a module\'s _bof.jar, and drop a module\'s built copies', () => {
    const entries = definitionEntriesInJars([
      ['/b/lib/cockpit.jar', 'cockpitng/widgets/a/definition.xml'],
      ['/b/lib/cockpit.jar', 'other/definition.xml'],
      ['/b/lib/cockpit.jar', 'cockpitng/widgets/a/widgets.xml'],
      ['/m/resources/backoffice/m_bof.jar', 'cockpitng/cancel/definition.xml'],
    ]);
    expect([...entries]).toEqual([
      ['/b/lib/cockpit.jar', ['cockpitng/widgets/a/definition.xml']],
      ['/m/resources/backoffice/m_bof.jar', ['cockpitng/cancel/definition.xml']],
    ]);
    const onDisk = definition('/m/backoffice/resources/widgets/p/definition.xml', '<widget-definition id="p"/>');
    const built = definition('/m/resources/backoffice/m_bof.jar!/cockpitng/widgets/p/definition.xml', '<widget-definition id="p"/>');
    const onlyBuilt = definition('/m/resources/backoffice/m_bof.jar!/cockpitng/widgets/q/definition.xml', '<widget-definition id="q"/>');
    const otherModule = definition('/n/resources/backoffice/n_bof.jar!/cockpitng/widgets/p/definition.xml', '<widget-definition id="p"/>');
    expect(withoutBuiltCopies([onDisk, built, onlyBuilt, otherModule]).map((d) => d.file)).toEqual([onDisk.file, onlyBuilt.file, otherModule.file]);
  });
});

describe('WidgetIndex', () => {
  const files = collectWidgetsFiles(model, read);
  const index = new WidgetIndex(files, definitions, true, true);

  it('finds where each widget is declared, in any file, and a STUB_ id\'s action', () => {
    expect(index.declarations('editorArea').map((d) => rel(d.file.source.file))).toEqual(['bin/modules/backoffice-framework/backoffice/resources/backoffice-widgets.xml']);
    expect(index.declarations('warrantyList').map((d) => d.widget.parent)).toEqual(['warrantyPanel']);
    expect(index.declarations('notificationArea')).toHaveLength(1);
    expect(index.stubDefinition('STUB_cockpit.actions.sync')?.definition.kind).toBe('action');
    expect(index.stubDefinition('STUB_cockpit.widgets.explorertree')).toBeUndefined();
    expect(index.stubIds()).toEqual(['STUB_cockpit.actions.sync']);
    expect(index.knows('editorArea')).toBe(true);
    expect(index.knows('editorAreaa')).toBe(false);
    expect(index.knows('${prefix}-tree')).toBeUndefined();
    expect(index.references('warrantyPanel').map((r) => `${path.basename(r.file.source.file)} ${r.slot.role}`)).toEqual([
      'shopbackoffice-backoffice-widgets.xml target',
      'shopbackoffice-backoffice-widgets.xml source',
      'shopbackoffice-backoffice-widgets.xml target',
      'shopbackoffice-backoffice-widgets.xml target',
      'shopbackoffice-warranty-widgets.xml extension',
      'shopbackoffice-warranty-widgets.xml target',
    ]);
  });

  it('gives a widget the sockets of its definition, the ones it extends, and its virtual sockets', () => {
    const panel = index.socketsOf('warrantyPanel');
    expect(panel.complete).toBe(true);
    expect(panel.sockets.map((s) => `${s.direction} ${s.id}${s.virtual ? ' (virtual)' : ''}`)).toEqual(['input warrantyChanged (virtual)', 'input selectedNode', 'input refresh', 'output warrantySelected', 'input activate']);
    expect(index.socketsOf('editorArea').sockets.map((s) => s.id)).toEqual(['cockpit.action.delete.success', 'inputObject', 'currentObject']);
    expect(index.socketsOf('STUB_cockpit.actions.sync').sockets.map((s) => s.id)).toEqual(['syncContext']);
    expect(index.socketsOf('nowhere').complete).toBe(false);
    // Without the jars' definitions, not known in full.
    expect(new WidgetIndex(files, definitions, true, false).socketsOf('warrantyPanel').complete).toBe(false);
  });

  it('lists a definition and those that change it without an id of their own', () => {
    const extending = definition('/x/definition.xml', '<widget-definition extends="cockpit.widgets.editorarea"/>');
    const withExtension = new WidgetIndex(files, [...definitions, extending], true, true);
    const found = withExtension.definitionsOf('cockpit.widgets.editorarea');
    expect(found.own.map((d) => d.file)).toEqual(['/lib/cockpitcore.jar!/cockpitng/widgets/editorarea/definition.xml']);
    expect(found.extending.map((d) => d.file)).toEqual(['/x/definition.xml']);
    expect(withExtension.definitionCodes()).toContain('shop.backoffice.widgets.warrantypanel');
  });
});

describe('checkWidgetsFile', () => {
  const others = collectWidgetsFiles(model, read).filter((f) => f.source.role !== 'module');
  function problems(body: string, complete = true, jars = true): string[] {
    const text = `<widgets>\n${body}\n</widgets>`;
    const file = indexed('/m/resources/m-backoffice-widgets.xml', text);
    const index = new WidgetIndex([...others, file], definitions, complete, jars);
    return checkWidgetsFile(file, index).map((p) => `${p.code} ${text.slice(file.lines.offsetAt(p.location.range.start), file.lines.offsetAt(p.location.range.end))}: ${p.message}`);
  }

  it('finds nothing in the fixture\'s own files', () => {
    const files = collectWidgetsFiles(model, read);
    const index = new WidgetIndex(files, definitions, true, true);
    expect(files.flatMap((f) => checkWidgetsFile(f, index))).toEqual([]);
  });

  it('reports a connection or an extension to a widget no file declares, and a STUB_ of no action or editor', () => {
    expect(
      problems(
        '<widget-connection sourceWidgetId="explorerTre" outputId="nodeSelected" targetWidgetId="editorArea" inputId="inputObject"/>\n' +
          '<widget-extension widgetId="mainSlott"/>\n' +
          '<widget-connection sourceWidgetId="STUB_cockpit.actions.nosuch" outputId="o" targetWidgetId="editorArea" inputId="inputObject"/>',
      ),
    ).toEqual([
      'unknown-widget explorerTre: No Backoffice widgets file declares a widget "explorerTre": the Backoffice drops this connection without a message',
      'unknown-widget mainSlott: No Backoffice widgets file declares a widget "mainSlott": the Backoffice logs an error and leaves this extension out',
      'unknown-widget STUB_cockpit.actions.nosuch: No action or editor definition "cockpit.actions.nosuch" has sockets for a stub widget: the Backoffice drops this connection without a message',
    ]);
  });

  it('says so when the widget is declared only at the top level of a module\'s file', () => {
    expect(problems('<widget id="loose" widgetDefinitionId="cockpit.widgets.borderlayout"/>\n<widget-connection sourceWidgetId="loose" outputId="o" targetWidgetId="editorArea" inputId="inputObject"/>')).toEqual([
      'unknown-widget loose: Widget "loose" is declared only in m-backoffice-widgets.xml outside a widget-extension, which the Backoffice doesn\'t take from a module\'s file',
    ]);
  });

  it('stays silent without the Backoffice\'s own file, about STUB_ ids without the jars, and about template parameters', () => {
    const body = '<widget-connection sourceWidgetId="explorerTre" outputId="o" targetWidgetId="STUB_cockpit.actions.nosuch" inputId="i"/>';
    expect(problems(body, false, false)).toEqual([]);
    expect(problems(body, true, false).map((p) => p.split(':')[0])).toEqual(['unknown-widget explorerTre']);
    expect(problems('<widget-connection sourceWidgetId="${prefix}-tree" outputId="o" targetWidgetId="editorArea" inputId="inputObject"/>')).toEqual([]);
  });

  it('reports an id declared twice in one file, not one declared in another file too', () => {
    expect(
      problems(
        '<widget-extension widgetId="mainSlot">\n<widget id="twice" widgetDefinitionId="d"/>\n<widget id="twice" widgetDefinitionId="d"/>\n<widget id="editorArea" widgetDefinitionId="d"/>\n</widget-extension>',
      ),
    ).toEqual(['duplicate-widget twice: Widget "twice" is declared twice in this file (first on line 3): connections and extensions reach only the first, as the Backoffice looks widgets up by id']);
  });
});
