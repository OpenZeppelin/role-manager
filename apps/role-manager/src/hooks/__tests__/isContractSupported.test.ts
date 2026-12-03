/**
 * SF-1 sac-recognition: the support gate `isContractSupported`.
 *
 * Every test names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { describe, expect, expectTypeOf, it } from 'vitest';

import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import {
  allExistingFlagCombinations,
  caps,
  FLAGS_WITHOUT_LABELS_CAPABILITIES,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NOTHING_DETECTED_CAPABILITIES,
  OTHER_ECOSYSTEM_CAPABILITIES,
  untrusted,
} from '../../__tests__/fixtures/capabilities';
import { resolveCapabilityBadges } from '../../constants';
import { isContractSupported } from '../useContractCapabilities';

describe('INV-9: gate truth table', () => {
  it.each<[string, AccessControlCapabilities, boolean]>([
    ['hasAccessControl alone', caps({ hasAccessControl: true }), true],
    ['hasOwnable alone', caps({ hasOwnable: true }), true],
    ['hasSingleAdmin alone', caps({ hasSingleAdmin: true }), true],
    ['labels.contractType alone', caps({ labels: { contractType: 'Example Vault' } }), true],
    ['all false, no labels', caps(), false],
  ])('%s → %s', (_name, c, expected) => {
    expect(isContractSupported(c)).toBe(expected);
  });

  it('design expected-results rows', () => {
    expect(isContractSupported(ISSUED_ASSET_CAPABILITIES)).toBe(true); // scenario #1
    expect(isContractSupported(NAMED_NO_ADMIN_CAPABILITIES)).toBe(true); // scenario #2
    expect(isContractSupported(NOTHING_DETECTED_CAPABILITIES)).toBe(false); // scenarios #3, #6
    expect(isContractSupported(OTHER_ECOSYSTEM_CAPABILITIES)).toBe(true); // scenario #5
    expect(isContractSupported(FLAGS_WITHOUT_LABELS_CAPABILITIES)).toBe(true);
  });

  it.each<[string, AccessControlCapabilities]>([
    ['hasOneStepAdminTransfer', caps({ hasOneStepAdminTransfer: true })],
    ['labels.features', caps({ labels: { features: ['One-Step Admin Transfer'] } })],
    ['labels.adminName', caps({ labels: { adminName: 'Asset Admin' } })],
    ['labels.adminDescription', caps({ labels: { adminDescription: 'Can mint.' } })],
    ['notes', caps({ notes: ['The native asset has no admin.'] })],
    ['hasTwoStepOwnable', caps({ hasTwoStepOwnable: true })],
    ['hasTwoStepAdmin', caps({ hasTwoStepAdmin: true })],
    ['hasEnumerableRoles', caps({ hasEnumerableRoles: true })],
    ['supportsHistory', caps({ supportsHistory: true })],
    ['verifiedAgainstOZInterfaces', caps({ verifiedAgainstOZInterfaces: true })],
    ['hasSingleAdmin: false', caps({ hasSingleAdmin: false })],
  ])('%s alone has no effect (rejected)', (_name, c) => {
    expect(isContractSupported(c)).toBe(false);
  });

  it('rejects null and undefined', () => {
    expect(isContractSupported(null)).toBe(false);
    expect(isContractSupported(undefined)).toBe(false);
  });

  it('rejects a blank or non-string contractType and a truthy non-boolean hasSingleAdmin', () => {
    expect(isContractSupported(caps({ labels: { contractType: '  ' } }))).toBe(false);
    expect(isContractSupported(untrusted({ ...caps(), labels: { contractType: 1 } }))).toBe(false);
    expect(isContractSupported(untrusted({ ...caps(), hasSingleAdmin: 'yes' }))).toBe(false);
  });

  it('always returns a boolean, even for truthy non-boolean flags', () => {
    const result = isContractSupported(untrusted({ ...caps(), hasOwnable: 'yes' }));
    expect(result).toBe(true);
    expect(typeof isContractSupported(untrusted({ ...caps(), hasAccessControl: 0 }))).toBe(
      'boolean'
    );
    expectTypeOf(isContractSupported).returns.toEqualTypeOf<boolean>();
  });
});

describe('INV-10: a contract is supported exactly when it has a type badge', () => {
  it('holds over every combination of the four gate inputs and the other flags', () => {
    const singleAdminValues: unknown[] = [undefined, false, true, 1];
    const labelShapes: unknown[] = [
      undefined,
      null,
      'x',
      {},
      { contractType: '' },
      { contractType: '   ' },
      { contractType: 42 },
      { contractType: 'Example Vault' },
      { contractType: ' Stellar Asset Contract ', features: [] },
    ];
    let checked = 0;
    for (const base of allExistingFlagCombinations()) {
      for (const hasSingleAdmin of singleAdminValues) {
        for (const lbls of labelShapes) {
          const c = untrusted({ ...base, hasSingleAdmin, labels: lbls });
          const supported = isContractSupported(c);
          const typed = resolveCapabilityBadges(c).typeBadges.length > 0;
          expect({ c, supported }).toEqual({ c, supported: typed });
          checked++;
        }
      }
    }
    expect(checked).toBe(64 * 4 * 9);
  });
});

describe('INV-11: existing contracts get exactly today’s gate result', () => {
  it('equals Boolean(hasAccessControl || hasOwnable) for all 64 existing-flag combinations', () => {
    for (const c of allExistingFlagCombinations()) {
      expect(isContractSupported(c)).toBe(Boolean(c.hasAccessControl || c.hasOwnable));
    }
  });
});

describe('INV-14: the gate depends on capabilities only', () => {
  it('takes exactly one parameter, the capabilities', () => {
    expect(isContractSupported.length).toBe(1);
    expectTypeOf(isContractSupported).parameters.toEqualTypeOf<
      [AccessControlCapabilities | null | undefined]
    >();
    expect(resolveCapabilityBadges.length).toBe(1);
  });
});
