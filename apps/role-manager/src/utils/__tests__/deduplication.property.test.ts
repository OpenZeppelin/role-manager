/**
 * Property-based tests for unique member counting
 *
 * The dashboard shows getUniqueAccountsCount as the number of authorized
 * accounts, so it must count each address once however roles overlap or are
 * ordered.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { RoleAssignment } from '@openzeppelin/ui-types';

import { getUniqueAccountsCount } from '../deduplication';

/** A small address pool so that roles share members often. */
const address = fc.constantFrom(
  '0x1111111111111111111111111111111111111111',
  '0x2222222222222222222222222222222222222222',
  '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01',
  '0xabcdef0123456789abcdef0123456789abcdef01',
  'GCKFBEIYV2U22IO2BJ4KVJOIP7XPWQGQFKKWXR6DOSJBV7STMAQSMTGG',
  '5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY'
);

const roleAssignment: fc.Arbitrary<RoleAssignment> = fc.record({
  role: fc.record({ id: fc.stringMatching(/^0x[0-9a-f]{1,64}$/), label: fc.string() }),
  members: fc.array(fc.oneof(address, fc.string()), { maxLength: 8 }),
});

const roleAssignments = fc.array(roleAssignment, { maxLength: 8 });

describe('getUniqueAccountsCount (property-based)', () => {
  it('equals the number of distinct member strings across all roles', () => {
    fc.assert(
      fc.property(roleAssignments, (roles) => {
        const distinct = new Set(roles.flatMap((role) => role.members));
        expect(getUniqueAccountsCount(roles)).toBe(distinct.size);
      })
    );
  });

  it('never exceeds the total number of role memberships', () => {
    fc.assert(
      fc.property(roleAssignments, (roles) => {
        const total = roles.reduce((sum, role) => sum + role.members.length, 0);
        expect(getUniqueAccountsCount(roles)).toBeLessThanOrEqual(total);
      })
    );
  });

  it('does not change when roles are reordered or listed twice', () => {
    const rolesWithPermutation = roleAssignments.chain((roles) =>
      fc.tuple(
        fc.constant(roles),
        fc.shuffledSubarray(roles, { minLength: roles.length, maxLength: roles.length })
      )
    );

    fc.assert(
      fc.property(rolesWithPermutation, ([roles, shuffled]) => {
        const count = getUniqueAccountsCount(roles);
        expect(getUniqueAccountsCount(shuffled)).toBe(count);
        expect(getUniqueAccountsCount([...roles, ...shuffled])).toBe(count);
      })
    );
  });
});
