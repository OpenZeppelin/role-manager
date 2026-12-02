/**
 * Property-based tests for authorized account ordering
 *
 * sortAccounts sets the row order of the Authorized Accounts table. For any
 * input it must keep every account, leave the input untouched, and follow the
 * documented rules: dated accounts first, newest first, then undated accounts
 * by address.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { AccountStatus, AuthorizedAccountView } from '../../types/authorized-accounts';
import { sortAccounts } from '../account-transformer';

const isoDate = fc
  .date({
    min: new Date('2015-07-30T00:00:00.000Z'),
    max: new Date('2100-01-01T00:00:00.000Z'),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString());

const account: fc.Arbitrary<AuthorizedAccountView> = fc
  .record({
    address: fc.oneof(
      fc.stringMatching(/^0x[0-9a-fA-F]{40}$/),
      fc.stringMatching(/^G[A-Z2-7]{55}$/),
      fc.string()
    ),
    status: fc.constantFrom<AccountStatus>('active', 'pending', 'awaiting-signature'),
    dateAdded: fc.option(isoDate, { nil: null }),
  })
  .map(({ address, status, dateAdded }) => ({
    id: address,
    address,
    status,
    dateAdded,
    roles: [],
  }));

const accounts = fc.array(account, { maxLength: 20 });

const time = (iso: string): number => new Date(iso).getTime();

describe('sortAccounts (property-based)', () => {
  it('returns a permutation of the input and does not mutate it', () => {
    fc.assert(
      fc.property(accounts, (input) => {
        const before = [...input];
        const sorted = sortAccounts(input);

        expect(input).toEqual(before);
        input.forEach((item, index) => expect(item).toBe(before[index]));
        expect(sorted).toHaveLength(input.length);
        expect(new Set(sorted)).toEqual(new Set(input));
      })
    );
  });

  it('orders dated accounts newest first, then undated accounts by address', () => {
    fc.assert(
      fc.property(accounts, (input) => {
        const sorted = sortAccounts(input);

        for (let i = 1; i < sorted.length; i++) {
          const previous = sorted[i - 1];
          const current = sorted[i];

          if (previous.dateAdded && current.dateAdded) {
            expect(time(previous.dateAdded)).toBeGreaterThanOrEqual(time(current.dateAdded));
          } else if (!previous.dateAdded && !current.dateAdded) {
            expect(previous.address.localeCompare(current.address)).toBeLessThanOrEqual(0);
          } else {
            // A dated account never follows an undated one
            expect(previous.dateAdded).not.toBeNull();
          }
        }
      })
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(accounts, (input) => {
        const once = sortAccounts(input);
        expect(sortAccounts(once)).toEqual(once);
      })
    );
  });
});
