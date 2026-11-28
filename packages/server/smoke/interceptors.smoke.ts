// Interceptors on HYBRIS_SMOKE_PROJECT (or the shop fixture): how many mappings the core context's
// registry gets (own and SAP's), what can't be read of them (expressions, classes whose kind is
// unknown, types no extension declares), how long the index and the lists take (three runs), the
// unknown-type problems of the own Spring files, and for TYPES=a,b,c (or 10 types picked from the
// own mappings) what runs, by kind, in order. That last part prints lines in the same form as
// docs/interceptors-per-type.groovy does on a started server, to compare the two:
//   <Type> <kind>: <bean name or class>, …
import path from 'node:path';
import { findLayoutsInFolder, INTERCEPTOR_KINDS, InterceptorIndex, interceptorKinds, type InterceptorMapping } from '@vscode-hybris/core';
import { describe, it } from 'vitest';
import { ClassMembersIndex } from '../src/classMembers';
import { springDiagnosticsByFile } from '../src/features/springChecks';
import { Workspace } from '../src/workspace';

const project = path.resolve(process.env.HYBRIS_SMOKE_PROJECT ?? path.resolve(import.meta.dirname, '../../../fixtures/shop'));

const timed = <T>(work: () => T): [T, number] => {
  const started = performance.now();
  const result = work();
  return [result, performance.now() - started];
};

/** What the Groovy script prints for an interceptor: the bean's name, or the class of an inner bean. */
const shownAs = (m: InterceptorMapping) => m.interceptor?.bean?.id ?? m.interceptor?.className ?? '?';

describe(`Interceptors on ${project}`, () => {
  it('reads the mappings and works out what runs per type', async () => {
    for (const p of new Workspace(findLayoutsInFolder(project), undefined, 'smoke', () => undefined).projects) {
      p.load();
      await p.readCompiledInBackground();
      await p.readJarsInBackground();
      const lines = ['', `Interceptors of ${p.layout.hybrisDir}`];
      const own = new Set(p.model.extensions.filter((e) => e.area === 'custom' || e.area === 'other').map((e) => e.name));

      const buildMs: number[] = [];
      for (let i = 0; i < 3; i++) buildMs.push(timed(() => new InterceptorIndex(p.spring))[1]);
      const index = p.interceptors();
      const mappings = index.mappings;
      const ownMappings = mappings.filter((m) => own.has(m.bean.extension));
      const byContext = new Map<string, number>();
      for (const m of mappings) {
        const context = p.spring.contextsOf(m.bean.file).find((c) => c === 'core' || c === 'global') ?? '?';
        byContext.set(context, (byContext.get(context) ?? 0) + 1);
      }
      lines.push(
        `  index built in ${buildMs.map((ms) => ms.toFixed(1)).join(', ')} ms: ${mappings.length} mappings (${ownMappings.length} own), ${[...byContext].map(([c, n]) => `${n} in ${c}`).join(', ')}; ${new Set(mappings.map((m) => m.typeCode?.toLowerCase())).size} types`,
      );
      const anonymous = mappings.filter((m) => !m.bean.id).length;
      const inner = mappings.filter((m) => m.interceptor && !m.interceptor.name).length;
      const expressions = mappings.filter((m) => m.typeCodeExpression);
      const unread = expressions.filter((m) => !m.typeCode);
      const orders = mappings.filter((m) => m.orderExpression);
      const replacing = mappings.filter((m) => m.replaced.length);
      lines.push(
        `  without a name ${anonymous}; inner-bean interceptors ${inner}; typeCode expressions ${expressions.length} (${unread.length} not read${unread.length ? `: ${unread.map((m) => m.typeCodeExpression).join(', ')}` : ''}); order expressions not read ${orders.length}${orders.length ? ` (${orders.map((m) => m.orderExpression).join(', ')})` : ''}; replacing others ${replacing.length}`,
      );
      const noInterceptor = mappings.filter((m) => !m.interceptor?.className);
      if (noInterceptor.length) lines.push(`  no interceptor class (${noInterceptor.length}): ${noInterceptor.slice(0, 10).map((m) => `${m.bean.id ?? '-'}(${m.interceptor?.name ?? 'none'})`).join(', ')}`);
      const unknownTypes = mappings.filter((m) => m.typeCode && !p.types.get(m.typeCode));
      lines.push(`  types no extension declares (${unknownTypes.length}): ${unknownTypes.map((m) => `${m.typeCode} (${m.bean.extension})`).join(', ')}`);

      // Kinds of the interceptors' classes: cold (as the background read after the jars does it), then warm.
      const cold = new ClassMembersIndex(p.java, () => p.jarContents, () => p.sourceClassIndex().names, (n) => p.sourceFileOf(n));
      const [, coldMs] = timed(() => mappings.forEach((m) => m.interceptor?.className && interceptorKinds(m.interceptor.className, (n) => cold.supertypesOf(n))));
      const [kinds, kindsMs] = timed(() => mappings.map((m) => (m.interceptor?.className ? p.interceptorKinds(m.interceptor.className) : undefined)));
      const unknownKind = mappings.filter((_m, i) => !kinds[i]?.kinds.length);
      const partial = mappings.filter((_m, i) => kinds[i] && kinds[i]!.kinds.length > 0 && !kinds[i]!.complete);
      const counts = new Map<string, number>();
      for (const k of kinds) for (const kind of k?.kinds ?? []) counts.set(kind, (counts.get(kind) ?? 0) + 1);
      lines.push(
        `  kinds read in ${coldMs.toFixed(0)} ms cold, ${kindsMs.toFixed(0)} ms warm: ${INTERCEPTOR_KINDS.map((k) => `${k} ${counts.get(k) ?? 0}`).join(', ')}; of two kinds or more ${kinds.filter((k) => (k?.kinds.length ?? 0) > 1).length}; unknown ${unknownKind.length}; found with a class on the way up not read ${partial.length}`,
      );
      for (const m of unknownKind.slice(0, 15)) lines.push(`    unknown kind: ${m.bean.id ?? '-'} → ${m.interceptor?.className ?? m.interceptor?.name ?? '?'} (${m.bean.extension})`);

      // Every type's lists, three times.
      const codes = p.types.all().filter((t) => t.kind === 'item').map((t) => t.code);
      const allMs: number[] = [];
      for (let i = 0; i < 3; i++) allMs.push(timed(() => codes.forEach((c) => index.interceptorsOf(p.types, c, (n) => p.interceptorKinds(n))))[1]);
      lines.push(`  what runs, for each of ${codes.length} item types: ${allMs.map((ms) => ms.toFixed(0)).join(', ')} ms`);

      const problems = [...springDiagnosticsByFile(p)].flatMap(([file, diagnostics]) => diagnostics.filter((d) => d.code === 'unknown-type').map((d) => `    ${path.relative(p.layout.hybrisDir, file)}:${d.range.start.line + 1}: ${d.message}`));
      lines.push(`  unknown-type problems: ${problems.length}`, ...problems);

      // What runs for some types, as the Groovy script prints it.
      const picked =
        process.env.TYPES?.split(',') ??
        [...new Set(ownMappings.flatMap((m) => (m.typeCode && p.types.get(m.typeCode) ? [p.types.get(m.typeCode)!.code] : [])))].sort().slice(0, 10);
      lines.push('  per type:');
      for (const code of picked) {
        const found = index.interceptorsOf(p.types, code, (n) => p.interceptorKinds(n));
        for (const kind of INTERCEPTOR_KINDS) {
          lines.push(`${code} ${kind}: ${(found.byKind.get(kind) ?? []).map((i) => shownAs(i.mapping)).join(', ')}`);
        }
        for (const u of found.unknownKind) lines.push(`    (kind unknown: ${shownAs(u.mapping)} on ${u.declaredOn})`);
        for (const r of found.replaced) lines.push(`    (not run: ${shownAs(r.removed.mapping)} ${r.kind}, replaced by ${r.by.mapping.bean.id ?? '-'})`);
      }
      console.log(lines.join('\n'));
    }
  });
});
