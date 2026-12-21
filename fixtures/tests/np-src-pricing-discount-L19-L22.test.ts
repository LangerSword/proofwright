import { describe, expect, it } from 'vitest';
import { bulkDiscountPercent } from '../../src/pricing/discount';

describe('bulkDiscountPercent', () => {
  it('applies the exact tier at every boundary', () => {
    expect(bulkDiscountPercent(0)).toBe(0);
    expect(bulkDiscountPercent(9)).toBe(0);
    expect(bulkDiscountPercent(10)).toBe(5);
    expect(bulkDiscountPercent(49)).toBe(5);
    expect(bulkDiscountPercent(50)).toBe(15);
    expect(bulkDiscountPercent(99)).toBe(15);
    expect(bulkDiscountPercent(100)).toBe(25);
    expect(bulkDiscountPercent(250)).toBe(25);
  });
});
