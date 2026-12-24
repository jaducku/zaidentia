import { describe, expect, it } from 'vitest';
import { supplierCreateInput, supplierUpdateInput } from './masterdata.js';

describe('supplier update input', () => {
  const id = '01a2a5da-0488-7578-8296-29572337d378';

  it('adds nothing to what the caller sent', () => {
    // A default would be written over the stored value: an update that names only the phone
    // number must not also reset the country, the currency and the categories.
    expect(supplierUpdateInput.parse({ id })).toEqual({ id });
    expect(supplierUpdateInput.parse({ id, phone: ' 02-555-0100 ' })).toEqual({ id, phone: '02-555-0100' });
    expect(supplierUpdateInput.parse({ id, categoryIds: [] })).toEqual({ id, categoryIds: [] });
  });

  it('checks what it is given like registration does', () => {
    expect(() => supplierUpdateInput.parse({ id, country: 'KOR' })).toThrow();
    expect(() => supplierUpdateInput.parse({ id, currency: 'W' })).toThrow();
    expect(() => supplierUpdateInput.parse({ id, categoryIds: ['x'] })).toThrow();
    // Registration keeps its defaults.
    expect(supplierCreateInput.parse({ name: '가나(주)', bizRegNo: '3148160250' })).toMatchObject({
      country: 'KR',
      currency: 'KRW',
      categoryIds: [],
    });
  });
});
