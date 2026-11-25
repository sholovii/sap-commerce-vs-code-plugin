// A small, error-tolerant XML tree with source offsets, built on htmlparser2.
// Well-formedness and schema errors are reported by the Red Hat XML extension, not here.
import { Parser } from 'htmlparser2';

/** Offsets into the source text (UTF-16 code units), end exclusive. */
export interface XmlRange {
  start: number;
  end: number;
}

export interface XmlAttribute {
  name: string;
  /** Entities decoded. */
  value: string;
  /** From the first character of the name to the closing quote. */
  range: XmlRange;
  /** The value without its quotes. */
  valueRange: XmlRange;
}

export interface XmlElement {
  name: string;
  attributes: XmlAttribute[];
  children: XmlElement[];
  parent: XmlElement | undefined;
  /** Text directly inside this element (not in children), entities decoded. */
  text: string;
  /** From `<` of the start tag to `>` of the end tag (or of the start tag if self-closing). */
  range: XmlRange;
  /** The start tag only. */
  startTagRange: XmlRange;
}

export interface XmlDocument {
  /** The first top-level element, if any. */
  root: XmlElement | undefined;
}

export function parseXml(text: string): XmlDocument {
  const top: XmlElement[] = [];
  const stack: XmlElement[] = [];
  let pendingAttributes: XmlAttribute[] = [];

  const parser = new Parser(
    {
      onattribute(name, value) {
        const range = { start: parser.startIndex, end: parser.endIndex };
        pendingAttributes.push({ name, value, range, valueRange: findValueRange(text, range) });
      },
      onopentag(name) {
        const parent = stack.at(-1);
        const startTagRange = { start: parser.startIndex, end: parser.endIndex + 1 };
        const element: XmlElement = {
          name,
          attributes: pendingAttributes,
          children: [],
          parent,
          text: '',
          range: { ...startTagRange },
          startTagRange,
        };
        pendingAttributes = [];
        (parent ? parent.children : top).push(element);
        stack.push(element);
      },
      ontext(data) {
        const current = stack.at(-1);
        if (current) current.text += data;
      },
      onclosetag() {
        const element = stack.pop();
        if (element) element.range.end = Math.max(element.startTagRange.end, parser.endIndex + 1);
      },
    },
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(text);
  parser.end();
  return { root: top[0] };
}

export function attribute(element: XmlElement, name: string): string | undefined {
  return element.attributes.find((a) => a.name === name)?.value;
}

export function findAttribute(element: XmlElement, name: string): XmlAttribute | undefined {
  return element.attributes.find((a) => a.name === name);
}

export function childElements(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((c) => c.name === name);
}

export function childElement(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((c) => c.name === name);
}

/** The innermost element whose range contains `offset`. */
export function elementAt(root: XmlElement | undefined, offset: number): XmlElement | undefined {
  if (!root || offset < root.range.start || offset > root.range.end) return undefined;
  for (const child of root.children) {
    const inner = elementAt(child, offset);
    if (inner) return inner;
  }
  return root;
}

/** The attribute of `element` whose value contains `offset` (the end counts, for a cursor after the last character). */
export function attributeValueAt(element: XmlElement, offset: number): XmlAttribute | undefined {
  return element.attributes.find((a) => offset >= a.valueRange.start && offset <= a.valueRange.end);
}

function findValueRange(text: string, range: XmlRange): XmlRange {
  const raw = text.slice(range.start, range.end);
  const equals = raw.indexOf('=');
  if (equals < 0) return { start: range.end, end: range.end };
  let i = equals + 1;
  while (i < raw.length && /\s/.test(raw[i] ?? '')) i++;
  const quote = raw[i];
  if (quote === '"' || quote === "'") {
    const closing = raw.indexOf(quote, i + 1);
    return { start: range.start + i + 1, end: closing < 0 ? range.end : range.start + closing };
  }
  let end = raw.length;
  while (end > i && /[\s/>]/.test(raw[end - 1] ?? '')) end--;
  return { start: range.start + i, end: range.start + end };
}
