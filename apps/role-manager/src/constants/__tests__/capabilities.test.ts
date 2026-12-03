/**
 * SF-1 sac-recognition: badge resolution (`resolveCapabilityBadges` and the two label readers).
 *
 * Every test names the invariant it verifies (artifacts/001-sac-support/sf-1-sac-recognition/
 * 03-invariants.md).
 */
import { describe, expect, it } from 'vitest';

import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

import {
  allExistingFlagCombinations,
  caps,
  deepFreeze,
  FLAGS_WITHOUT_LABELS_CAPABILITIES,
  ISSUED_ASSET_CAPABILITIES,
  NAMED_NO_ADMIN_CAPABILITIES,
  NOTHING_DETECTED_CAPABILITIES,
  OTHER_ECOSYSTEM_CAPABILITIES,
  untrusted,
} from '../../__tests__/fixtures/capabilities';
import {
  ADAPTER_FEATURE_BADGE_VARIANT,
  ADAPTER_TYPE_BADGE_VARIANT,
  CONTRACT_FEATURES,
  CONTRACT_TYPES,
  getAdapterContractType,
  getAdapterFeatureLabels,
  ONE_STEP_ADMIN_TRANSFER_FALLBACK_FEATURE,
  resolveCapabilities,
  resolveCapabilityBadges,
  SINGLE_ADMIN_FALLBACK_TYPE,
  type CapabilityBadge,
} from '../capabilities';

const labels = (badges: readonly CapabilityBadge[]): string[] => badges.map((b) => b.label);

/** The six app-owned flag-keyed labels (INV-3). */
const APP_OWNED_LABELS = [
  ...Object.values(CONTRACT_TYPES).map((d) => d.label),
  ...Object.values(CONTRACT_FEATURES).map((d) => d.label),
];

describe('INV-1: adapter contract-type label is shown as given', () => {
  it('puts labels.contractType first in the type row, trimmed, with source adapter', () => {
    const { typeBadges } = resolveCapabilityBadges(
      caps({ hasOwnable: true, labels: { contractType: '  Stellar Asset Contract  ' } })
    );
    expect(typeBadges[0]).toEqual({
      label: 'Stellar Asset Contract',
      variant: ADAPTER_TYPE_BADGE_VARIANT,
      source: 'adapter',
    });
    expect(typeBadges[0]).not.toHaveProperty('description');
  });

  it('keeps case and full text of a different adapter label', () => {
    const { typeBadges } = resolveCapabilityBadges(OTHER_ECOSYSTEM_CAPABILITIES);
    expect(labels(typeBadges)).toEqual(['Example Vault']);
  });

  it('getAdapterContractType returns the trimmed label or null', () => {
    expect(getAdapterContractType(ISSUED_ASSET_CAPABILITIES)).toBe('Stellar Asset Contract');
    expect(getAdapterContractType(caps({ labels: { contractType: ' a B ' } }))).toBe('a B');
    expect(getAdapterContractType(caps())).toBeNull();
    expect(getAdapterContractType(null)).toBeNull();
    expect(getAdapterContractType(undefined)).toBeNull();
  });
});

describe('INV-2: adapter feature labels are shown as given, in the adapter order', () => {
  it('appends adapter features after app features, in adapter order, source adapter', () => {
    const { featureBadges } = resolveCapabilityBadges(
      caps({
        hasTwoStepOwnable: true,
        supportsHistory: true,
        labels: { features: ['Zeta', ' Alpha ', 'Mu'] },
      })
    );
    expect(labels(featureBadges)).toEqual(['Two-Step Ownership', 'History', 'Zeta', 'Alpha', 'Mu']);
    expect(featureBadges.map((b) => b.source)).toEqual([
      'app',
      'app',
      'adapter',
      'adapter',
      'adapter',
    ]);
    expect(featureBadges[2]).toEqual({
      label: 'Zeta',
      variant: ADAPTER_FEATURE_BADGE_VARIANT,
      source: 'adapter',
    });
  });
});

describe('INV-3: an app-owned interface badge appears only when its flag is set', () => {
  it('issued-asset shape gives exactly one type badge and one feature badge, both adapter text', () => {
    const { typeBadges, featureBadges } = resolveCapabilityBadges(ISSUED_ASSET_CAPABILITIES);
    expect(typeBadges).toEqual([
      { label: 'Stellar Asset Contract', variant: ADAPTER_TYPE_BADGE_VARIANT, source: 'adapter' },
    ]);
    expect(featureBadges).toEqual([
      {
        label: 'One-Step Admin Transfer',
        variant: ADAPTER_FEATURE_BADGE_VARIANT,
        source: 'adapter',
      },
    ]);
  });

  it('named-no-admin shape gives the type badge only', () => {
    const { typeBadges, featureBadges } = resolveCapabilityBadges(NAMED_NO_ADMIN_CAPABILITIES);
    expect(labels(typeBadges)).toEqual(['Stellar Asset Contract']);
    expect(featureBadges).toEqual([]);
  });

  it('no app-owned label appears for any shape whose six existing flags are all false', () => {
    for (const c of [
      ISSUED_ASSET_CAPABILITIES,
      NAMED_NO_ADMIN_CAPABILITIES,
      NOTHING_DETECTED_CAPABILITIES,
      OTHER_ECOSYSTEM_CAPABILITIES,
      FLAGS_WITHOUT_LABELS_CAPABILITIES,
      caps({
        verifiedAgainstOZInterfaces: true,
        hasRenounceOwnership: true,
        hasRenounceRole: true,
      }),
    ]) {
      const { typeBadges, featureBadges } = resolveCapabilityBadges(c);
      const app = [...typeBadges, ...featureBadges].filter((b) => b.source === 'app');
      for (const badge of app) {
        expect(APP_OWNED_LABELS).not.toContain(badge.label);
      }
    }
  });
});

describe('INV-4: fallback badges fill an empty slot and never sit beside adapter text', () => {
  const contractTypeCases: Array<[string, AccessControlCapabilities['labels']]> = [
    ['label absent', undefined],
    ['label present', { contractType: 'Example Vault' }],
    ['label blank', { contractType: '   ' }],
  ];

  for (const hasSingleAdmin of [true, false]) {
    for (const [name, lbls] of contractTypeCases) {
      it(`type row: hasSingleAdmin=${hasSingleAdmin}, ${name}`, () => {
        const { typeBadges } = resolveCapabilityBadges(caps({ hasSingleAdmin, labels: lbls }));
        const usableLabel = lbls?.contractType?.trim();
        if (usableLabel) {
          expect(labels(typeBadges)).toEqual([usableLabel]);
        } else if (hasSingleAdmin) {
          expect(typeBadges).toEqual([{ ...SINGLE_ADMIN_FALLBACK_TYPE, source: 'app' }]);
        } else {
          expect(typeBadges).toEqual([]);
        }
      });
    }
  }

  const featureCases: Array<[string, AccessControlCapabilities['labels'], string[] | null]> = [
    ['features absent', undefined, null],
    ['features present', { features: ['Instant Handover'] }, ['Instant Handover']],
    ['features: []', { features: [] }, []],
    ['features all blank', { features: ['', '   '] }, []],
  ];

  for (const hasOneStepAdminTransfer of [true, false]) {
    for (const [name, lbls, expected] of featureCases) {
      it(`feature row: hasOneStepAdminTransfer=${hasOneStepAdminTransfer}, ${name}`, () => {
        const { featureBadges } = resolveCapabilityBadges(
          caps({ hasOneStepAdminTransfer, labels: lbls })
        );
        if (expected !== null) {
          // Adapter sent a list (possibly empty): never the fallback.
          expect(labels(featureBadges)).toEqual(expected);
        } else if (hasOneStepAdminTransfer) {
          expect(featureBadges).toEqual([
            { ...ONE_STEP_ADMIN_TRANSFER_FALLBACK_FEATURE, source: 'app' },
          ]);
        } else {
          expect(featureBadges).toEqual([]);
        }
      });
    }
  }

  it('fallback badges carry source app and a tooltip', () => {
    const { typeBadges, featureBadges } = resolveCapabilityBadges(
      FLAGS_WITHOUT_LABELS_CAPABILITIES
    );
    for (const badge of [...typeBadges, ...featureBadges]) {
      expect(badge.source).toBe('app');
      expect(badge.description).toEqual(expect.any(String));
      expect(badge.description).not.toBe('');
    }
  });

  it('a truthy non-boolean hasSingleAdmin gets no fallback (strict === true, A2)', () => {
    const { typeBadges } = resolveCapabilityBadges(untrusted({ ...caps(), hasSingleAdmin: 1 }));
    expect(typeBadges).toEqual([]);
  });
});

describe('INV-5: each badge row has a fixed order and no repeated label', () => {
  it('type row: adapter label first, then CONTRACT_TYPES in declared order', () => {
    const { typeBadges } = resolveCapabilityBadges(
      caps({ hasOwnable: true, hasAccessControl: true, labels: { contractType: 'Example Vault' } })
    );
    expect(labels(typeBadges)).toEqual(['Example Vault', 'AccessControl', 'Ownable']);
  });

  it('type row: fallback first, then app types', () => {
    const { typeBadges } = resolveCapabilityBadges(
      caps({ hasSingleAdmin: true, hasOwnable: true })
    );
    expect(labels(typeBadges)).toEqual(['Single Admin', 'Ownable']);
  });

  it('feature row: duplicates (trimmed, case-insensitive) keep the first, the app badge', () => {
    const { featureBadges } = resolveCapabilityBadges(
      caps({
        supportsHistory: true,
        labels: { features: ['History', 'history ', 'One-Step Admin Transfer'] },
      })
    );
    expect(labels(featureBadges)).toEqual(['History', 'One-Step Admin Transfer']);
    expect(featureBadges[0]).toEqual({ ...CONTRACT_FEATURES.supportsHistory, source: 'app' });
  });

  it('type row: an adapter label equal to an app label keeps the adapter badge (A3)', () => {
    const { typeBadges } = resolveCapabilityBadges(
      caps({ hasOwnable: true, labels: { contractType: 'OWNABLE' } })
    );
    expect(typeBadges).toEqual([
      { label: 'OWNABLE', variant: ADAPTER_TYPE_BADGE_VARIANT, source: 'adapter' },
    ]);
  });

  it('the same label may sit in both rows (one per row)', () => {
    const { typeBadges, featureBadges } = resolveCapabilityBadges(
      caps({ labels: { contractType: 'Shared', features: ['Shared'] } })
    );
    expect(labels(typeBadges)).toEqual(['Shared']);
    expect(labels(featureBadges)).toEqual(['Shared']);
  });
});

describe('INV-11: existing contracts get exactly today’s result', () => {
  it('for all 64 combinations of the six existing flags, rows equal resolveCapabilities output', () => {
    const combos = allExistingFlagCombinations();
    expect(combos).toHaveLength(64);
    for (const c of combos) {
      const { typeBadges, featureBadges } = resolveCapabilityBadges(c);
      expect(typeBadges).toEqual(
        resolveCapabilities(c, CONTRACT_TYPES).map((d) => ({ ...d, source: 'app' }))
      );
      expect(featureBadges).toEqual(
        resolveCapabilities(c, CONTRACT_FEATURES).map((d) => ({ ...d, source: 'app' }))
      );
    }
  });

  it('CONTRACT_TYPES and CONTRACT_FEATURES keep their entries and order', () => {
    expect(Object.keys(CONTRACT_TYPES)).toEqual(['hasAccessControl', 'hasOwnable']);
    expect(Object.values(CONTRACT_TYPES).map((d) => d.label)).toEqual(['AccessControl', 'Ownable']);
    expect(Object.keys(CONTRACT_FEATURES)).toEqual([
      'hasTwoStepOwnable',
      'hasTwoStepAdmin',
      'hasEnumerableRoles',
      'supportsHistory',
    ]);
    for (const d of [...Object.values(CONTRACT_TYPES), ...Object.values(CONTRACT_FEATURES)]) {
      expect(d.description).toEqual(expect.any(String));
    }
  });

  it('resolveCapabilities still returns [] for null and undefined', () => {
    expect(resolveCapabilities(null, CONTRACT_TYPES)).toEqual([]);
    expect(resolveCapabilities(undefined, CONTRACT_FEATURES)).toEqual([]);
  });
});

describe('INV-12: label input is normalised; the functions are total and do not mutate', () => {
  const malformed: Array<[string, object]> = [
    ['labels: null', { labels: null }],
    ['labels: string', { labels: 'x' }],
    ['labels: array', { labels: ['Stellar Asset Contract'] }],
    ['contractType: 42', { labels: { contractType: 42 } }],
    ['contractType: whitespace', { labels: { contractType: '   ' } }],
    ['contractType: null', { labels: { contractType: null } }],
    ['features: string', { labels: { features: 'x' } }],
    ['features: object', { labels: { features: { 0: 'x' } } }],
  ];

  for (const [name, extra] of malformed) {
    it(`${name} counts as absent`, () => {
      const c = untrusted({ ...caps(), ...extra });
      expect(getAdapterContractType(c)).toBeNull();
      expect(getAdapterFeatureLabels(c)).toBeNull();
      expect(resolveCapabilityBadges(c)).toEqual({ typeBadges: [], featureBadges: [] });
    });
  }

  it('features: non-string and blank entries are dropped, the rest trimmed', () => {
    const c = untrusted({ ...caps(), labels: { features: [1, null, ' ', 'A ', {}, ' B'] } });
    expect(getAdapterFeatureLabels(c)).toEqual(['A', 'B']);
  });

  it('getAdapterFeatureLabels distinguishes absent (null) from empty ([])', () => {
    expect(getAdapterFeatureLabels(caps())).toBeNull();
    expect(getAdapterFeatureLabels(null)).toBeNull();
    expect(getAdapterFeatureLabels(caps({ labels: { features: [] } }))).toEqual([]);
  });

  it('null and undefined give empty rows', () => {
    expect(resolveCapabilityBadges(null)).toEqual({ typeBadges: [], featureBadges: [] });
    expect(resolveCapabilityBadges(undefined)).toEqual({ typeBadges: [], featureBadges: [] });
  });

  it('a deep-frozen input is neither mutated nor a cause of a throw', () => {
    const input = deepFreeze(
      untrusted({
        ...caps({ hasOwnable: true, supportsHistory: true }),
        hasSingleAdmin: true,
        labels: { contractType: ' X ', features: [' y ', 3, 'History'] },
      })
    );
    const before = JSON.stringify(input);
    expect(() => resolveCapabilityBadges(input)).not.toThrow();
    expect(() => getAdapterContractType(input)).not.toThrow();
    expect(() => getAdapterFeatureLabels(input)).not.toThrow();
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe('INV-19: badge resolution is pure', () => {
  it('returns deep-equal results for deep-equal input, and fresh arrays each call', () => {
    const a = resolveCapabilityBadges(structuredClone(ISSUED_ASSET_CAPABILITIES));
    const b = resolveCapabilityBadges(structuredClone(ISSUED_ASSET_CAPABILITIES));
    expect(a).toEqual(b);
    expect(a.typeBadges).not.toBe(b.typeBadges);
  });
});
