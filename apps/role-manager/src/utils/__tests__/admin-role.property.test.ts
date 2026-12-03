/**
 * SF-2 (sac-admin-views): property tests for utils/admin-role.ts (fast-check).
 * INV-5 (one state), INV-11 (at most one member, equal to the admin), INV-15 (total, pure),
 * INV-27 (no-admin only in its two allowed cases).
 * (artifacts/001-sac-support/sf-2-sac-admin-views/03-invariants.md)
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { AccessControlCapabilities, AdminInfo } from '@openzeppelin/ui-types';

import { caps } from '../../__tests__/fixtures/capabilities';
import {
  buildAdminRole,
  deriveNoAdminState,
  getAccessModel,
  getSingleAdminAccount,
  hasAdminRole,
  resolveAdminRoleText,
} from '../admin-role';

/** Arbitrary JSON-shaped values, as a stored record or a buggy adapter could send. */
const json = fc.jsonValue({ maxDepth: 2 });

const flag = fc.oneof(fc.boolean(), fc.constant(undefined), fc.constantFrom(1, 'true', null));

const capabilitiesArb: fc.Arbitrary<AccessControlCapabilities> = fc
  .record({
    hasAccessControl: flag,
    hasOwnable: flag,
    hasTwoStepAdmin: flag,
    hasSingleAdmin: flag,
    labels: fc.oneof(
      json,
      fc.record({
        adminName: fc.oneof(fc.string(), json),
        adminDescription: fc.oneof(fc.string(), json),
      })
    ),
  })
  .map((extra) => JSON.parse(JSON.stringify({ ...caps(), ...extra })));

const adminValue = fc.oneof(
  fc.constant(null),
  fc.constant(''),
  fc.constant('   '),
  fc.constantFrom('GADMIN', '0xAbC', 'CCELIKMY'),
  fc.string(),
  fc.integer()
);

const adminInfoArb: fc.Arbitrary<AdminInfo | null> = fc.oneof(
  fc.constant(null),
  fc
    .record(
      { admin: adminValue, state: fc.constantFrom('active', 'pending', 'renounced', undefined) },
      { requiredKeys: [] }
    )
    .map((v) => JSON.parse(JSON.stringify(v)))
);

function isNonBlankString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

describe('INV-5: a settled, error-free single-admin contract has the admin xor the no-admin state', () => {
  it('buildAdminRole !== null is the negation of deriveNoAdminState; the account follows the role', () => {
    fc.assert(
      fc.property(capabilitiesArb, adminInfoArb, (capabilities, adminInfo) => {
        // Settled and error-free: a null result is an error (INV-28), so it is excluded here
        fc.pre(getAccessModel(capabilities) === 'single-admin' && adminInfo !== null);
        const hasRole = buildAdminRole({ capabilities, adminInfo }) !== null;
        const noAdmin = deriveNoAdminState({
          isSupported: true,
          accessModel: 'single-admin',
          adminInfo,
          isAdminPending: false,
          hasAdminError: false,
        });
        expect(hasRole).toBe(!noAdmin);
        expect(getSingleAdminAccount(capabilities, adminInfo) !== null).toBe(hasRole);
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-11: at most one member, strictly equal to adminInfo.admin', () => {
  it('holds for any input', () => {
    fc.assert(
      fc.property(capabilitiesArb, adminInfoArb, (capabilities, adminInfo) => {
        const role = buildAdminRole({ capabilities, adminInfo });
        if (role === null) return;
        expect(hasAdminRole(capabilities)).toBe(true);
        expect(role.members.length).toBeLessThanOrEqual(1);
        if (role.members.length === 1) {
          expect(role.members[0]).toBe(adminInfo?.admin);
          expect(isNonBlankString(role.members[0])).toBe(true);
        } else {
          expect(Boolean(capabilities.hasTwoStepAdmin)).toBe(true);
        }
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-15: total, deterministic, non-mutating', () => {
  it('never throws, never mutates, and repeats deep-equal', () => {
    fc.assert(
      fc.property(capabilitiesArb, adminInfoArb, fc.option(fc.string()), (c, info, custom) => {
        const before = JSON.stringify([c, info]);
        const run = () => [
          getAccessModel(c),
          hasAdminRole(c),
          resolveAdminRoleText(c),
          buildAdminRole({
            capabilities: c,
            adminInfo: info,
            customDescription: custom ?? undefined,
          }),
          getSingleAdminAccount(c, info),
        ];
        const first = run();
        expect(run()).toEqual(first);
        expect(JSON.stringify([c, info])).toBe(before);
        const text = resolveAdminRoleText(c);
        expect(isNonBlankString(text.name)).toBe(true);
        expect(text.name).toBe(text.name.trim());
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-27: deriveNoAdminState is true only in its two allowed cases', () => {
  it('none, or single-admin settled without error to an object with no admin', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.constantFrom('standard', 'single-admin', 'none', null),
        adminInfoArb,
        fc.boolean(),
        fc.boolean(),
        (isSupported, accessModel, adminInfo, isAdminPending, hasAdminError) => {
          const result = deriveNoAdminState({
            isSupported,
            accessModel,
            adminInfo,
            isAdminPending,
            hasAdminError,
          });
          const allowed =
            isSupported &&
            (accessModel === 'none' ||
              (accessModel === 'single-admin' &&
                !isAdminPending &&
                !hasAdminError &&
                adminInfo !== null &&
                !isNonBlankString(adminInfo.admin)));
          expect(result).toBe(allowed);
        }
      ),
      { numRuns: 1000 }
    );
  });
});
