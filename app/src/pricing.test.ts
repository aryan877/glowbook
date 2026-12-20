import { describe, expect, it } from 'vitest';
import { PLATFORM_FEE_BPS, splitPayment } from '@shared/pricing.ts';

describe('splitPayment', () => {
  it('takes a 15% platform fee and gives the rest to the pro', () => {
    expect(PLATFORM_FEE_BPS).toBe(1500);
    expect(splitPayment(9500)).toEqual({ amountCents: 9500, platformFeeCents: 1425, proPayoutCents: 8075 });
  });

  it('always adds back up to the amount charged', () => {
    for (let cents = 100; cents <= 100_000; cents += 37) {
      const { platformFeeCents, proPayoutCents } = splitPayment(cents);
      expect(platformFeeCents + proPayoutCents).toBe(cents);
      expect(Number.isInteger(platformFeeCents)).toBe(true);
    }
  });

  it('rounds half a cent to the nearest cent', () => {
    expect(splitPayment(110).platformFeeCents).toBe(17); // 16.5 -> 17
  });

  it('rejects amounts Stripe would reject', () => {
    expect(() => splitPayment(0)).toThrow(RangeError);
    expect(() => splitPayment(-5)).toThrow(RangeError);
    expect(() => splitPayment(10.5)).toThrow(RangeError);
  });
});
