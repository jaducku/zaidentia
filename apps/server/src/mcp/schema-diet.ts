/**
 * Listed input schemas, without what a model does not need (ADR-0032).
 *
 * The JSON Schema a tool lists only guides the caller: every call is validated by the tool's
 * zod schema, so leaving a keyword out of the listing never changes what a call accepts.
 * zod writes each `format` together with the regular expression that implements it, integers
 * with the largest safe integer as their limit, and the dialect in every schema. Together
 * they were 44% of the tool list a model had to read.
 */
type Json = Record<string, unknown>;

/** How much a listed schema keeps: `compact` also drops limits a model rarely breaks. */
export type SchemaDetail = 'standard' | 'compact';

/** Keywords that hold one subschema, a list of them, or a map of them; the rest are leaves. */
const ONE = new Set([
  'items',
  'additionalProperties',
  'propertyNames',
  'not',
  'contains',
  'if',
  'then',
  'else',
  'unevaluatedItems',
  'unevaluatedProperties',
]);
const LIST = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems']);
const MAP = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

/** Lengths and upper limits. Lower limits stay: "at least one line", "quantity above zero". */
const LOOSE_LIMITS = new Set([
  'minLength',
  'maxLength',
  'maxItems',
  'maximum',
  'exclusiveMaximum',
  'multipleOf',
]);

/**
 * Formats a model knows by name. zod also writes names of its own (`lowercase`, `e164`, a
 * custom string format), and there the expression is the only statement of the rule.
 */
const KNOWN_FORMATS = new Set(['uuid', 'date', 'date-time', 'time', 'email']);

function slim(node: unknown, detail: SchemaDetail): unknown {
  if (Array.isArray(node)) return node.map((child) => slim(child, detail));
  if (!node || typeof node !== 'object') return node;
  const source = node as Json;
  const out: Json = {};
  for (const [key, value] of Object.entries(source)) {
    // For these formats the expression zod writes says what the name already tells a model.
    if (key === 'pattern' && typeof source.format === 'string' && KNOWN_FORMATS.has(source.format)) continue;
    if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) continue;
    if (key === 'minimum' && value === -Number.MAX_SAFE_INTEGER) continue;
    if (detail === 'compact' && LOOSE_LIMITS.has(key) && typeof value === 'number') continue;
    if (ONE.has(key) || LIST.has(key)) {
      out[key] = slim(value, detail);
    } else if (MAP.has(key) && value && typeof value === 'object' && !Array.isArray(value)) {
      // Keys here are property names, never keywords: a field may itself be called `pattern`.
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [name, slim(child, detail)]),
      );
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * A copy of `schema` for listing. The dialect is left out too: MCP reads a schema without
 * `$schema` as JSON Schema 2020-12, which is what zod writes.
 */
export function slimJsonSchema(schema: Json, detail: SchemaDetail = 'standard'): Json {
  const { $schema: _dialect, ...root } = schema;
  return slim(root, detail) as Json;
}
