/**
 * Property tests for utils/admin-transfer.ts (fast-check).
 * Covers: mode from two flags only, the action rule's guarantees, the guard
 * passes exactly when its four conditions hold, confirmed exactly on a matching
 * admin, total, symmetric, deterministic.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import { ADMIN_TRANSFER_BLOCK_MESSAGES } from '../../constants/admin-transfer';
import {
  evaluateAdminReadBack,
  getAdminTransferAction,
  getAdminTransferMode,
  isSameAddress,
  validateOneStepSubmission,
  type AdminTransferAction,
  type AdminTransferMode,
} from '../admin-transfer';

// =============================================================================
// Arbitraries
// =============================================================================

/** Arbitrary JSON-shaped values, as a stored record or a buggy adapter could send. */
const json = fc.jsonValue({ maxDepth: 2 });

const flag = fc.oneof(
  fc.boolean(),
  fc.constant(undefined),
  fc.constantFrom<unknown>(1, 0, 'true', '', null, 'false')
);

function asCapabilities(value: unknown): AccessControlCapabilities {
  return value as AccessControlCapabilities;
}

const capabilitiesArb: fc.Arbitrary<AccessControlCapabilities> = fc
  .record({
    hasOneStepAdminTransfer: flag,
    hasTwoStepAdmin: flag,
    hasSingleAdmin: flag,
    hasAccessControl: flag,
    hasOwnable: flag,
    hasTwoStepOwnable: flag,
    hasEnumerableRoles: flag,
    supportsHistory: flag,
    verifiedAgainstOZInterfaces: flag,
    labels: fc.oneof(json, fc.record({ features: fc.array(fc.string()) })),
    notes: fc.oneof(json, fc.array(fc.string())),
  })
  .map(asCapabilities);

/**
 * A small pool with deliberate collisions: the same address in other cases and with spaces,
 * blanks, and missing values. Random strings would almost never be "the same address".
 */
const addressArb = fc.constantFrom<string | null | undefined>(
  'GADMIN',
  'gadmin',
  ' GADMIN ',
  'GOTHER',
  'gother',
  'GTHIRD',
  '0xAbC',
  '0xabc',
  '',
  '   ',
  null,
  undefined
);

const stringAddressArb = addressArb.map((a) => a ?? '');

const modeArb = fc.constantFrom<AdminTransferMode>('none', 'two-step', 'one-step', 'conflict');
const kindArb = fc.constantFrom<'account' | 'contract' | undefined>(
  undefined,
  'account',
  'contract'
);
const expirationArb = fc.constantFrom<'none' | 'required' | 'contract-managed' | undefined>(
  undefined,
  'none',
  'required',
  'contract-managed'
);

const actionInputArb = fc.record({
  mode: modeArb,
  adminAddress: addressArb,
  adminAddressKind: kindArb,
  connectedAddress: addressArb,
  expirationMode: expirationArb,
  isExpirationLoading: fc.boolean(),
  hasExpirationError: fc.boolean(),
});

const actionArb: fc.Arbitrary<AdminTransferAction> = fc.oneof(
  fc.constant<AdminTransferAction>({ kind: 'enabled' }),
  fc.constant<AdminTransferAction>({ kind: 'hidden' }),
  fc.constant<AdminTransferAction>({ kind: 'legacy' }),
  fc
    .constantFrom(
      'checking',
      'check-failed',
      'unsupported',
      'admin-is-contract',
      'no-wallet',
      'not-admin' as const
    )
    .map(
      (reason): AdminTransferAction => ({
        kind: 'disabled',
        reason,
        message: ADMIN_TRANSFER_BLOCK_MESSAGES[reason],
      })
    )
);

/** The test's own statement of "same address", independent of the code under test. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  return x !== '' && x === y;
}

function blank(value: unknown): boolean {
  return typeof value !== 'string' || value.trim() === '';
}

// =============================================================================
// =============================================================================

describe('getAdminTransferMode (properties)', () => {
  it('one-step implies no truthy hasTwoStepAdmin, so pending state is never derivable with it', () => {
    fc.assert(
      fc.property(capabilitiesArb, (c) => {
        if (getAdminTransferMode(c) === 'one-step') {
          expect(Boolean(c.hasTwoStepAdmin)).toBe(false);
          expect(c.hasOneStepAdminTransfer).toBe(true);
        }
      })
    );
  });

  it('the answer is a function of the two flags only', () => {
    fc.assert(
      fc.property(capabilitiesArb, capabilitiesArb, (a, b) => {
        const mixed = asCapabilities({
          ...b,
          hasOneStepAdminTransfer: a.hasOneStepAdminTransfer,
          hasTwoStepAdmin: a.hasTwoStepAdmin,
        });
        expect(getAdminTransferMode(mixed)).toBe(getAdminTransferMode(a));
      })
    );
  });

  it('matches the truth table for every generated pair of flags', () => {
    fc.assert(
      fc.property(capabilitiesArb, (c) => {
        const oneStep = c.hasOneStepAdminTransfer === true;
        const twoStep = Boolean(c.hasTwoStepAdmin);
        const expected: AdminTransferMode =
          oneStep && twoStep ? 'conflict' : oneStep ? 'one-step' : twoStep ? 'two-step' : 'none';
        expect(getAdminTransferMode(c)).toBe(expected);
      })
    );
  });

  it('never throws on any JSON value', () => {
    fc.assert(
      fc.property(json, (value) => {
        expect(['none', 'two-step', 'one-step', 'conflict']).toContain(
          getAdminTransferMode(asCapabilities(value))
        );
      })
    );
  });
});

// =============================================================================
// =============================================================================

describe('getAdminTransferAction (properties)', () => {
  it('returns exactly one well-formed action for every input', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        const action = getAdminTransferAction(input);
        expect(['hidden', 'legacy', 'enabled', 'disabled']).toContain(action.kind);
        if (action.kind === 'disabled') {
          expect(action.message).toBe(ADMIN_TRANSFER_BLOCK_MESSAGES[action.reason]);
          expect(action.message.length).toBeGreaterThan(0);
        } else {
          expect(Object.keys(action)).toEqual(['kind']);
        }
      })
    );
  });

  it('enabled implies one-step, a non-blank admin, a matching wallet, no contradicting expiration, no loading and no failed read', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        if (getAdminTransferAction(input).kind !== 'enabled') return;
        expect(input.mode).toBe('one-step');
        expect(blank(input.adminAddress)).toBe(false);
        expect(same(input.connectedAddress, input.adminAddress)).toBe(true);
        expect(input.expirationMode).not.toBe('required');
        expect(input.expirationMode).not.toBe('contract-managed');
        expect(input.isExpirationLoading).toBe(false);
        expect(input.hasExpirationError).toBe(false);
      })
    );
  });

  it('and conversely: those conditions always give enabled', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        const all =
          input.mode === 'one-step' &&
          !blank(input.adminAddress) &&
          same(input.connectedAddress, input.adminAddress) &&
          input.expirationMode !== 'required' &&
          input.expirationMode !== 'contract-managed' &&
          !input.isExpirationLoading &&
          !input.hasExpirationError;
        expect(getAdminTransferAction(input).kind === 'enabled').toBe(all);
      })
    );
  });

  it('legacy exactly when two-step with an admin; hidden exactly when mode none or no admin', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        const kind = getAdminTransferAction(input).kind;
        expect(kind === 'legacy').toBe(input.mode === 'two-step' && !blank(input.adminAddress));
        expect(kind === 'hidden').toBe(input.mode === 'none' || blank(input.adminAddress));
      })
    );
  });

  it('conflict with an admin is always disabled / unsupported', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        fc.pre(input.mode === 'conflict' && !blank(input.adminAddress));
        expect(getAdminTransferAction(input)).toMatchObject({
          kind: 'disabled',
          reason: 'unsupported',
        });
      })
    );
  });

  it('one-step with a contradicting expiration mode is unsupported, whoever is connected', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        fc.pre(
          input.mode === 'one-step' &&
            !blank(input.adminAddress) &&
            (input.expirationMode === 'required' || input.expirationMode === 'contract-managed')
        );
        expect(getAdminTransferAction(input)).toMatchObject({
          kind: 'disabled',
          reason: 'unsupported',
        });
      })
    );
  });

  it('the wallet reasons: contract first, then no wallet, then not admin; never admin-is-contract without the kind', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        fc.pre(
          input.mode === 'one-step' &&
            !blank(input.adminAddress) &&
            input.expirationMode !== 'required' &&
            input.expirationMode !== 'contract-managed' &&
            !input.isExpirationLoading &&
            !input.hasExpirationError &&
            !same(input.connectedAddress, input.adminAddress)
        );
        const action = getAdminTransferAction(input);
        const expected =
          input.adminAddressKind === 'contract'
            ? 'admin-is-contract'
            : blank(input.connectedAddress)
              ? 'no-wallet'
              : 'not-admin';
        expect(action).toMatchObject({ kind: 'disabled', reason: expected });
      })
    );
    fc.assert(
      fc.property(actionInputArb, (input) => {
        fc.pre(input.adminAddressKind !== 'contract');
        const action = getAdminTransferAction(input);
        if (action.kind === 'disabled') expect(action.reason).not.toBe('admin-is-contract');
      })
    );
  });
});

// =============================================================================
// =============================================================================

describe('validateOneStepSubmission (properties)', () => {
  const guardArb = fc.record({
    action: actionArb,
    currentAdmin: stringAddressArb,
    newAdminAddress: stringAddressArb,
    acknowledgedAddress: stringAddressArb,
  });

  it('returns null exactly when the four conditions hold', () => {
    fc.assert(
      fc.property(guardArb, (input) => {
        const allHold =
          input.action.kind === 'enabled' &&
          !blank(input.newAdminAddress) &&
          !same(input.newAdminAddress, input.currentAdmin) &&
          input.acknowledgedAddress === input.newAdminAddress;
        expect(validateOneStepSubmission(input) === null).toBe(allHold);
      }),
      { numRuns: 2000 }
    );
  });

  it('returns the first failing check, in order', () => {
    fc.assert(
      fc.property(guardArb, (input) => {
        const expected =
          input.action.kind !== 'enabled'
            ? 'not-available'
            : blank(input.newAdminAddress)
              ? 'address-required'
              : same(input.newAdminAddress, input.currentAdmin)
                ? 'self-transfer'
                : input.acknowledgedAddress !== input.newAdminAddress
                  ? 'not-acknowledged'
                  : null;
        expect(validateOneStepSubmission(input)).toBe(expected);
      }),
      { numRuns: 2000 }
    );
  });

  it('a pass means the acknowledged string is, character for character, the one to send', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (address, acknowledged, admin) => {
        const result = validateOneStepSubmission({
          action: { kind: 'enabled' },
          currentAdmin: admin,
          newAdminAddress: address,
          acknowledgedAddress: acknowledged,
        });
        if (result === null) expect(acknowledged).toBe(address);
        if (acknowledged !== address) expect(result).not.toBeNull();
      }),
      { numRuns: 1000 }
    );
  });
});

// =============================================================================
// =============================================================================

describe('evaluateAdminReadBack (properties)', () => {
  const readBackArb = fc.record({
    submittedAdmin: stringAddressArb,
    previousAdmin: stringAddressArb,
    currentAdmin: addressArb,
    deadlineReached: fc.boolean(),
  });

  it('confirmed exactly when the admin read is the submitted address', () => {
    fc.assert(
      fc.property(readBackArb, (input) => {
        expect(evaluateAdminReadBack(input) === 'confirmed').toBe(
          same(input.currentAdmin, input.submittedAdmin)
        );
      }),
      { numRuns: 2000 }
    );
  });

  it('otherwise unconfirmed at the deadline or on a third address, else waiting', () => {
    fc.assert(
      fc.property(readBackArb, (input) => {
        fc.pre(!same(input.currentAdmin, input.submittedAdmin));
        const movedElsewhere =
          !blank(input.currentAdmin) && !same(input.currentAdmin, input.previousAdmin);
        expect(evaluateAdminReadBack(input)).toBe(
          input.deadlineReached || movedElsewhere ? 'unconfirmed' : 'waiting'
        );
      }),
      { numRuns: 2000 }
    );
  });

  it('a blank submitted address is never confirmed', () => {
    fc.assert(
      fc.property(readBackArb, (input) => {
        fc.pre(blank(input.submittedAdmin));
        expect(evaluateAdminReadBack(input)).not.toBe('confirmed');
      })
    );
  });

  it('for random strings too: confirmed only on a match', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), fc.boolean(), (s, p, c, d) => {
        const verdict = evaluateAdminReadBack({
          submittedAdmin: s,
          previousAdmin: p,
          currentAdmin: c,
          deadlineReached: d,
        });
        expect(verdict === 'confirmed').toBe(same(c, s));
      }),
      { numRuns: 1000 }
    );
  });
});

// =============================================================================
// =============================================================================

describe('isSameAddress and determinism (properties)', () => {
  const anything = fc.oneof(fc.string(), json, fc.constant(undefined), addressArb);

  it('isSameAddress never throws, is symmetric, and equals the stated rule', () => {
    fc.assert(
      fc.property(anything, anything, (a, b) => {
        const left = a as string;
        const right = b as string;
        const result = isSameAddress(left, right);
        expect(result).toBe(isSameAddress(right, left));
        expect(result).toBe(same(a, b));
      }),
      { numRuns: 2000 }
    );
  });

  it('a string equals itself exactly when it is non-blank', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(isSameAddress(s, s)).toBe(s.trim() !== '');
        expect(isSameAddress(s, ` ${s.toUpperCase()} `)).toBe(
          s.trim() !== '' && s.trim().toLowerCase() === s.toUpperCase().trim().toLowerCase()
        );
      })
    );
  });

  it('equal input gives equal output, and the input is left as it was', () => {
    fc.assert(
      fc.property(actionInputArb, (input) => {
        const before = JSON.stringify(input);
        const first = getAdminTransferAction(input);
        const second = getAdminTransferAction(input);
        expect(second).toEqual(first);
        expect(JSON.stringify(input)).toBe(before);
      })
    );
    fc.assert(
      fc.property(capabilitiesArb, (c) => {
        const before = JSON.stringify(c);
        expect(getAdminTransferMode(c)).toBe(getAdminTransferMode(c));
        expect(JSON.stringify(c)).toBe(before);
      })
    );
  });
});
