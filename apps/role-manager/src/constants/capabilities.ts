import type { AccessControlCapabilities } from '@openzeppelin/ui-types';

export type FeatureBadgeVariant = 'blue' | 'purple' | 'green' | 'amber' | 'slate' | 'cyan' | 'teal';

/** A badge the app can render. */
export interface CapabilityDescriptor {
  readonly label: string;
  readonly variant: FeatureBadgeVariant;
  /** Tooltip text. App-owned descriptors always have one; adapter labels never do. */
  readonly description?: string;
}

/**
 * A resolved badge, tagged with where its text came from: the app's own copy, or a label the
 * adapter supplied.
 */
export interface CapabilityBadge extends CapabilityDescriptor {
  readonly source: 'app' | 'adapter';
}

/** Both badge rows, already merged, ordered and de-duplicated. */
export interface CapabilityBadges {
  /** "Contract Type" row. Empty means the caller shows its own placeholder. */
  readonly typeBadges: readonly CapabilityBadge[];
  /** "Contract Features" row. */
  readonly featureBadges: readonly CapabilityBadge[];
}

type CapabilityKey = keyof AccessControlCapabilities;

/**
 * Core contract types — the primary access control model(s) the contract implements.
 * Displayed in the "Contract Type" row.
 */
export const CONTRACT_TYPES: Record<string, CapabilityDescriptor> = {
  hasAccessControl: {
    label: 'AccessControl',
    variant: 'purple',
    description: 'Role-based access control with granular permissions for multiple roles.',
  },
  hasOwnable: {
    label: 'Ownable',
    variant: 'blue',
    description: 'Single-owner access control pattern.',
  },
} as const satisfies Partial<Record<CapabilityKey, CapabilityDescriptor>>;

/**
 * Contract features — additional capabilities layered on top of the core type.
 * Displayed in the "Contract Features" row.
 */
export const CONTRACT_FEATURES: Record<string, CapabilityDescriptor> = {
  hasTwoStepOwnable: {
    label: 'Two-Step Ownership',
    variant: 'cyan',
    description:
      'Ownership transfers require the new owner to explicitly accept, preventing accidental transfers to wrong addresses.',
  },
  hasTwoStepAdmin: {
    label: 'Two-Step Admin',
    variant: 'teal',
    description:
      'Admin transfers require acceptance after a configurable delay, adding a safety window before the change takes effect.',
  },
  hasEnumerableRoles: {
    label: 'Enumerable Roles',
    variant: 'green',
    description: 'Roles and their members can be enumerated on-chain.',
  },
  supportsHistory: {
    label: 'History',
    variant: 'amber',
    description: 'On-chain history of role changes is available via an indexer.',
  },
} as const satisfies Partial<Record<CapabilityKey, CapabilityDescriptor>>;

/**
 * Type-row badge used when `hasSingleAdmin` is true and the adapter sends no
 * `labels.contractType`. Generic copy: adapters name their own contract kinds.
 */
export const SINGLE_ADMIN_FALLBACK_TYPE: CapabilityDescriptor = {
  label: 'Single Admin',
  variant: 'blue',
  description: 'One admin address controls this contract.',
};

/**
 * Feature-row badge used when `hasOneStepAdminTransfer` is true and the adapter sends no
 * `labels.features` list at all.
 */
export const ONE_STEP_ADMIN_TRANSFER_FALLBACK_FEATURE: CapabilityDescriptor = {
  label: 'One-Step Admin Transfer',
  variant: 'cyan',
  description:
    'Admin transfers take effect immediately. There is no accept step and no expiration.',
};

/**
 * Lets a capability badge wrap onto several lines. Adapter labels have no length limit and the
 * app never shortens them, so a long one must wrap rather than overflow its card (INV-20).
 */
export const CAPABILITY_BADGE_CLASS_NAME = 'whitespace-normal break-words';

/** Adapters send badge text only; the app picks the colours. */
export const ADAPTER_TYPE_BADGE_VARIANT: FeatureBadgeVariant = 'blue';
export const ADAPTER_FEATURE_BADGE_VARIANT: FeatureBadgeVariant = 'cyan';

/**
 * Resolve active entries from a descriptor map against detected capabilities.
 * Returns only entries whose corresponding capability flag is truthy.
 */
export function resolveCapabilities(
  capabilities: AccessControlCapabilities | null | undefined,
  descriptors: Record<string, CapabilityDescriptor>
): CapabilityDescriptor[] {
  if (!capabilities) return [];
  return Object.entries(descriptors)
    .filter(([key]) => capabilities[key as CapabilityKey])
    .map(([, descriptor]) => descriptor);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `labels` as a plain record, or null. Saved contract records and adapter bugs can hold values
 * that do not match the declared type, so every label read goes through here (INV-12).
 */
function readLabels(
  capabilities: AccessControlCapabilities | null | undefined
): Record<string, unknown> | null {
  const labels: unknown = capabilities?.labels;
  return isRecord(labels) ? labels : null;
}

/**
 * The adapter's contract-type label, trimmed, or null when absent, not a string, or blank.
 *
 * This is the only place the app reads `labels.contractType`. The support gate and the type
 * badge row both go through it, so they cannot disagree about whether a contract is named
 * (INV-10).
 */
export function getAdapterContractType(
  capabilities: AccessControlCapabilities | null | undefined
): string | null {
  const contractType = readLabels(capabilities)?.contractType;
  if (typeof contractType !== 'string') return null; // INV-12
  const trimmed = contractType.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The adapter's feature labels: strings only, trimmed, blanks dropped, original order kept.
 *
 * Returns null when the adapter sent no `labels.features` list (the generic fallback may
 * apply), and an empty list when it sent an empty or all-blank list (the adapter chose to show
 * no feature badges, so no fallback either; INV-4).
 */
export function getAdapterFeatureLabels(
  capabilities: AccessControlCapabilities | null | undefined
): readonly string[] | null {
  const features = readLabels(capabilities)?.features;
  if (!Array.isArray(features)) return null; // INV-12
  return features
    .filter((entry: unknown): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

function appBadge(descriptor: CapabilityDescriptor): CapabilityBadge {
  return { ...descriptor, source: 'app' };
}

function adapterBadge(label: string, variant: FeatureBadgeVariant): CapabilityBadge {
  return { label, variant, source: 'adapter' };
}

/** Keep the first badge for each label, compared trimmed and ignoring case (INV-5). */
function dedupeByLabel(badges: readonly CapabilityBadge[]): CapabilityBadge[] {
  const seen = new Set<string>();
  return badges.filter((badge) => {
    const key = badge.label.trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Resolve both badge rows from the adapter's capabilities. Pure and total: it never throws and
 * never reads the network, ecosystem or address (INV-14, INV-19).
 *
 * Type row: the adapter's contract type, or the single-admin fallback when `hasSingleAdmin` is
 * true and the adapter named nothing; then the app's flag-keyed `CONTRACT_TYPES`.
 *
 * Feature row: the app's flag-keyed `CONTRACT_FEATURES`; then the adapter's feature labels in
 * the adapter's order, or the one-step fallback when `hasOneStepAdminTransfer` is true and the
 * adapter sent no list.
 *
 * For capabilities without the ui-types 3.7.0 fields the rows equal today's
 * `resolveCapabilities` output (INV-11).
 */
export function resolveCapabilityBadges(
  capabilities: AccessControlCapabilities | null | undefined
): CapabilityBadges {
  if (!capabilities) return { typeBadges: [], featureBadges: [] };

  const typeBadges: CapabilityBadge[] = [];
  const contractType = getAdapterContractType(capabilities);
  if (contractType !== null) {
    typeBadges.push(adapterBadge(contractType, ADAPTER_TYPE_BADGE_VARIANT)); // INV-1
  } else if (capabilities.hasSingleAdmin === true) {
    typeBadges.push(appBadge(SINGLE_ADMIN_FALLBACK_TYPE)); // INV-4
  }
  typeBadges.push(...resolveCapabilities(capabilities, CONTRACT_TYPES).map(appBadge)); // INV-3

  const featureBadges = resolveCapabilities(capabilities, CONTRACT_FEATURES).map(appBadge);
  const featureLabels = getAdapterFeatureLabels(capabilities);
  if (featureLabels !== null) {
    featureBadges.push(
      ...featureLabels.map((label) => adapterBadge(label, ADAPTER_FEATURE_BADGE_VARIANT)) // INV-2
    );
  } else if (capabilities.hasOneStepAdminTransfer === true) {
    featureBadges.push(appBadge(ONE_STEP_ADMIN_TRANSFER_FALLBACK_FEATURE)); // INV-4
  }

  return { typeBadges: dedupeByLabel(typeBadges), featureBadges: dedupeByLabel(featureBadges) };
}
