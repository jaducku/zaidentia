import { tr, translateJsonSchema } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { FIELD_LABELS } from './tools/forms.js';
import type { ToolDefinition } from './types.js';

/** One input parameter of an MCP tool, as the admin console's catalog shows it. */
export interface ToolParam {
  name: string;
  /** Field label in the current locale, when the form label map has one. */
  label: string | null;
  /** Readable type, e.g. `string`, `date`, `uuid`, `enum`, `object[]`. */
  type: string;
  required: boolean;
  nullable: boolean;
  description: string | null;
  enumValues: string[] | null;
  defaultValue: unknown;
  /** Fields of an object or of each array element. */
  children: ToolParam[] | null;
}

interface Schema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  anyOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  description?: string;
  default?: unknown;
  additionalProperties?: Schema | boolean;
}

function unwrap(s: Schema): { schema: Schema; nullable: boolean } {
  if (s.anyOf) {
    const rest = s.anyOf.filter((x) => x.type !== 'null');
    const nullable = rest.length < s.anyOf.length;
    if (rest.length === 1) {
      const only = rest[0]!;
      return {
        schema: {
          ...only,
          description: only.description ?? s.description,
          default: s.default ?? only.default,
        },
        nullable,
      };
    }
    return { schema: { ...s, anyOf: rest, type: rest.map((r) => typeName(r)).join(' | ') }, nullable };
  }
  return { schema: s, nullable: false };
}

function typeName(s: Schema): string {
  if (s.enum) return 'enum';
  if (Array.isArray(s.type)) return s.type.filter((t) => t !== 'null').join(' | ');
  if (s.type === 'string' && s.format && ['date', 'date-time', 'uuid', 'email', 'uri'].includes(s.format))
    return s.format;
  if (s.type === 'array') return `${s.items ? typeName(unwrap(s.items).schema) : 'any'}[]`;
  if (s.type === 'object' && !s.properties && s.additionalProperties) return 'record';
  return s.type ?? 'any';
}

function params(s: Schema, depth: number): ToolParam[] {
  const required = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).map(([name, raw]) => {
    const { schema, nullable } = unwrap(raw);
    const element = schema.type === 'array' && schema.items ? unwrap(schema.items).schema : schema;
    const enumSource = schema.enum ?? element.enum;
    return {
      name,
      label: tr(FIELD_LABELS[name]) ?? null,
      type: typeName(schema),
      required: required.has(name),
      nullable,
      description: schema.description ?? null,
      enumValues: enumSource ? enumSource.map(String) : null,
      defaultValue: schema.default ?? null,
      children: element.properties && depth < 2 ? params(element, depth + 1) : null,
    };
  });
}

/** Flattens a tool's Zod input into the parameter list the console renders. */
export function toolParams(def: ToolDefinition): ToolParam[] {
  const schema = translateJsonSchema(
    z.toJSONSchema(def.input, { io: 'input', unrepresentable: 'any' }) as Schema,
  );
  return params(schema, 0);
}
