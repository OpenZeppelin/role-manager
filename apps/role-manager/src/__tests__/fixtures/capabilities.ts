/**
 * Capability fixtures shared by the SF-1 (sac-recognition) tests.
 *
 * Each shape is what an adapter returns from `getCapabilities` for one kind of contract. The
 * Stellar-flavoured shapes mirror the agreed adapter-stellar 7.1.0 output (spec, Upstream
 * Contract U2); the app must treat them exactly like the other-ecosystem shape.
 */
import type { AccessControlCapabilities, NetworkConfig } from '@openzeppelin/ui-types';

/** ui-types 3.6.0 shape: every flag false, no new fields. */
export const BASE_CAPABILITIES: AccessControlCapabilities = {
  hasOwnable: false,
  hasTwoStepOwnable: false,
  hasAccessControl: false,
  hasTwoStepAdmin: false,
  hasEnumerableRoles: false,
  supportsHistory: false,
  verifiedAgainstOZInterfaces: false,
  notes: [],
};

export function caps(
  overrides: Partial<AccessControlCapabilities> = {}
): AccessControlCapabilities {
  return { ...BASE_CAPABILITIES, ...overrides };
}

/** Issued-asset Stellar Asset Contract (spec U2). */
export const ISSUED_ASSET_CAPABILITIES = caps({
  hasSingleAdmin: true,
  hasOneStepAdminTransfer: true,
  labels: {
    contractType: 'Stellar Asset Contract',
    features: ['One-Step Admin Transfer'],
    adminName: 'Asset Admin',
    adminDescription: 'Can mint, claw back, authorize balances and change the admin.',
  },
});

export const NATIVE_ASSET_NOTE = 'The native asset has no issuer and no admin.';

/** Native XLM: every access flag false, named by the adapter, with a note (spec U2). */
export const NAMED_NO_ADMIN_CAPABILITIES = caps({
  hasSingleAdmin: false,
  hasOneStepAdminTransfer: false,
  labels: { contractType: 'Stellar Asset Contract' },
  notes: [NATIVE_ASSET_NOTE],
});

/** A contract the adapter recognises nothing on (spec SF-1 #3, #6). */
export const NOTHING_DETECTED_CAPABILITIES = caps({
  notes: ['Contract does not implement standard access control interfaces'],
});

/** Another ecosystem's single-admin contract with its own label (spec SF-1 #5, SC-008). */
export const OTHER_ECOSYSTEM_CAPABILITIES = caps({
  hasSingleAdmin: true,
  hasOneStepAdminTransfer: true,
  labels: { contractType: 'Example Vault', features: ['Instant Handover'] },
});

/** Flags set, no labels: the generic fallbacks apply. */
export const FLAGS_WITHOUT_LABELS_CAPABILITIES = caps({
  hasSingleAdmin: true,
  hasOneStepAdminTransfer: true,
});

/** The six flags that existed before ui-types 3.7.0 and drive app-owned badges. */
export const EXISTING_FLAGS = [
  'hasAccessControl',
  'hasOwnable',
  'hasTwoStepOwnable',
  'hasTwoStepAdmin',
  'hasEnumerableRoles',
  'supportsHistory',
] as const;

/** Every combination of the six existing flags (64 objects), with no 3.7.0 field. */
export function allExistingFlagCombinations(): AccessControlCapabilities[] {
  const result: AccessControlCapabilities[] = [];
  for (let mask = 0; mask < 1 << EXISTING_FLAGS.length; mask++) {
    const c = caps();
    EXISTING_FLAGS.forEach((flag, bit) => {
      c[flag] = (mask & (1 << bit)) !== 0;
    });
    result.push(c);
  }
  return result;
}

/**
 * Capabilities as they come back from storage or a buggy adapter: whatever JSON holds, without
 * the compiler's guarantee that the declared types match. Used for the INV-12 totality tests.
 */
export function untrusted(value: object): AccessControlCapabilities {
  return JSON.parse(JSON.stringify(value));
}

/** Deep-freeze so any mutation by the code under test throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

export const STELLAR_TESTNET: NetworkConfig = {
  id: 'stellar-testnet',
  name: 'Stellar Testnet',
  ecosystem: 'stellar',
  network: 'stellar',
  type: 'testnet',
  isTestnet: true,
} as NetworkConfig;

export const EVM_SEPOLIA: NetworkConfig = {
  id: 'ethereum-sepolia',
  name: 'Sepolia',
  ecosystem: 'evm',
  network: 'ethereum',
  type: 'testnet',
  isTestnet: true,
} as NetworkConfig;
