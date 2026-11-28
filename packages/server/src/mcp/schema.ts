// The small part of JSON Schema the tools' input and output schemas use, and a check of a value
// against it: types, required properties, no others, enums, lengths and bounds. Written by hand
// (no dependency); a schema with anything else is a mistake of ours, which the tests catch.

export type JsonSchema =
  | { type: 'object'; description?: string; properties?: Record<string, JsonSchema>; required?: readonly string[]; additionalProperties?: boolean | JsonSchema }
  | { type: 'array'; description?: string; items?: JsonSchema; maxItems?: number }
  | { type: 'string'; description?: string; enum?: readonly string[]; minLength?: number; maxLength?: number }
  | { type: 'integer' | 'number'; description?: string; minimum?: number; maximum?: number }
  | { type: 'boolean'; description?: string }
  | { type: readonly ('string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'null')[]; description?: string };

/** The keywords the check below understands, for the test that every schema keeps to them. */
export const KNOWN_KEYWORDS = new Set(['type', 'description', 'properties', 'required', 'additionalProperties', 'items', 'maxItems', 'enum', 'minLength', 'maxLength', 'minimum', 'maximum']);

/** What is wrong with a value, one line each; empty when it fits the schema. `at` names the value (`arguments.limit`). */
export function validate(value: unknown, schema: JsonSchema, at = 'value'): string[] {
  const errors: string[] = [];
  check(value, schema, at, errors);
  return errors;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function fits(actual: string, wanted: string): boolean {
  return actual === wanted || (wanted === 'number' && actual === 'integer');
}

function check(value: unknown, schema: JsonSchema, at: string, errors: string[]): void {
  const actual = typeOf(value);
  if (Array.isArray(schema.type)) {
    if (!schema.type.some((t) => fits(actual, t))) errors.push(`${at} must be ${schema.type.join(' or ')}, not ${actual}`);
    return;
  }
  const wanted = schema.type as string;
  if (!fits(actual, wanted)) {
    errors.push(`${at} must be ${wanted === 'integer' ? 'an integer' : wanted === 'object' || wanted === 'array' ? `an ${wanted}` : `a ${wanted}`}, not ${actual === 'number' ? 'a number with a fraction' : actual}`);
    return;
  }
  switch (schema.type) {
    case 'string': {
      const text = value as string;
      if (schema.enum && !schema.enum.includes(text)) errors.push(`${at} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}, not ${JSON.stringify(text.length > 60 ? `${text.slice(0, 60)}…` : text)}`);
      if (schema.minLength !== undefined && text.length < schema.minLength) errors.push(schema.minLength === 1 ? `${at} must not be empty` : `${at} must have at least ${schema.minLength} characters`);
      if (schema.maxLength !== undefined && text.length > schema.maxLength) errors.push(`${at} has ${text.length} characters; at most ${schema.maxLength} are taken`);
      return;
    }
    case 'integer':
    case 'number': {
      const n = value as number;
      if (schema.minimum !== undefined && n < schema.minimum) errors.push(`${at} must be at least ${schema.minimum}`);
      if (schema.maximum !== undefined && n > schema.maximum) errors.push(`${at} must be at most ${schema.maximum}`);
      return;
    }
    case 'array': {
      const items = value as unknown[];
      if (schema.maxItems !== undefined && items.length > schema.maxItems) errors.push(`${at} has ${items.length} items; at most ${schema.maxItems} are taken`);
      if (schema.items) items.forEach((item, i) => check(item, schema.items!, `${at}[${i}]`, errors));
      return;
    }
    case 'object': {
      const object = value as Record<string, unknown>;
      for (const name of schema.required ?? []) if (object[name] === undefined) errors.push(`${at}.${name} is required`);
      for (const [name, item] of Object.entries(object)) {
        const property = schema.properties?.[name];
        if (property) check(item, property, `${at}.${name}`, errors);
        else if (schema.additionalProperties === false) errors.push(`${at}.${name} is not an argument of this tool${schema.properties ? ` (it takes ${Object.keys(schema.properties).join(', ') || 'none'})` : ''}`);
        else if (typeof schema.additionalProperties === 'object') check(item, schema.additionalProperties, `${at}.${name}`, errors);
      }
      return;
    }
  }
}

/** Every keyword of a schema and its subschemas that `validate` doesn't know; for the tests. */
export function unknownKeywords(schema: unknown, at = 'schema'): string[] {
  if (!schema || typeof schema !== 'object') return [];
  const found: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (!KNOWN_KEYWORDS.has(key)) found.push(`${at}.${key}`);
    if (key === 'properties' && value && typeof value === 'object') for (const [name, sub] of Object.entries(value)) found.push(...unknownKeywords(sub, `${at}.properties.${name}`));
    if ((key === 'items' || key === 'additionalProperties') && typeof value === 'object') found.push(...unknownKeywords(value, `${at}.${key}`));
  }
  return found;
}
