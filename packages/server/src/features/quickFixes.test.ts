import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CHECKS, checkSettingKey, findLayoutsInFolder, parseFlexibleSearch, parseImpex, parseProcessXml, problemData, type CheckKind, type ProblemData } from '@vscode-hybris/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { DiagnosticSeverity, type CodeAction, type Diagnostic, type TextEdit } from 'vscode-languageserver';
import { CheckSettings } from '../checkSettings';
import { Workspace, type ProjectState } from '../workspace';
import { backofficeDiagnosticsByFile, backofficeFile } from './backoffice';
import { widgetDiagnosticsByFile, widgetsFile } from './backofficeWidgets';
import type { FileKind } from './fileKind';
import { FILE_KINDS } from './fileKinds';
import { flexibleSearchFile, fxsDiagnostics, polyglotFile } from './flexibleSearch';
import { groovyFile } from './groovy';
import { impexDiagnostics, impexFile } from './impex';
import { itemsDiagnosticsByFile } from './itemsChecks';
import { itemsFile } from './itemsXml';
import { javaFile } from './java';
import { groovyQueriesIn, javaQueriesIn, javaQueryDiagnostics } from './javaQueries';
import { localizationDiagnosticsByFile, localizationFile } from './localization';
import { processDiagnostics, processFile } from './processXml';
import { closest, quickFixes } from './quickFixes';
import { prepareRename, rename } from './rename';
import { springDiagnosticsByFile } from './springChecks';
import { springFile } from './springXml';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
project.load();
const uri = 'file:///x';
const custom = (file: string) => path.join(fixture, 'hybris/bin/custom', file);
const processFileName = custom('shop/shopcore/resources/shopcore/processes/warranty-process.xml');

/** The text after a code action's edit. */
function applied(text: string, action: CodeAction): string {
  const edit = action.edit!.changes![uri]![0]!;
  const lines = text.split('\n');
  const offset = (p: { line: number; character: number }) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  return text.slice(0, offset(edit.range.start)) + edit.newText + text.slice(offset(edit.range.end));
}

function applyEdits(text: string, edits: TextEdit[]): string {
  const lines = text.split('\n');
  const offset = (p: { line: number; character: number }) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
  return [...edits].sort((a, b) => offset(b.range.start) - offset(a.range.start)).reduce((t, e) => t.slice(0, offset(e.range.start)) + e.newText + t.slice(offset(e.range.end)), text);
}

/** The fixes the server offers for a problem of a document of `kind`. */
const fixesOf = (kind: FileKind, text: string, diagnostic: Diagnostic, at: ProjectState = project) => quickFixes(kind.quickFixes, { project: at, uri, text }, diagnostic);

describe('quick fixes', () => {
  it('pick the closest names, a few edits away', () => {
    expect(closest('Warranti', ['Warranty', 'Product', 'WarrantyType'])).toEqual(['Warranty']);
    expect(closest('xyz', ['Warranty'])).toEqual([]);
  });

  it('suggest types, attributes and macros for an ImpEx file', () => {
    const text = '$lang=en\nINSERT Warranti;code[unique=true];yeers;name[lang=$lnag]\n;a;1;A\n';
    const fixes = impexDiagnostics(project, parseImpex(text)).flatMap((d) => fixesOf(impexFile, text, d));
    expect(fixes.map((f) => f.title)).toEqual(expect.arrayContaining(['Change to "Warranty"', 'Change to "$lang"']));
    const typeFix = fixes.find((f) => f.title === 'Change to "Warranty"')!;
    expect(applied(text, typeFix).split('\n')[1]).toBe('INSERT Warranty;code[unique=true];yeers;name[lang=$lnag]');
    // With the type right, the attribute gets its suggestion too.
    const fixedType = text.replace('Warranti', 'Warranty');
    const attributeFixes = impexDiagnostics(project, parseImpex(fixedType)).flatMap((d) => fixesOf(impexFile, fixedType, d));
    expect(attributeFixes.map((f) => f.title)).toContain('Change to "years"');
  });

  it('add the missing $END_USERRIGHTS after the rights', () => {
    const text = '$START_USERRIGHTS\nType;UID;MemberOfGroups\nUserGroup;g;\n\nINSERT Warranty;code\n;a\n';
    const [fix] = impexDiagnostics(project, parseImpex(text)).flatMap((d) => fixesOf(impexFile, text, d)).filter((f) => f.title === 'Add $END_USERRIGHTS');
    expect(applied(text, fix!)).toBe('$START_USERRIGHTS\nType;UID;MemberOfGroups\nUserGroup;g;\n$END_USERRIGHTS\n\nINSERT Warranty;code\n;a\n');
  });

  it('suggest nodes and beans for a business process', () => {
    const text = readFileSync(processFileName, 'utf8').replace('to="success"', 'to="sucess"').replace('bean="checkWarrantyAction"', 'bean="checkWarrantyActon"');
    const diagnostics = processDiagnostics({ project, uri, file: processFileName, text, definition: parseProcessXml(text)! });
    const titles = diagnostics.flatMap((d) => fixesOf(processFile, text, d)).map((f) => f.title);
    expect(titles).toEqual(expect.arrayContaining(['Change to "success"', 'Change to "checkWarrantyAction"']));
  });
});

describe('quick fixes for Spring XML', () => {
  it('suggest the names of the context the problem names', () => {
    const text = '<ref bean="shopocWarrantyFacade"/>';
    const at = text.indexOf('shopoc');
    const range = { start: { line: 0, character: at }, end: { line: 0, character: at + 'shopocWarrantyFacade'.length } };
    const message = 'No Spring bean or alias "shopocWarrantyFacade" in the shopocc web context';
    const problem = { range, message, code: 'unknown-bean' };
    expect(fixesOf(springFile, text, { ...problem, data: { context: 'web:shopocc' } }).map((f) => f.title)[0]).toBe('Change to "shopoccWarrantyFacade"');
    // Without a context, not the web context's names.
    expect(fixesOf(springFile, text, problem).map((f) => f.title)).not.toContain('Change to "shopoccWarrantyFacade"');
  });
});

describe('quick fixes for a class', () => {
  it('offer the replacements the check found', () => {
    const text = '<bean class="com.shop.old.Mover"/>';
    const at = text.indexOf('com');
    const range = { start: { line: 0, character: at }, end: { line: 0, character: at + 'com.shop.old.Mover'.length } };
    const fixes = fixesOf(springFile, text, { range, code: 'unknown-class', message: 'No class "com.shop.old.Mover" in the project\'s sources, jars or generated classes', data: { replacements: ['com.shop.Mover'] } });
    expect(fixes.map((f) => f.title)).toEqual(['Change to "com.shop.Mover"']);
    expect(applied(text, fixes[0]!)).toBe('<bean class="com.shop.Mover"/>');
  });
});

// The project-wide checks read these files as if open in the editor: a type, attribute and bean
// name misspelt, a class that moved, and shopfacades' Spring file read by the web context too.
const webConfig = custom('shop/shopocc/web/webroot/WEB-INF/config/shopocc-web-app-config.xml');
const facadesSpring = custom('shop/shopfacades/resources/shopfacades-spring.xml');
const itemsXml = custom('shop/shopcore/resources/shopcore-items.xml');
const backofficeConfig = custom('shop/shopcore/resources/shopcore-backoffice-config.xml');
const backofficeWidgets = custom('shop/shopbackoffice/resources/shopbackoffice-backoffice-widgets.xml');
const localizationEn = custom('shop/shopcore/resources/localization/shopcore-locales_en.properties');
const fieldMappings = custom('shop/shopocc/web/webroot/WEB-INF/config/v2/dto-level-mappings-v2-spring.xml');
const edited = new Map<string, string>([
  [backofficeWidgets, readFileSync(backofficeWidgets, 'utf8').replace('targetWidgetId="warrantyPanel" inputId="selectedNode"', 'targetWidgetId="warantyPanel" inputId="selectedNode"')],
  [fieldMappings, readFileSync(fieldMappings, 'utf8').replace('value="BASIC,years,type"', 'value="BASIC,yeers,type"')],
  [localizationEn, `${readFileSync(localizationEn, 'utf8')}type.Warranti.name=W\ntype.Warranty.yeers.name=Y\n`],
  [itemsXml, readFileSync(itemsXml, 'utf8').replace('<attribute qualifier="years" type="java.lang.Integer">', '<attribute qualifier="years" type="Warranti">')],
  [backofficeConfig, readFileSync(backofficeConfig, 'utf8').replace('type-node code="Warranty"', 'type-node code="Warrnaty"').replace('qualifier="years"', 'qualifier="yeers"')],
  [webConfig, readFileSync(webConfig, 'utf8').replace('<bean id="warrantyController"', '<import resource="classpath:/shopfacades-spring.xml"/>\n\t<bean id="warrantyController"')],
  [
    facadesSpring,
    readFileSync(facadesSpring, 'utf8').replace(
      '</beans>',
      '<bean id="brokenExample" class="java.lang.Object"><property name="x" ref="warrantyServise"/></bean>\n' +
        '<bean id="movedExample" class="com.example.shop.facades.warranty.DefaultWarrantyFacade"/>\n' +
        '<alias name="shopoccWarrantyFacade" alias="webOnlyExample"/>\n' +
        '<bean class="de.hybris.platform.servicelayer.interceptor.impl.InterceptorMapping"><property name="typeCode" value="Warrenty"/></bean>\n</beans>',
    ),
  ],
]);
let editedProject: ProjectState;
let projectWide: Map<string, Diagnostic[]>;

beforeAll(async () => {
  editedProject = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', (file) => edited.get(file)).projects[0]!;
  editedProject.load();
  await editedProject.readCompiledInBackground();
  await editedProject.readJarsInBackground();
  projectWide = new Map([
    ...itemsDiagnosticsByFile(editedProject),
    ...backofficeDiagnosticsByFile(editedProject, (file) => edited.get(file)),
    ...widgetDiagnosticsByFile(editedProject),
    ...springDiagnosticsByFile(editedProject),
    ...localizationDiagnosticsByFile(editedProject, false),
  ]);
});

const javaText = (query: string) => `package x;\n\nclass Q {\n  static final String QUERY = "${query}";\n}\n`;
const processText = () => readFileSync(processFileName, 'utf8').replace('to="success"', 'to="sucess"').replace('bean="checkWarrantyAction"', 'bean="checkWarrantyActon"');

interface Case {
  kind: CheckKind;
  code: string;
  /** The kind of file whose entry has the fixes. */
  file: FileKind;
  /** The document and the problems the real check finds in it. */
  problems(): { text: string; diagnostics: Diagnostic[]; project?: ProjectState };
  /** What the problem carries for its fix. */
  data: ProblemData;
  fix: string;
}

const inProject = (file: string) => () => ({ text: edited.get(file)!, diagnostics: projectWide.get(file) ?? [], project: editedProject });
const impex = (text: string) => () => ({ text, diagnostics: impexDiagnostics(project, parseImpex(text)) });
const query = (text: string, language: 'flexibleSearch' | 'polyglot' = 'flexibleSearch') => () => ({ text, diagnostics: fxsDiagnostics(project, parseFlexibleSearch(text), language) });
const java = (text: string) => () => ({ text, diagnostics: javaQueryDiagnostics(project, javaQueriesIn(text).of(project.types), text) });
const groovy = (text: string) => () => ({ text, diagnostics: javaQueryDiagnostics(project, groovyQueriesIn(text).of(project.types), text, 'groovy') });
const processProblems = () => {
  const text = processText();
  return { text, diagnostics: processDiagnostics({ project, uri, file: processFileName, text, definition: parseProcessXml(text)! }) };
};

/** Every check with a quick fix: what the problem carries and the first fix offered. */
const SPEC: Case[] = [
  { kind: 'impex', code: 'unknown-type', file: impexFile, problems: impex('INSERT Warranti;code[unique=true]\n;a\n'), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'impex', code: 'unknown-attribute', file: impexFile, problems: impex('INSERT Warranty;code[unique=true];yeers\n;a;1\n'), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'impex', code: 'unknown-enum-value', file: impexFile, problems: impex('INSERT_UPDATE Warranty;code[unique=true];type(code)\n;a;STANDRAD\n'), data: { enumType: 'WarrantyType' }, fix: 'Change to "STANDARD"' },
  { kind: 'impex', code: 'unknown-macro', file: impexFile, problems: impex('$lang=en\nINSERT Warranty;code[unique=true];name[lang=$lnag]\n;a;A\n'), data: {}, fix: 'Change to "$lang"' },
  { kind: 'impex', code: 'syntax', file: impexFile, problems: impex('$START_USERRIGHTS\nType;UID\nUserGroup;g\n'), data: { missing: '$END_USERRIGHTS' }, fix: 'Add $END_USERRIGHTS' },
  {
    kind: 'impex',
    code: 'unknown-document-id',
    file: impexFile,
    problems: impex('INSERT_UPDATE Product;&productRef;code[unique=true]\n;kettle;P-1\nINSERT_UPDATE Warranty;code[unique=true];product(&productRef)\n;w;kettel\n'),
    data: {},
    fix: 'Change to "kettle"',
  },
  { kind: 'impex', code: 'unknown-bean', file: impexFile, problems: impex('INSERT_UPDATE ServicelayerJob;code[unique=true];springId\n;j;warrantyRemindrJob\n'), data: { context: 'core' }, fix: 'Change to "warrantyReminderJob"' },
  {
    kind: 'impex',
    code: 'unknown-class',
    file: impexFile,
    // Classes are checked once the jars are read.
    problems: () => {
      const text = 'INSERT_UPDATE Warranty;code[unique=true];years[translator=com.example.shop.WarrantyYearsTranslator]\n;a;1\n';
      return { text, diagnostics: impexDiagnostics(editedProject, parseImpex(text)), project: editedProject };
    },
    data: { replacements: ['com.example.shop.core.impex.WarrantyYearsTranslator'] },
    fix: 'Change to "com.example.shop.core.impex.WarrantyYearsTranslator"',
  },
  { kind: 'flexibleSearch', code: 'unknown-type', file: flexibleSearchFile, problems: query('SELECT {pk} FROM {Warranti}'), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'flexibleSearch', code: 'unknown-attribute', file: flexibleSearchFile, problems: query('SELECT {w.yeers} FROM {Warranty AS w}'), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'flexibleSearch', code: 'unknown-type', file: polyglotFile, problems: query('GET {Warranti}', 'polyglot'), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'flexibleSearch', code: 'unknown-attribute', file: polyglotFile, problems: query('GET {Warranty} WHERE {yeers} = ?y', 'polyglot'), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'flexibleSearch', code: 'unknown-type', file: javaFile, problems: java(javaText('SELECT {pk} FROM {Warranti}')), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'flexibleSearch', code: 'unknown-attribute', file: javaFile, problems: java(javaText('SELECT {w.yeers} FROM {Warranty AS w}')), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'flexibleSearch', code: 'unknown-type', file: groovyFile, problems: groovy("def q = '''SELECT {pk}\n  FROM {Warranti}'''"), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'flexibleSearch', code: 'unknown-attribute', file: groovyFile, problems: groovy('def q = "SELECT {w.yeers} FROM {Warranty AS w} WHERE {w.code} = \'${code}\'"'), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'itemsXml', code: 'unknown-type', file: itemsFile, problems: inProject(itemsXml), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'localization', code: 'unknown-type', file: localizationFile, problems: inProject(localizationEn), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'localization', code: 'unknown-attribute', file: localizationFile, problems: inProject(localizationEn), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'backoffice', code: 'unknown-type', file: backofficeFile, problems: inProject(backofficeConfig), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'backoffice', code: 'unknown-attribute', file: backofficeFile, problems: inProject(backofficeConfig), data: { owner: 'Warranty' }, fix: 'Change to "years"' },
  { kind: 'backoffice', code: 'unknown-widget', file: widgetsFile, problems: inProject(backofficeWidgets), data: {}, fix: 'Change to "warrantyPanel"' },
  { kind: 'businessProcess', code: 'unknown-node', file: processFile, problems: processProblems, data: {}, fix: 'Change to "success"' },
  { kind: 'businessProcess', code: 'unknown-bean', file: processFile, problems: processProblems, data: { context: 'core' }, fix: 'Change to "checkWarrantyAction"' },
  { kind: 'springXml', code: 'unknown-bean', file: springFile, problems: inProject(facadesSpring), data: { context: 'core' }, fix: 'Change to "warrantyService"' },
  { kind: 'springXml', code: 'bean-not-in-every-context', file: springFile, problems: inProject(facadesSpring), data: { context: 'core' }, fix: 'Change to "shopoccWarrantyMapper"' },
  { kind: 'springXml', code: 'unknown-type', file: springFile, problems: inProject(facadesSpring), data: {}, fix: 'Change to "Warranty"' },
  { kind: 'springXml', code: 'unknown-field', file: springFile, problems: inProject(fieldMappings), data: { owner: 'com.example.shop.occ.dto.WarrantyWsDTO' }, fix: 'Change to "years"' },
  {
    kind: 'springXml',
    code: 'unknown-class',
    file: springFile,
    problems: inProject(facadesSpring),
    data: { replacements: ['com.example.shop.facades.warranty.impl.DefaultWarrantyFacade'] },
    fix: 'Change to "com.example.shop.facades.warranty.impl.DefaultWarrantyFacade"',
  },
];

/** The problem of a case, from its check. */
function problemOf(c: Case): { text: string; diagnostic: Diagnostic; at: ProjectState } {
  const { text, diagnostics, project: at = project } = c.problems();
  const found = diagnostics.filter((d) => d.code === c.code);
  expect(found, `${c.kind} ${c.code}`).toHaveLength(1);
  return { text, diagnostic: found[0]!, at };
}

/** What a user sees of fixes: titles, whether preferred, and edits. */
const seen = (fixes: CodeAction[]) => fixes.map((f) => ({ title: f.title, isPreferred: f.isPreferred, edit: f.edit }));

describe('quick fixes by the kind of check and its code', () => {
  it.each(SPEC.map((c) => [`${c.kind} ${c.code} (${c.file.name})`, c] as const))('%s: the check sets what the fix needs', (_name, c) => {
    const { text, diagnostic, at } = problemOf(c);
    expect(problemData(diagnostic.data)).toEqual(c.data);
    expect(c.file.quickFixes?.checks).toBe(c.kind);
    const fixes = fixesOf(c.file, text, diagnostic, at);
    expect(fixes[0]?.title).toBe(c.fix);
    expect(fixes[0]?.isPreferred).toBe(true);
  });

  it.each(SPEC.map((c) => [`${c.kind} ${c.code} (${c.file.name})`, c] as const))('%s: the same fix whatever the message says', (_name, c) => {
    const { text, diagnostic, at } = problemOf(c);
    const reworded = { ...diagnostic, message: 'Something else entirely' };
    expect(seen(fixesOf(c.file, text, reworded, at))).toEqual(seen(fixesOf(c.file, text, diagnostic, at)));
  });

  it.each(SPEC.map((c) => [`${c.kind} ${c.code} (${c.file.name})`, c] as const))('%s: the same fix with the check given another severity', (_name, c) => {
    const { text, diagnostic, at } = problemOf(c);
    const settings = new CheckSettings();
    settings.update(Object.fromEntries(CHECKS.filter((k) => k.kind === c.kind).map((k) => [checkSettingKey(k.kind, k.code), 'hint'])));
    const [configured] = settings.apply(c.kind, [diagnostic]);
    expect(problemData(configured!.data)).toMatchObject(c.data);
    expect(seen(fixesOf(c.file, text, configured!, at))).toEqual(seen(fixesOf(c.file, text, diagnostic, at)));
  });

  it('offer nothing for problems without a fix, nor for the same code of another kind', () => {
    // An attribute of a query on two types without aliases: neither is the one to look in.
    const twoTypes = 'SELECT {pk} FROM {Warranty}, {Product} WHERE {yeers} = 1';
    const [attribute] = fxsDiagnostics(project, parseFlexibleSearch(twoTypes), 'flexibleSearch').filter((d) => d.code === 'unknown-attribute');
    expect(attribute && fixesOf(flexibleSearchFile, twoTypes, attribute)).toEqual([]);
    // A syntax error that says nothing is missing.
    const quote = 'INSERT Warranty;code[unique=true]\n;"a\n';
    const syntax = impexDiagnostics(project, parseImpex(quote)).filter((d) => d.code === 'syntax');
    expect(syntax.length).toBeGreaterThan(0);
    expect(syntax.flatMap((d) => fixesOf(impexFile, quote, d))).toEqual([]);
    // A problem of an ImpEx file with an ImpEx code, asked of another kind of file.
    const { text, diagnostic } = problemOf(SPEC[2]!);
    expect(fixesOf(flexibleSearchFile, text, diagnostic)).toEqual([]);
    expect(fixesOf(impexFile, text, diagnostic)).not.toEqual([]);
  });

  it('list fixes only for codes of their kind of check, and every check with a fix is in the spec', () => {
    const listed = new Set<string>();
    for (const kind of FILE_KINDS) {
      const fixes = kind.quickFixes;
      if (!fixes) continue;
      for (const code of Object.keys(fixes.byCode)) {
        // Syntax errors aren't checks with a setting.
        if (code !== 'syntax') expect(CHECKS.some((c) => c.kind === fixes.checks && c.code === code), `${fixes.checks} ${code}`).toBe(true);
        listed.add(`${kind.name} ${fixes.checks} ${code}`);
      }
    }
    expect([...listed].sort()).toEqual([...new Set(SPEC.map((c) => `${c.file.name} ${c.kind} ${c.code}`))].sort());
  });

  it('keep what the check set when its severity is configured, and add the setting', () => {
    const [problem] = impexDiagnostics(project, parseImpex('INSERT Warranty;code[unique=true];yeers\n;a;1\n')).filter((d) => d.code === 'unknown-attribute');
    const [configured] = new CheckSettings().apply('impex', [{ ...problem!, severity: DiagnosticSeverity.Error }]);
    expect(configured!.data).toEqual({ owner: 'Warranty', check: 'hybris.checks.impex.unknownAttribute' });
  });
});

describe('rename', () => {
  it('renames an ImpEx macro where it is defined and used', () => {
    const text = '$lang=en\nINSERT Warranty;name[lang=$lang]\n$other=$lang\n';
    const doc = parseImpex(text);
    const at = text.indexOf('$lang]') + 2;
    expect(prepareRename({ kind: 'impex', doc }, at)?.placeholder).toBe('lang');
    expect(applyEdits(text, rename({ kind: 'impex', doc }, at, '$language')!)).toBe('$language=en\nINSERT Warranty;name[lang=$language]\n$other=$language\n');
    expect(() => rename({ kind: 'impex', doc }, at, 'bad name')).toThrow();
    expect(prepareRename({ kind: 'impex', doc }, text.indexOf('Warranty'))).toBeNull();
  });

  it('renames the $country part of $countryProductCatalog, which ImpEx reads as $country and text', () => {
    const text = '$country=ch\n$productCatalogs=shop-$countryProductCatalog\n';
    const doc = parseImpex(text);
    const at = text.indexOf('$countryProductCatalog') + 2;
    expect(prepareRename({ kind: 'impex', doc }, at)?.placeholder).toBe('country');
    expect(applyEdits(text, rename({ kind: 'impex', doc }, at, 'nation')!)).toBe('$nation=ch\n$productCatalogs=shop-$nationProductCatalog\n');
  });

  it('renames a process node and what leads to it', () => {
    const text = readFileSync(processFileName, 'utf8');
    const subject = { kind: 'process' as const, definition: parseProcessXml(text)!, text };
    const renamed = applyEdits(text, rename(subject, text.indexOf('to="waitForExpiry"') + 5, 'waitUntilExpiry')!);
    expect(renamed).toContain('id="waitUntilExpiry"');
    expect(renamed).toContain('to="waitUntilExpiry"');
    expect(renamed).not.toContain('waitForExpiry');
  });
});
