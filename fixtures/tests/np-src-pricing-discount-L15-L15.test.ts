import { describe, expect, it } from 'vitest';
import { isDiscountValid } from '../../src/pricing/discount';

describe('isDiscountValid', () => {
  it('returns a boolean', () => {
    expect(typeof isDiscountValid(50)).toBe('boolean');
  });
});
