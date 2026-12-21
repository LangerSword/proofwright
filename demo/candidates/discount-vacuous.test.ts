import { describe, expect, it } from 'vitest';
import { bulkDiscountPercent } from '../src/pricing/discount';

describe('bulkDiscountPercent', () => {
  it('returns a number for a bulk quantity', () => {
    expect(typeof bulkDiscountPercent(150)).toBe('number');
  });
});
