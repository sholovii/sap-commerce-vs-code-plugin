// OCC field-level mappings on HYBRIS_SMOKE_PROJECT (or the shop fixture): how many mapping beans
// the contexts make (own and SAP's), their levels and the fields they name, what each field
// turned out to be (a field of the DTO, a level, unknown, or not told), where the DTOs come from
// (beans.xml, class files, nowhere), how long the index takes (three runs), and every unknown
// field of the own files (with ALL=1 SAP's too, by DTO).
import path from 'node:path';
import { FieldMappingIndex, findLayoutsInFolder, type FieldMapping, type ResolvedField } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { springDiagnosticsByFile } from '../src/features/springChecks';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

const timed = <T>(work: () => T): [T, number] => {
  const started = performance.now();
  const result = work();
  return [result, performance.now() - started];
};

const flatten = (fields: readonly ResolvedField[]): ResolvedField[] => fields.flatMap((f) => [f, ...flatten(f.children ?? [])]);

describe(`OCC field-level mappings on ${project}`, () => {
  it('reads the mappings and resolves their fields', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const lines = ['', `Field-level mappings of ${p.layout.hybrisDir}`];
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));
      const rel = (file: string) => path.relative(p.layout.hybrisDir, file);

      const buildMs: number[] = [];
      for (let i = 0; i < 3; i++) buildMs.push(timed(() => new FieldMappingIndex(p.spring, p.beans, (n) => p.classMembers.declaredFieldsOf(n)))[1]);
      const [index, coldMs] = timed(() => p.fieldMappings());
      lines.push(`  index built in ${coldMs.toFixed(0)} ms (as the server does it, class files read once), then ${buildMs.map((ms) => ms.toFixed(1)).join(', ')} ms`);

      const report = (label: string, mappings: readonly FieldMapping[]) => {
        const byContext = new Map<string, number>();
        for (const m of mappings) for (const c of m.contexts) byContext.set(c, (byContext.get(c) ?? 0) + 1);
        const levels = mappings.flatMap((m) => m.levels);
        const fields = levels.flatMap((l) => flatten(l.fields ?? [])).filter((f) => f.name);
        const by = (r: string) => fields.filter((f) => f.resolution === r).length;
        const dtos = new Set(mappings.flatMap((m) => (m.dtoClass ? [m.dtoClass] : [])));
        const fromBeans = [...dtos].filter((d) => p.beans.get(d));
        const fromClasses = [...dtos].filter((d) => !p.beans.get(d) && index.fieldsOf(d));
        const nowhere = [...dtos].filter((d) => !index.fieldsOf(d));
        lines.push(
          `  ${label}: ${mappings.length} mapping beans (${[...byContext].map(([c, n]) => `${n} in ${c}`).join(', ')}), ${mappings.filter((m) => !m.dtoClass).length} without a dtoClass; ${dtos.size} DTOs (${fromBeans.length} from beans.xml, ${fromClasses.length} from class files only, ${nowhere.length} nowhere)`,
          `    ${levels.length} levels (${levels.filter((l) => !l.fields).length} not read: entities or CDATA; ${[...new Set(levels.map((l) => l.level))].join(', ')}), ${fields.length} named elements: field ${by('field')}, level ${by('level')}, unknown ${by('unknown')}, not told ${by('not-checked')}`,
        );
        if (nowhere.length) lines.push(`    DTOs nowhere: ${nowhere.slice(0, 15).join(', ')}${nowhere.length > 15 ? ', …' : ''}`);
        // Why a field wasn't told, by the class it was looked up in (or none).
        const notTold = new Map<string, number>();
        for (const f of fields.filter((x) => x.resolution === 'not-checked')) {
          const key = f.owner ? `${f.owner.slice(f.owner.lastIndexOf('.') + 1)}${index.fieldsOf(f.owner) ? ' (superclass not read)' : ' (class not read)'}` : '(below a map, a simple type or an unknown field)';
          notTold.set(key, (notTold.get(key) ?? 0) + 1);
        }
        if (notTold.size) lines.push(`    not told: ${[...notTold].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k} ${n}`).join(', ')}`);
        return fields;
      };
      const ownMappings = index.mappings.filter((m) => own.has(m.bean.extension));
      report('own', ownMappings);
      const sapFields = report("SAP's", index.mappings.filter((m) => !own.has(m.bean.extension)));
      // Own mapping beans no context makes (in a file no context reads, or replaced by another of their name).
      const ownWritten = [...p.spring.files.values()].filter((f) => own.has(f.extension)).flatMap((f) => f.beans.filter((b) => b.topLevel && !b.abstract && b.properties?.some((x) => x.name === 'levelMapping')));
      const live = new Set(index.mappings.map((m) => m.bean));
      const notLive = ownWritten.filter((b) => !live.has(b));
      lines.push(`  own beans with a levelMapping: ${ownWritten.length}, of them not made by any context: ${notLive.length}${notLive.length ? ` (${notLive.slice(0, 10).map((b) => `${b.id ?? '-'} ${rel(b.file)}`).join('; ')})` : ''}`);

      const [diagnostics, checkMs] = timed(() => springDiagnosticsByFile(p));
      const problems = [...diagnostics].flatMap(([file, list]) => list.filter((d) => d.code === 'unknown-field').map((d) => `    ${rel(file)}:${d.range.start.line + 1}:${d.range.start.character + 1}: ${d.message}`));
      lines.push(`  unknown-field problems in own files: ${problems.length} (the Spring checks ${checkMs.toFixed(0)} ms)`, ...problems);
      if (process.env.ALL) {
        const unknown = sapFields.filter((f) => f.resolution === 'unknown');
        const byOwner = new Map<string, string[]>();
        for (const f of unknown) byOwner.set(f.owner!, [...(byOwner.get(f.owner!) ?? []), `${f.name} (${rel(f.location.file)}:${f.location.range.start.line + 1})`]);
        lines.push(`  SAP's unknown fields: ${unknown.length}`);
        for (const [owner, names] of byOwner) lines.push(`    ${owner}: ${names.join(', ')}`);
      }
      console.log(lines.join('\n'));
    }
  });
});
