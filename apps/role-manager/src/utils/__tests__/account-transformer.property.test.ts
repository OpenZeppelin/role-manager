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

import type { OwnershipInfo } from '@openzeppelin/ui-types';

import { ADMIN_ROLE_ID } from '../../constants/roles';
import type {
  AccountStatus,
  AuthorizedAccountView,
  EnrichedRoleAssignment,
} from '../../types/authorized-accounts';
import { sortAccounts, transformRolesToAccounts } from '../account-transformer';
import type { AdminAccountEntry } from '../admin-role';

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

// =============================================================================
// SF-2 INV-12: the single admin is merged into the accounts list like the owner, once
// (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
// =============================================================================

const memberAddress = fc.constantFrom(
  '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01',
  '0xabcdef0123456789abcdef0123456789abcdef01',
  'GADMIN000000000000000000000000000000000000000000000000000',
  'GOTHER000000000000000000000000000000000000000000000000000',
  'CCONTRACT0000000000000000000000000000000000000000000000000'
);

const enrichedRoles: fc.Arbitrary<EnrichedRoleAssignment[]> = fc.array(
  fc.record({
    role: fc.record({ id: fc.constantFrom('MINTER_ROLE', 'BURNER_ROLE', ADMIN_ROLE_ID) }),
    members: fc.array(
      fc.record({ address: memberAddress, grantedAt: fc.option(isoDate, { nil: undefined }) }),
      { maxLength: 4 }
    ),
  }),
  { maxLength: 4 }
);

const ownershipArb: fc.Arbitrary<OwnershipInfo | null> = fc.option(
  fc.record({ owner: fc.option(memberAddress, { nil: null }) }),
  { nil: null }
);

const adminEntry: fc.Arbitrary<AdminAccountEntry> = fc.record({
  address: memberAddress,
  roleName: fc.constantFrom('Asset Admin', 'Vault Keeper', 'Contract Admin'),
});

const adminBadges = (view: AuthorizedAccountView) =>
  view.roles.filter((role) => role.id === ADMIN_ROLE_ID);

describe('transformRolesToAccounts with a single admin (SF-2 INV-12, property-based)', () => {
  it('omitted, undefined and null admin all equal the two-argument call', () => {
    fc.assert(
      fc.property(enrichedRoles, ownershipArb, (roles, ownership) => {
        const today = transformRolesToAccounts(roles, ownership);
        expect(transformRolesToAccounts(roles, ownership, undefined)).toEqual(today);
        expect(transformRolesToAccounts(roles, ownership, null)).toEqual(today);
      })
    );
  });

  it('grows by 0 or 1, keeps the admin’s case, and gives no account the admin badge twice', () => {
    fc.assert(
      fc.property(enrichedRoles, ownershipArb, adminEntry, (roles, ownership, admin) => {
        const today = transformRolesToAccounts(roles, ownership);
        const merged = transformRolesToAccounts(roles, ownership, admin);

        expect(merged.length - today.length).toBeGreaterThanOrEqual(0);
        expect(merged.length - today.length).toBeLessThanOrEqual(1);
        // The merge adds at most one admin badge, and none where the account already has one.
        // (A role whose id is the admin id and lists a member twice already gives two badges
        // without the merge; that duplicate is not the merge's.)
        merged.forEach((view) => {
          const before = today.find((t) => t.address === view.address);
          const added = adminBadges(view).length - (before ? adminBadges(before).length : 0);
          expect(added).toBeGreaterThanOrEqual(0);
          expect(added).toBeLessThanOrEqual(before && adminBadges(before).length > 0 ? 0 : 1);
        });

        const holder = merged.find(
          (view) => view.address.toLowerCase() === admin.address.toLowerCase()
        );
        expect(holder).toBeDefined();
        expect(adminBadges(holder!).length).toBeGreaterThanOrEqual(1);
        if (merged.length > today.length) {
          // A new row: the admin's own case, no date, active, one badge with the resolved name
          expect(holder).toMatchObject({
            address: admin.address,
            dateAdded: null,
            status: 'active',
            roles: [{ id: ADMIN_ROLE_ID, name: admin.roleName }],
          });
        }
        // Only the admin's row carries the admin badge, unless a role already used that id
        const holdersBefore = today.filter((v) => adminBadges(v).length > 0).length;
        const holdersAfter = merged.filter((v) => adminBadges(v).length > 0).length;
        expect(holdersAfter - holdersBefore).toBeLessThanOrEqual(1);
      })
    );
  });

  it('removing the admin badge (and its row if it had nothing else) gives back the two-argument result', () => {
    fc.assert(
      fc.property(enrichedRoles, ownershipArb, adminEntry, (roles, ownership, admin) => {
        fc.pre(roles.every((r) => r.role.id !== ADMIN_ROLE_ID));
        const today = transformRolesToAccounts(roles, ownership);
        const merged = transformRolesToAccounts(roles, ownership, admin);

        const stripped = merged
          .map((view) => ({ ...view, roles: view.roles.filter((r) => r.id !== ADMIN_ROLE_ID) }))
          .filter((view) => view.roles.length > 0);
        expect(stripped).toEqual(today);
      })
    );
  });

  it('does not mutate its inputs', () => {
    fc.assert(
      fc.property(enrichedRoles, ownershipArb, adminEntry, (roles, ownership, admin) => {
        const before = JSON.stringify([roles, ownership, admin]);
        transformRolesToAccounts(roles, ownership, admin);
        expect(JSON.stringify([roles, ownership, admin])).toBe(before);
      })
    );
  });
});
