import { readFileSync } from 'node:fs';
import path from 'node:path';
import { findLayoutsInFolder, parseProcessXml } from '@vscode-hybris/core';
import { describe, expect, it } from 'vitest';
import { URI } from 'vscode-uri';
import { toUri } from '../lsp';
import { Workspace } from '../workspace';
import { processCompletions, processDefinition, processDiagnostics, processHover, processReferences } from './processXml';

const fixture = path.resolve(import.meta.dirname, '../../../../fixtures/shop');
const project = new Workspace(findLayoutsInFolder(fixture), undefined, 'test', () => undefined).projects[0]!;
project.load();
const file = path.join(fixture, 'hybris/bin/custom/shop/shopcore/resources/shopcore/processes/warranty-process.xml');
const original = readFileSync(file, 'utf8');
const relative = (uri: string) => path.relative(path.join(fixture, 'hybris'), URI.parse(uri).fsPath);
const hoverText = (hover: { contents: unknown } | null) => (hover?.contents as { value: string } | undefined)?.value ?? '';

/** The process file (or another text for it) with the cursor inside `needle`. */
function here(needle: string, inside = 1, text = original) {
  const offset = text.indexOf(needle);
  if (offset < 0) throw new Error(`${needle} not found`);
  return { project, uri: toUri(file), file, text, offset: offset + inside, definition: parseProcessXml(text)! };
}

describe('business process files', () => {
  it('go from a transition to its node, and from an action bean to the scanned class', () => {
    const [node] = processDefinition(here('to="waitForExpiry"', 5))!;
    expect(node!.range.start.line).toBe(original.slice(0, original.indexOf('id="waitForExpiry"')).split('\n').length - 1);
    const [bean] = processDefinition(here('bean="checkWarrantyAction"', 7))!;
    expect(relative(bean!.uri)).toBe('bin/custom/shop/shopcore/src/com/example/shop/core/process/actions/CheckWarrantyAction.java');
  });

  it('go from processClass to the Model class, and hover with its item type', () => {
    const at = here('com.example.shop.core.model.WarrantyModel', 3);
    expect(processDefinition(at)!.map((l) => path.basename(l.uri))).toEqual(['WarrantyModel.java']);
    expect(hoverText(processHover(at))).toContain('**Warranty**: item type');
  });

  it('list the uses of a node', () => {
    const uses = processReferences(here('id="error"', 5), false)!;
    expect(uses).toHaveLength(2);
    expect(processReferences(here('id="error"', 5), true)).toHaveLength(3);
  });

  it('explain nodes and beans in hovers', () => {
    expect(hoverText(processHover(here('id="checkWarranty"', 5)))).toBe(
      '**checkWarranty**: action, runs `checkWarrantyAction`\n\nOK → `waitForExpiry` · NOK → `error`\n\nReached from start',
    );
    expect(hoverText(processHover(here('bean="sendWarrantyReminderAction"', 7)))).toContain('`@Service` class in [shopcore]');
  });

  it('complete node ids and bean names', () => {
    const nodes = processCompletions(here('to="success"', 5))!.map((c) => c.label);
    expect(nodes).toEqual(['checkWarranty', 'waitForExpiry', 'sendReminder', 'error', 'success']);
    const beans = processCompletions(here('bean="checkWarrantyAction"', 7))!;
    expect(beans.find((c) => c.label === 'sendWarrantyReminderAction')?.sortText).toBe('0sendWarrantyReminderAction');
  });

  it('report nothing on a valid file, and unknown nodes and beans otherwise', () => {
    expect(processDiagnostics(here('process'))).toEqual([]);
    const broken = original.replace('to="success"', 'to="sucess"').replace('bean="checkWarrantyAction"', 'bean="checkWarrantyActon"');
    expect(processDiagnostics(here('process', 1, broken)).map((d) => `${d.severity} ${d.code}: ${d.message}`)).toEqual([
      '2 unknown-bean: No Spring bean or alias "checkWarrantyActon" in the core context',
      '1 unknown-node: No node "sucess" in this process',
    ]);
  });

  it('say when no Spring bean loads the file', () => {
    const other = { ...here('process'), file: file.replace('warranty-process.xml', 'other-process.xml') };
    const [note] = processDiagnostics(other);
    expect(note).toMatchObject({ severity: 3, code: 'not-loaded' });
    expect(note!.message).toContain('classpath:/shopcore/processes/other-process.xml');
  });
});
