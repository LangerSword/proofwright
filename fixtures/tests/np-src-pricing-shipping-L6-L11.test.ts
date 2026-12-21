import { describe, expect, it } from 'vitest';
import { shippingCents } from '../../src/pricing/shipping';

describe('shippingCents', () => {
  it('charges the exact tier at every boundary', () => {
    expect(shippingCents(0)).toBe(599);
    expect(shippingCents(1999)).toBe(599);
    expect(shippingCents(2000)).toBe(299);
    expect(shippingCents(4999)).toBe(299);
    expect(shippingCents(5000)).toBe(0);
    expect(shippingCents(5000, true)).toBe(999);
  });

  it('rejects negative order totals', () => {
    expect(() => shippingCents(-1)).toThrow(RangeError);
  });
});
