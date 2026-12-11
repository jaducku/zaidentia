import { describe, expect, it } from 'vitest';
import { isValidBizRegNo, normalizeBizRegNo } from './validators.js';

describe('isValidBizRegNo', () => {
  it('accepts a valid number with or without hyphens', () => {
    expect(isValidBizRegNo('220-81-62517')).toBe(true);
    expect(isValidBizRegNo('2208162517')).toBe(true);
  });
  it('rejects a bad checksum or length', () => {
    expect(isValidBizRegNo('220-81-62518')).toBe(false);
    expect(isValidBizRegNo('12345')).toBe(false);
  });
  it('normalizes to 3-2-5 format', () => {
    expect(normalizeBizRegNo('2208162517')).toBe('220-81-62517');
  });
});
