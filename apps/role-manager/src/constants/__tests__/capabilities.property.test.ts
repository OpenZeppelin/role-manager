/**
 * SF-1 sac-recognition: property-based tests for the gate and badge resolution.
 *
 * Inputs are arbitrary JSON-shaped capabilities, as a saved record or a buggy adapter could
 * produce them. Complements the exhaustive loops in capabilities.test.ts and
 * isContractSupported.test.ts.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { caps, deepFreeze, untrusted } from '../../__tests__/fixtures/capabilities';
import { isContractSupported } from '../../hooks/useContractCapabilities';
import { getAdapterFeatureLabels, resolveCapabilityBadges } from '../capabilities';

const flagValue = fc.oneof(fc.boolean(), fc.constant(undefined), fc.integer(), fc.string());

const labelsValue = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.string(),
  fc.array(fc.string()),
  fc.record(
    {
      contractType: fc.oneof(fc.string(), fc.integer(), fc.constant(null)),
      features: fc.oneof(
        fc.array(fc.oneof(fc.string(), fc.integer(), fc.constant(null))),
        fc.string()
      ),
      adminName: fc.string(),
    },
    { requiredKeys: [] }
  )
);

const capabilitiesValue = fc
  .record({
    hasOwnable: flagValue,
    hasAccessControl: flagValue,
    hasTwoStepOwnable: flagValue,
    hasTwoStepAdmin: flagValue,
    hasEnumerableRoles: flagValue,
    supportsHistory: flagValue,
    hasSingleAdmin: flagValue,
    hasOneStepAdminTransfer: flagValue,
    labels: labelsValue,
    notes: fc.array(fc.string(), { maxLength: 3 }),
  })
  .map((value) => untrusted({ ...caps(), ...value }));

describe('INV-10 (property): supported ⇔ non-empty type row', () => {
  it('holds for arbitrary capabilities', () => {
    fc.assert(
      fc.property(capabilitiesValue, (c) => {
        expect(isContractSupported(c)).toBe(resolveCapabilityBadges(c).typeBadges.length > 0);
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-12 (property): total, non-mutating, normalised', () => {
  it('never throws or mutates; every badge label is a non-blank trimmed string', () => {
    fc.assert(
      fc.property(capabilitiesValue, (raw) => {
        const c = deepFreeze(raw);
        const before = JSON.stringify(c);
        const { typeBadges, featureBadges } = resolveCapabilityBadges(c);
        expect(typeof isContractSupported(c)).toBe('boolean');
        for (const badge of [...typeBadges, ...featureBadges]) {
          expect(typeof badge.label).toBe('string');
          expect(badge.label).toBe(badge.label.trim());
          expect(badge.label).not.toBe('');
        }
        const features = getAdapterFeatureLabels(c);
        if (features !== null) {
          for (const f of features) expect(f).toBe(f.trim());
        }
        expect(JSON.stringify(c)).toBe(before);
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-5 (property): no repeated label within a row', () => {
  it('labels are unique per row after trim and lower-case', () => {
    fc.assert(
      fc.property(capabilitiesValue, (c) => {
        const { typeBadges, featureBadges } = resolveCapabilityBadges(c);
        for (const row of [typeBadges, featureBadges]) {
          const keys = row.map((b) => b.label.trim().toLowerCase());
          expect(new Set(keys).size).toBe(keys.length);
        }
      }),
      { numRuns: 500 }
    );
  });
});

describe('INV-19 (property): deterministic', () => {
  it('equal input gives equal output', () => {
    fc.assert(
      fc.property(capabilitiesValue, (c) => {
        expect(resolveCapabilityBadges(structuredClone(c))).toEqual(resolveCapabilityBadges(c));
        expect(isContractSupported(structuredClone(c))).toBe(isContractSupported(c));
      }),
      { numRuns: 200 }
    );
  });
});
