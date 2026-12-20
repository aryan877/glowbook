import { describe, expect, it } from 'vitest';
import { describeRequirements } from './lib/format';

describe('describeRequirements', () => {
  it('turns Stripe field paths into plain words, once each', () => {
    expect(
      describeRequirements(['external_account', 'individual.dob.day', 'individual.dob.month', 'tos_acceptance.ip']),
    ).toBe("bank account, date of birth, Stripe's terms");
  });

  it('says nothing when Stripe needs nothing', () => {
    expect(describeRequirements([])).toBe('');
  });
});
