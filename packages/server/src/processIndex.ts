// The business process files the core context loads, read when first asked and again when they
// change: which processes run a bean (for find references) and where a process name is
// declared (for process names in Java).
import { statSync } from 'node:fs';
import { LineIndex, loadedProcessFiles, parseProcessXml, readText, type ProjectModel, type Range, type SpringIndex } from '@vscode-hybris/core';

export interface ProcessSummary {
  file: string;
  name?: { value: string; range: Range };
  start?: string;
  /** Each action's bean, where it's written. */
  beans: { name: string; node: string; range: Range }[];
}

export class ProcessIndex {
  private files: string[] | undefined;
  private filesFor: SpringIndex | undefined;
  private readonly summaries = new Map<string, { mtimeMs: number; size: number; text?: string; summary: ProcessSummary }>();

  constructor(
    private readonly model: ProjectModel,
    private readonly openText: (file: string) => string | undefined,
  ) {}

  /** The loaded process files, read (or taken from the editor) as needed. */
  processes(spring: SpringIndex): ProcessSummary[] {
    if (this.filesFor !== spring) {
      this.files = loadedProcessFiles(this.model, spring);
      this.filesFor = spring;
    }
    return (this.files ?? []).flatMap((file) => this.summary(file) ?? []);
  }

  /** Actions that run the bean, in every loaded process. */
  beanUsages(spring: SpringIndex, name: string): { file: string; range: Range }[] {
    return this.processes(spring).flatMap((p) => p.beans.filter((b) => b.name === name).map((b) => ({ file: p.file, range: b.range })));
  }

  /** The loaded process of that name. */
  byName(spring: SpringIndex, name: string): ProcessSummary | undefined {
    return this.processes(spring).find((p) => p.name?.value === name);
  }

  private summary(file: string): ProcessSummary | undefined {
    const open = this.openText(file);
    let stat: { mtimeMs: number; size: number } = { mtimeMs: 0, size: 0 };
    if (open === undefined) {
      try {
        stat = statSync(file);
      } catch {
        return undefined;
      }
    }
    const cached = this.summaries.get(file);
    if (cached && (open !== undefined ? cached.text === open : cached.text === undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size)) return cached.summary;
    const text = open ?? readText(file);
    const definition = parseProcessXml(text);
    const lines = new LineIndex(text);
    const summary: ProcessSummary = { file, beans: [] };
    if (definition?.name) summary.name = { value: definition.name.value, range: lines.range(definition.name) };
    const start = definition?.references.find((r) => r.role === 'start')?.value;
    if (start) summary.start = start;
    for (const node of definition?.nodes ?? []) {
      if (node.bean?.value) summary.beans.push({ name: node.bean.value, node: node.id.value, range: lines.range(node.bean) });
    }
    this.summaries.set(file, { ...stat, ...(open !== undefined ? { text: open } : {}), summary });
    return summary;
  }
}
