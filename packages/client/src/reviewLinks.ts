// The links of the review page (Review Type System Changes), written so that VS Code's Markdown
// preview follows them. The server writes each as a `file:` URI with the line as `#L12`. The
// preview renders no `file:` link (its text stays as written, brackets and all) and opens only a
// link without a scheme, which it reads, for a page that is no file, as a path from the first
// workspace folder.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The page with each `file:` link as the path from the first workspace folder (`/hybris/bin/…`,
 * with `..` where the file is outside it), which the preview opens at the line. A link that can't
 * be written so (no folder, another drive) keeps its text without the link.
 */
export function previewLinks(
  markdown: string,
  firstFolder: string | undefined,
  paths: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'> = path,
  toPath: (uri: string) => string = fileURLToPath,
): string {
  return markdown.replace(/\[((?:\\.|[^\]\\])*)\]\((file:\/\/[^)#\s]*)(#L\d+)?\)/g, (_whole, text: string, uri: string, line: string | undefined) => {
    if (firstFolder === undefined) return text;
    let relative: string;
    try {
      relative = paths.relative(firstFolder, toPath(uri));
    } catch {
      return text;
    }
    if (relative === '' || paths.isAbsolute(relative)) return text;
    return `[${text}](/${relative.split(paths.sep).map(encoded).join('/')}${line ?? ''})`;
  });
}

/** One segment of the path, with what would end a Markdown link or start a query encoded. */
function encoded(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
