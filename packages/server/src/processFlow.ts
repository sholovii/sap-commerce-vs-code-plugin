// The flow picture of a business process file, for the view beside its editor. Laid out here,
// where the parser and the document as edited are, so the extension's bundle carries no layout.
import { LineIndex, processPicture } from '@vscode-hybris/core';
import type { ProcessFlowAnswer } from './protocol';

export function processFlowOf(text: string | undefined): ProcessFlowAnswer {
  if (text === undefined) return { state: 'none', message: "The file can't be read." };
  const picture = processPicture(text);
  const lines = new LineIndex(text);
  switch (picture.state) {
    case 'none':
      return picture;
    case 'broken':
      return { state: 'broken', message: picture.message, line: lines.positionAt(picture.offset).line };
    case 'flow':
      return {
        state: 'flow',
        svg: picture.svg,
        width: picture.layout.width,
        height: picture.layout.height,
        nodes: picture.layout.nodes.map((n) => ({ id: n.kind === 'missing' || n.kind === 'error' ? text.slice(n.span.start, n.span.end) : n.id, range: lines.range(n.span) })),
        ...(picture.name ? { name: picture.name } : {}),
      };
  }
}
