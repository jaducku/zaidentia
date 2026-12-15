import { describe, expect, it } from 'vitest';
import { TOOL_CATALOG } from '../src/mcp/catalog.js';
import { toolParams } from '../src/mcp/tool-params.js';

const tool = (name: string) => TOOL_CATALOG.find((t) => t.name === name)!;

describe('tool parameter listing (console catalog)', () => {
  it('lists required fields, types, labels, enums and nested rows', () => {
    const params = toolParams(tool('supplier_create'));
    const byName = Object.fromEntries(params.map((p) => [p.name, p]));
    expect(byName.name).toMatchObject({ required: true, type: 'string', label: '이름' });
    expect(byName.email).toMatchObject({ required: false, type: 'email' });
    expect(byName.country).toMatchObject({ defaultValue: 'KR' });
    expect(byName.categoryIds).toMatchObject({ type: 'uuid[]' });
    expect(byName.contacts!.type).toBe('object[]');
    expect(byName.contacts!.children!.map((c) => c.name)).toContain('isPrimary');

    const rfx = Object.fromEntries(toolParams(tool('rfx_create')).map((p) => [p.name, p]));
    expect(rfx.rfxType).toMatchObject({ type: 'enum', enumValues: ['rfi', 'rfq', 'rfp'] });
    expect(rfx.dueAt!.type).toBe('date-time');
  });

  it('describes every catalog tool without throwing', () => {
    for (const t of TOOL_CATALOG) expect(Array.isArray(toolParams(t))).toBe(true);
  });
});
