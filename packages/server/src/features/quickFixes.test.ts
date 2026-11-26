import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, parseImpex, parseProcessXml } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import type { CodeAction, TextEdit } from 'vscode-languageserver';
import { Workspace } from '../workspace';
import { impexDiagnostics } from './impex';
import { processDiagnostics } from './processXml';
import { closest, quickFixes } from './quickFixes';
import { prepareRename, rename } from './rename';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
project.load();
const uri = 'file:///x';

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

describe('quick fixes', () => {
  it('pick the closest names, a few edits away', () => {
    expect(closest('Warranti', ['Warranty', 'Product', 'WarrantyType'])).toEqual(['Warranty']);
    expect(closest('xyz', ['Warranty'])).toEqual([]);
  });

  it('suggest types, attributes and macros for an ImpEx file', () => {
    const text = '$lang=en\nINSERT Warranti;code[unique=true];yeers;name[lang=$lnag]\n;a;1;A\n';
    const fixes = impexDiagnostics(project, parseImpex(text)).flatMap((d) => quickFixes(project, uri, text, d));
    expect(fixes.map((f) => f.title)).toEqual(expect.arrayContaining(['Change to "Warranty"', 'Change to "$lang"']));
    const typeFix = fixes.find((f) => f.title === 'Change to "Warranty"')!;
    expect(applied(text, typeFix).split('\n')[1]).toBe('INSERT Warranty;code[unique=true];yeers;name[lang=$lnag]');
    // With the type right, the attribute gets its suggestion too.
    const fixedType = text.replace('Warranti', 'Warranty');
    const attributeFixes = impexDiagnostics(project, parseImpex(fixedType)).flatMap((d) => quickFixes(project, uri, fixedType, d));
    expect(attributeFixes.map((f) => f.title)).toContain('Change to "years"');
  });

  it('add the missing $END_USERRIGHTS after the rights', () => {
    const text = '$START_USERRIGHTS\nType;UID;MemberOfGroups\nUserGroup;g;\n\nINSERT Warranty;code\n;a\n';
    const [fix] = impexDiagnostics(project, parseImpex(text)).flatMap((d) => quickFixes(project, uri, text, d)).filter((f) => f.title === 'Add $END_USERRIGHTS');
    expect(applied(text, fix!)).toBe('$START_USERRIGHTS\nType;UID;MemberOfGroups\nUserGroup;g;\n$END_USERRIGHTS\n\nINSERT Warranty;code\n;a\n');
  });

  it('suggest nodes and beans for a business process', () => {
    const file = path.join(fixture, 'hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-process.xml');
    const text = readFileSync(file, 'utf8').replace('to="success"', 'to="sucess"').replace('bean="checkWarrantyAction"', 'bean="checkWarrantyActon"');
    const diagnostics = processDiagnostics({ project, uri, file, text, definition: parseProcessXml(text)! });
    const titles = diagnostics.flatMap((d) => quickFixes(project, uri, text, d)).map((f) => f.title);
    expect(titles).toEqual(expect.arrayContaining(['Change to "success"', 'Change to "checkWarrantyAction"']));
  });
});

describe('quick fixes for Spring XML', () => {
  it('suggest the names of the context the problem names', () => {
    const text = '<ref bean="shopocWarrantyFacade"/>';
    const at = text.indexOf('shopoc');
    const range = { start: { line: 0, character: at }, end: { line: 0, character: at + 'shopocWarrantyFacade'.length } };
    const message = 'No Spring bean or alias "shopocWarrantyFacade" in the shopocc web context';
    expect(quickFixes(project, uri, text, { range, message, data: { context: 'web:shopocc' } }).map((f) => f.title)[0]).toBe('Change to "shopoccWarrantyFacade"');
    // Without a context, the core context's names: the web bean isn't one of them.
    expect(quickFixes(project, uri, text, { range, message }).map((f) => f.title)).not.toContain('Change to "shopoccWarrantyFacade"');
  });
});

describe('quick fixes for a class', () => {
  it('offer the replacements the check found', () => {
    const text = '<bean class="com.shop.old.Mover"/>';
    const at = text.indexOf('com');
    const range = { start: { line: 0, character: at }, end: { line: 0, character: at + 'com.shop.old.Mover'.length } };
    const fixes = quickFixes(project, uri, text, { range, message: 'No class "com.shop.old.Mover" in the project\'s sources, jars or generated classes', data: { replacements: ['com.shop.Mover'] } });
    expect(fixes.map((f) => f.title)).toEqual(['Change to "com.shop.Mover"']);
    expect(applied(text, fixes[0]!)).toBe('<bean class="com.shop.Mover"/>');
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

  it('renames a process node and what leads to it', () => {
    const file = path.join(fixture, 'hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-process.xml');
    const text = readFileSync(file, 'utf8');
    const subject = { kind: 'process' as const, definition: parseProcessXml(text)!, text };
    const renamed = applyEdits(text, rename(subject, text.indexOf('to="waitForExpiry"') + 5, 'waitUntilExpiry')!);
    expect(renamed).toContain('id="waitUntilExpiry"');
    expect(renamed).toContain('to="waitUntilExpiry"');
    expect(renamed).not.toContain('waitForExpiry');
  });
});
