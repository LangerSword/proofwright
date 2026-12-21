import { describe, expect, it } from 'vitest';
import { shippingCents } from '../../src/pricing/shipping';

describe('shippingCents (lines 6-11)', () => {
  it('rejects negative orderCents just below zero', () => {
    expect(() => shippingCents(-1)).toThrow(RangeError);
    expect(() => shippingCents(-1)).toThrow('orderCents must be >= 0');
  });

  it('rejects far-negative orderCents with the same error', () => {
    expect(() => shippingCents(-100, true)).toThrow(RangeError);
    expect(() => shippingCents(-100, true)).toThrow('orderCents must be >= 0');
  });

  it('accepts zero and uses the 599 base when express is false', () => {
    expect(shippingCents(0, false)).toBe(599);
  });

  it('defaults express to false', () => {
    expect(shippingCents(0)).toBe(599);
    expect(shippingCents(1999)).toBe(599);
    expect(shippingCents(2000)).toBe(299);
    expect(shippingCents(5000)).toBe(0);
  });

  it('adds 999 when express is true on the 599 tier', () => {
    expect(shippingCents(0, true)).toBe(1598);
    expect(shippingCents(1999, true)).toBe(1598);
  });

  it('drops to 299 at exactly 2000 and 4999, not below', () => {
    expect(shippingCents(1999, false)).toBe(599);
    expect(shippingCents(2000, false)).toBe(299);
    expect(shippingCents(4999, false)).toBe(299);
  });

  it('adds 999 when express is true on the 299 tier', () => {
    expect(shippingCents(2000, true)).toBe(1298);
    expect(shippingCents(4999, true)).toBe(1298);
  });

  it('drops to 0 at exactly 5000 and stays free above', () => {
    expect(shippingCents(4999, false)).toBe(299);
    expect(shippingCents(5000, false)).toBe(0);
    expect(shippingCents(5001, false)).toBe(0);
  });

  it('adds 999 when express is true on the free tier', () => {
    expect(shippingCents(5000, true)).toBe(999);
    expect(shippingCents(10000, true)).toBe(999);
  });
});
